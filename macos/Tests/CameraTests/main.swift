import CryptoKit
import Foundation
import Network

func check(_ ok: Bool, _ name: String) {
  if !ok { fatalError("Ошибка проверки: " + name) }
}
func tests() throws {
  let stamp = unixMilliseconds()
  let geometry: [Double] = [Double(stamp), 1680, 31, 1920, 942, 1, 330, 0, 1347, 904,
    640, 420, 480, 160, 200, 100, -15, 16, 1]
  let aim = try Aim(geometry)
  let dock = GestureBar.frame(aim, scale: 1)
  check(dock == CGRect(x: 336, y: 756, width: 588, height: 72), "положение панели над инструментами Figma")
  check(dock.midX + aim.viewport.minX == 960, "общий центр окна при разных боковых панелях")
  var compact = geometry
  compact[8] = 440
  compact[10] = 220
  let narrow = try Aim(compact)
  let narrowDock = GestureBar.frame(narrow, scale: 1)
  check(narrowDock.minX >= 12 && narrowDock.maxX <= 428, "в узком окне нет обрезки")
  var zoomed = geometry
  zoomed[6] = 264
  zoomed[8] = 1078
  let scaled = try Aim(zoomed)
  check((GestureBar.frame(scaled, scale: 1.25).midX + scaled.viewport.minX) * 1.25 == 960, "центр при масштабировании интерфейса")
  check(aim.fresh(at: stamp + 200) && !aim.fresh(at: stamp + 201) && !aim.fresh(at: stamp - 51), "свежесть указателя")
  check(aim.canvas(in: aim.window, backing: 1) == CGRect(x: 2010, y: 69, width: 1347, height: 904), "второй экран и вкладки")
  check(aim.canvas(in: aim.window.offsetBy(dx: 80, dy: 0), backing: 1) == nil, "другое окно")
  check(Aim.samePosition(aim.window, aim.window.offsetBy(dx: 1, dy: -1)), "дробный сдвиг холста")
  check(!Aim.samePosition(aim.window, aim.window.offsetBy(dx: 20, dy: 0)), "перемещение окна")
  let sample: [String: Any] = [
    "base": geometry, "panel": [497,24,352,96,0], "mode": 1, "phase": 0, "hands": [], "aspect": 1.7778,
    "index": -1, "armed":true, "point":true, "parent":false, "holding":false, "progress":0, "edge":0,
    "step":1,"before":0,"value":0,"preview":false,"valid":false,"vertical":false,"measure":[],
    "zoom":1,"typeface":[],"original":[],"local":[],"selected":[],"radius":0,"children":[],
    "draft":[],"cursor":[],"shape": -1,"blocked":false,"dark":true
  ]
  check(try Command.decode(Data("listen".utf8)) == .listen, "одна фраза")
  check(try Command.decode(Data("mute".utf8)) == .mute, "отмена микрофона")
  check((try? Command.decode(Data("listen:external".utf8))) == nil, "параметры речи запрещены")
  var handles = sample
  handles["marks"] = [[100,200,3]]
  handles["hot"] = 3
  handles["container"] = [1,2,340,128,0]
  handles["insertion"] = [8,16,200,2,0]
  let overlayPacket = Data("hud:".utf8) + (try JSONSerialization.data(withJSONObject:handles))
  guard case .aim(let target?) = try Command.decode(overlayPacket) else {fatalError()}
  check(target.desktop?.hot == 3, "ручка интервала")
  handles["marks"] = (6...9).map { [100,200,$0] }
  handles["hot"] = 9
  let sides = Data("hud:".utf8) + (try JSONSerialization.data(withJSONObject:handles))
  guard case .aim(let edge?) = try Command.decode(sides) else {fatalError()}
  check(edge.desktop?.hot == 9, "ручки сторон фрейма")
  handles["marks"] = [[100,200,10]]
  let badMarks = Data("hud:".utf8) + (try JSONSerialization.data(withJSONObject:handles))
  check((try? Command.decode(badMarks)) == nil, "неизвестная ручка")
  let packet = Data("hud:".utf8) + (try JSONSerialization.data(withJSONObject:sample))
  guard case .aim(let value?) = try Command.decode(packet) else {fatalError()}
  check(value.presentation(at:stamp+200) == .live, "свежая схема")
  for delay: Int64 in [201, 500, 1000, 2000] {
    check(value.presentation(at:stamp+delay) == .panels, "пауза распознавания не закрывает панели")
    check(aim.presentation(at:stamp+delay) == .hidden, "запоздалое кольцо убрано")
  }
  check(value.presentation(at: stamp-51) == .hidden, "не показывать будущие кадры")
  check(!value.sameWindow(aim.window.offsetBy(dx: 18, dy: 0)), "не рисовать поверх другого окна")
  var retina = geometry
  retina[5] = 2
  check(try Aim(retina).canvas(in: aim.window, backing: 2) == aim.canvas(in: aim.window, backing: 1), "Retina")
  for (index, bad) in [(0, Double.infinity), (5, 0.0), (10, 2000.0), (14, -5.0), (18, 2.0)] {
    var invalid = geometry
    invalid[index] = bad
    check((try? Aim(invalid)) == nil, "некорректная геометрия")
  }
  check((try? Command.decode(Data("aim:[1,2]".utf8))) == nil, "неполная рамка")
  check(try Command.decode(Data("clearAim".utf8)) == .aim(nil), "снятие наведения")
  let root = randomBytes()
  var wire = Wire(key: root)
  let hello = wire.challenge
  do {
    try wire.accept(hello)
    fatalError()
  } catch {}
  check(!wire.authenticated, "нет доступа до проверки")
  let client = randomBytes().base64EncodedString()
  let challenge = String(decoding: hello.dropFirst(4), as: UTF8.self)
  func derive(_ label: String) -> Data {
    Data(
      HMAC<SHA256>.authenticationCode(
        for: Data("gc4|\(label)|\(challenge)|\(client)".utf8), using: SymmetricKey(data: root)))
  }
  let proof = Data("gc4.\(client).\(derive("proof").base64EncodedString())".utf8)
  try wire.accept(proof)
  var other = Wire(key: root)
  do {
    try other.accept(proof)
    fatalError()
  } catch {}
  let box = try ChaChaPoly.seal(
    Data("start".utf8), using: SymmetricKey(data: derive("panel")), nonce: Wire.number(1))
  let command = box.ciphertext + box.tag
  check(try wire.open(command) == .start, "запрос камеры")
  do {
    _ = try wire.open(command)
    fatalError()
  } catch {}
  do {
    _ = try wire.open(try wire.seal(Data("start".utf8)))
    fatalError()
  } catch {}
  check(
    Adapter.order.count == 21 && Set(Adapter.order).count == 21 && Adapter.order[4] == .thumbTip
      && Adapter.order[8] == .indexTip && Adapter.order[12] == .middleTip
      && Adapter.order[16] == .ringTip && Adapter.order[20] == .littleTip, "суставы")
  let clipped = Adapter.pack(side: "Left") { key in
    key == .wrist || key == .middleTip ? nil : (CGPoint(x: 0.25, y: 0.75), 0.9)
  }
  check(clipped?.joints.count == 21 && clipped?.joints[0][2] == 0
    && clipped?.joints[12][2] == 0 && clipped?.joints[13] == [0.25, 0.25, 0.9],
    "пропуски не сдвигают точки")
  check(Adapter.pack(side: "Right", point: { _ in nil }) == nil, "нет точек")
  check(randomBytes() != root, "разные сеансы")
  print("Swift · проверки протокола и Vision прошли")
}
final class Mock: Source {
  let queue: DispatchQueue
  var timer: DispatchSourceTimer?
  var preview = false
  init(_ queue: DispatchQueue) { self.queue = queue }
  func start(event: @escaping (Status) -> Void, frame: @escaping (Observation) -> Void) {
    event(.running)
    print("started")
    fflush(stdout)
    let source = DispatchSource.makeTimerSource(queue: queue)
    timer = source
    source.schedule(deadline: .now() + 0.04, repeating: 1 / 30.0)
    var last = 0.0
    source.setEventHandler {
      let t = now()
      let image = self.preview && t - last >= 1.0 / 12
      if image { last = t }
      let points: [[Double]] = (0..<21).map { (i: Int) -> [Double] in
        let x = Double(i % 5) * 0.03
        let y = Double(i / 5) * 0.05
        return [0.45 + x, 0.7 - y, 0.95]
      }
      frame(
        Observation(
          time: unixMilliseconds(), width: 1280, height: 720,
          hands: [Pose(side: "Left", joints: points)],
          jpeg: image ? Data([255, 216, 255]) + Data(count: 12000) : nil))
    }
    source.resume()
  }
  func stop() {
    if timer != nil {
      print("stopped")
      fflush(stdout)
    }
    timer?.cancel()
    timer = nil
    preview = false
  }
  func show(_ visible: Bool) { preview = visible }
}
if CommandLine.arguments.count == 1 {
  try tests()
  exit(0)
}
let queue = DispatchQueue(label: "fixture")
let key = FileHandle.standardInput.readData(ofLength: 32)
guard key.count == 32, let port = UInt16(CommandLine.arguments[1]) else { exit(3) }
let server = try Server(queue: queue, key: key, source: Mock(queue), port: port)
if CommandLine.arguments.count == 3 {
  let mode = CommandLine.arguments[2]
  server.promptInterval = 0
  if mode == "expire" { server.confirmationTimeout = 0.15 }
  server.confirm = { code, reply in
    print("confirm \(code)")
    fflush(stdout)
    if mode != "wait" {
      queue.asyncAfter(deadline: .now() + (mode == "expire" ? 0.25 : 0.05)) {
        reply(mode != "deny")
      }
    }
  }
  server.dismiss = {
    print("dismiss")
    fflush(stdout)
  }
}
server.onAim = { value, _ in
  print(value == nil ? "clear" : "aim")
  fflush(stdout)
}
server.listening = {
  print("port \($0)")
  fflush(stdout)
}
server.failure = { _ in
  print("busy")
  fflush(stdout)
  exit(2)
}
server.start()
dispatchMain()
