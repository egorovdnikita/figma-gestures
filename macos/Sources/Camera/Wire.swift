import CryptoKit
import Foundation

enum WireError: Error { case invalid }
func randomBytes() -> Data { SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) } }
struct Wire {
  private let root: SymmetricKey
  private let nonce = randomBytes().base64EncodedString()
  private var sending: SymmetricKey?
  private var receiving: SymmetricKey?
  private var outgoing: UInt64 = 0
  private var incoming: UInt64 = 0
  init(key: Data) { root = SymmetricKey(data: key) }
  var challenge: Data { Data("gc4.\(nonce)".utf8) }
  var authenticated: Bool { sending != nil }
  mutating func accept(_ data: Data) throws {
    let fields = String(decoding: data, as: UTF8.self).split(
      separator: ".", omittingEmptySubsequences: false)
    guard !authenticated, fields.count == 3, fields[0] == "gc4",
      Data(base64Encoded: String(fields[1]))?.count == 32,
      let proof = Data(base64Encoded: String(fields[2]))
    else { throw WireError.invalid }
    func context(_ purpose: String) -> Data { Data("gc4|\(purpose)|\(nonce)|\(fields[1])".utf8) }
    // Ранее подключённые панели продолжают работать с прежним ключом.
    let paired = panelCredential(root)
    let credential = HMAC<SHA256>.isValidAuthenticationCode(
      proof, authenticating: context("proof"), using: paired) ? paired : root
    guard HMAC<SHA256>.isValidAuthenticationCode(
      proof, authenticating: context("proof"), using: credential) else { throw WireError.invalid }
    func derive(_ name: String) -> SymmetricKey {
      SymmetricKey(data: HMAC<SHA256>.authenticationCode(for: context(name), using: credential))
    }
    sending = derive("camera")
    receiving = derive("panel")
  }
  static func number(_ n: UInt64) throws -> ChaChaPoly.Nonce {
    var bytes = Data(count: 4)
    withUnsafeBytes(of: n.bigEndian) { bytes.append(contentsOf: $0) }
    return try ChaChaPoly.Nonce(data: bytes)
  }
  mutating func seal(_ data: Data) throws -> Data {
    guard let key = sending else { throw WireError.invalid }
    outgoing += 1
    let box = try ChaChaPoly.seal(data, using: key, nonce: Self.number(outgoing))
    return box.ciphertext + box.tag
  }
  mutating func open(_ data: Data) throws -> Command {
    guard let key = receiving, data.count > 16, data.count <= 4096 else { throw WireError.invalid }
    let box = try ChaChaPoly.SealedBox(
      nonce: Self.number(incoming + 1), ciphertext: data.dropLast(16), tag: data.suffix(16))
    let raw = try ChaChaPoly.open(box, using: key)
    let command = try Command.decode(raw)
    incoming += 1
    return command
  }
}
enum Command: Equatable {
  case start, stop, show, hide, pong, listen, mute
  case aim(Aim?)
  static func decode(_ bytes: Data) throws -> Command {
    switch String(decoding: bytes, as: UTF8.self) {
    case "listen": return .listen
    case "mute": return .mute
    case "start": return .start
    case "stop": return .stop
    case "show": return .show
    case "hide": return .hide
    case "pong": return .pong
    case "clearAim": return .aim(nil)
    default:
      if bytes.starts(with: Data("hud:".utf8)) {
        let desktop = try JSONDecoder().decode(Desktop.self, from: bytes.dropFirst(4))
        try desktop.validate()
        var aim = try Aim(desktop.base)
        aim.desktop = desktop
        return .aim(aim)
      }
      guard bytes.starts(with: Data("aim:".utf8)) else { throw WireError.invalid }
      return .aim(try Aim(JSONDecoder().decode([Double].self, from: bytes.dropFirst(4))))
    }
  }
}
enum Status: String {
  case aimShown, aimIdle, aimInactive, aimWindow, aimBounds, aimScreen, aimLate
  case online, permission, running, denied, missing, busy, stopped, probe, occupied
}
struct Pose: Codable {
  let side: String
  let joints: [[Double]]
}
struct Observation: Codable {
  let time: Int64
  let width: Int
  let height: Int
  let hands: [Pose]
  var jpeg: Data? = nil
  var editor: [Double]? = nil
}
func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }
func unixMilliseconds() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
