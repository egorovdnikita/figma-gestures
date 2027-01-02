import Foundation
import Network

final class Client {
  let connection: NWConnection
  var wire: Wire
  var lastResponse = now()
  var pending = 0
  var streaming = false
  var preview = false
  var running = false
  var ended = false
  var pairing: Pairing?
  var requested = false
  var closing = false
  init(_ c: NWConnection, _ key: Data) {
    connection = c
    wire = Wire(key: key)
  }
}

final class Server {
  let queue: DispatchQueue
  let listener: NWListener
  let key: Data
  let source: Source
  private var clients = [ObjectIdentifier: Client]()
  private var owner: Client?
  private var confirming: Client?
  private var nextPrompt: TimeInterval = 0
  var confirm: ((String, @escaping (Bool) -> Void) -> Void)?
  var dismiss: () -> Void = {}
  var confirmationTimeout: TimeInterval = 60
  var promptInterval: TimeInterval = 3
  private let speech = LocalSpeech()
  private var voiceGeneration = 0
  private func mute() {
    voiceGeneration += 1
    DispatchQueue.main.async { [speech] in speech.stop() }
  }
  private let timer: DispatchSourceTimer
  var checkEditor: ((@escaping ([Double]) -> Void) -> Void)?
  var onAim: (Aim?, @escaping (Status) -> Void) -> Void = { _, _ in }
  private var lastAimStatus: Status?
  private func draw(_ aim: Aim?) {
    if aim == nil { lastAimStatus = nil }
    onAim(aim) { [weak self, weak client = owner] status in
      self?.queue.async { [weak self, weak client] in
        guard let self, let client, self.owner === client, client.running,
          self.lastAimStatus != status
        else { return }
        self.lastAimStatus = status
        self.status(client, status)
      }
    }
  }
  var failure: (NWError) -> Void = { _ in }
  var listening: (UInt16) -> Void = { _ in }
  init(queue: DispatchQueue, key: Data, source: Source, port: UInt16 = 38471) throws {
    self.key = key
    self.source = source
    self.queue = queue
    let options = NWProtocolWebSocket.Options()
    options.autoReplyPing = true
    options.maximumMessageSize = 4096
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    let params = NWParameters(tls: nil, tcp: tcp)
    params.allowLocalEndpointReuse = port == 38471
    params.defaultProtocolStack.applicationProtocols.insert(options, at: 0)
    params.requiredLocalEndpoint = .hostPort(
      host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
    listener = try NWListener(using: params)
    timer = DispatchSource.makeTimerSource(queue: queue)
  }
  func start() {
    listener.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready: self.listening(self.listener.port?.rawValue ?? 0)
      case .failed(let error): self.failure(error)
      default: break
      }
    }
    listener.newConnectionHandler = { [weak self] in self?.accept($0) }
    listener.start(queue: queue)
    timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(30))
    timer.setEventHandler { [weak self] in self?.tick() }
    timer.resume()
  }
  func tick() {
    for p in Array(clients.values) {
      if p === confirming {
        if now() - p.lastResponse >= confirmationTimeout { finish(p, "expired") }
      } else if now() - p.lastResponse >= (p.wire.authenticated ? 3.8 : 2.5) {
        drop(p)
      } else if p === owner {
        status(p, .probe)
      }
    }
  }
  private func accept(_ c: NWConnection) {
    guard clients.count < 8 else { return c.cancel() }
    let p = Client(c, key)
    clients[ObjectIdentifier(p)] = p
    c.stateUpdateHandler = { [weak self, weak p] state in
      guard let self, let p, !p.ended else { return }
      switch state {
      case .ready:
        self.write(p, p.wire.challenge, text: true)
        self.read(p)
      case .failed, .cancelled: self.drop(p)
      default: break
      }
    }
    c.start(queue: queue)
  }
  private func drop(_ p: Client) {
    if p.ended { return }
    p.ended = true
    clearPrompt(p)
    if owner === p {
      mute()
      owner = nil
      draw(nil)
      source.stop()
    }
    clients.removeValue(forKey: ObjectIdentifier(p))
    p.connection.cancel()
  }
  private func clearPrompt(_ p: Client) {
    if confirming === p {
      confirming = nil
      dismiss()
    }
  }
  private func finish(_ p: Client, _ reason: String) {
    clearPrompt(p)
    p.closing = true
    write(p, Data(reason.utf8), text: true, final: true)
  }
  private func pair(_ p: Client, _ message: String) throws {
    guard let confirm, !p.requested, confirming == nil, owner == nil else {
      return finish(p, "occupied")
    }
    if let pairing = p.pairing {
      p.pairing = nil
      p.requested = true
      let verification = try pairing.verify(message)
      guard now() >= nextPrompt else { return finish(p, "retry") }
      nextPrompt = now() + promptInterval
      confirming = p
      p.lastResponse = now()
      confirm(verification.code) { [weak self, weak p] allowed in
        self?.queue.async { [weak self, weak p] in
          guard let self, let p, p === self.confirming, !p.ended else { return }
          guard now() - p.lastResponse < self.confirmationTimeout else {
            return self.finish(p, "expired")
          }
          guard allowed, self.owner == nil else { return self.finish(p, "cancelled") }
          self.clearPrompt(p)
          p.lastResponse = now()
          do { self.write(p, try verification.grant(self.key), text: true) }
          catch { self.drop(p) }
        }
      }
    } else {
      let pairing = try Pairing(message, challenge: p.wire.challenge)
      p.pairing = pairing
      write(p, pairing.offer, text: true)
    }
  }
  private func read(_ p: Client) {
    p.connection.receiveMessage { [weak self, weak p] data, context, complete, error in
      guard let self, let p, !p.ended else { return }
      guard error == nil, complete, let data,
        let meta = context?.protocolMetadata(definition: NWProtocolWebSocket.definition)
          as? NWProtocolWebSocket.Metadata
      else { return self.drop(p) }
      do {
        if !p.wire.authenticated {
          guard meta.opcode == .text else { throw WireError.invalid }
          guard !p.closing, p !== self.confirming else { throw WireError.invalid }
          if p.pairing != nil || data.starts(with: Data("pair1.".utf8)) {
            try self.pair(p, String(decoding: data, as: UTF8.self))
            if !p.ended && !p.closing { self.read(p) }
            return
          }
          try p.wire.accept(data)
          if self.owner != nil {
            self.status(p, .occupied, final: true)
            return
          }
          if let pending = self.confirming { self.finish(pending, "occupied") }
          self.owner = p
          p.lastResponse = now()
          self.status(p, .online)
        } else {
          guard p === self.owner, meta.opcode == .binary else { throw WireError.invalid }
          try self.command(p, try p.wire.open(data))
        }
        if !p.ended { self.read(p) }
      } catch { self.drop(p) }
    }
  }
  private func write(_ p: Client, _ bytes: Data, text: Bool = false, final: Bool = false) {
    guard !p.ended, p.pending < 6 else { return drop(p) }
    let meta = NWProtocolWebSocket.Metadata(opcode: text ? .text : .binary)
    let context = NWConnection.ContentContext(identifier: "gc", metadata: [meta])
    do {
      let data = text ? bytes : try p.wire.seal(bytes)
      p.pending += 1
      p.connection.send(
        content: data, contentContext: context, isComplete: true,
        completion: .contentProcessed { [weak self, weak p] error in
          guard let p else { return }
          p.pending -= 1
          if error != nil || final { self?.drop(p) }
        })
    } catch { drop(p) }
  }
  private func status(_ p: Client, _ s: Status, final: Bool = false) {
    write(p, Data(s.rawValue.utf8), final: final)
  }
  private func command(_ p: Client, _ command: Command) throws {
    switch command {
    case .aim(let value):
      guard p.running else { throw WireError.invalid }
      draw(value)
    case .pong: p.lastResponse = now()
    case .mute: mute()
    case .listen:
      guard p.running else { throw WireError.invalid }
      voiceGeneration += 1
      let epoch = voiceGeneration
      DispatchQueue.main.async { [weak self, weak p] in
        self?.speech.listen { [weak self, weak p] message in
          self?.queue.async { [weak self, weak p] in
            guard let self, let p, p === self.owner, p.running, self.voiceGeneration == epoch else {
              return
            }
            self.write(p, Data(message.utf8))
          }
        }
      }
    case .stop:
      mute()
      draw(nil)
      source.stop()
      p.streaming = false
      p.preview = false
      p.running = false
      status(p, .stopped)
    case .show, .hide:
      guard p.streaming else { throw WireError.invalid }
      p.preview = command == .show
      source.show(p.preview)
    case .start:
      guard !p.streaming else { throw WireError.invalid }
      p.streaming = true
      source.start(
        event: { [weak self, weak p] s in
          guard let self, let p, p === self.owner, p.streaming else { return }
          if s == .running { p.running = true }
          if s == .denied || s == .busy || s == .missing {
            self.draw(nil)
            self.mute()
            self.source.stop()
            p.streaming = false
            p.running = false
            p.preview = false
          }
          self.status(p, s)
        },
        frame: { [weak self, weak p] observation in
          guard let self, let p, p === self.owner, p.running, p.pending < 2 else { return }
          guard let check = self.checkEditor else { return self.emit(observation, to: p) }
          check { [weak self, weak p] rect in
            self?.queue.async { [weak self, weak p] in
              guard let self, let p, p === self.owner, p.running, p.pending < 2,
                unixMilliseconds() - observation.time <= 200
              else { return }
              var current = observation
              current.editor = rect
              self.emit(current, to: p)
            }
          }
        })
    }
  }

  private func emit(_ observation: Observation, to p: Client) {
    var current = observation
    if !p.preview { current.jpeg = nil }
    if let data = try? JSONEncoder().encode(current) { write(p, data) }
  }
}
