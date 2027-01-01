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
  var challenge: Data { Data("gc2.\(nonce)".utf8) }
  var authenticated: Bool { sending != nil }
  mutating func accept(_ data: Data) throws {
    let fields = String(decoding: data, as: UTF8.self).split(
      separator: ".", omittingEmptySubsequences: false)
    guard !authenticated, fields.count == 3, fields[0] == "gc2",
      Data(base64Encoded: String(fields[1]))?.count == 32,
      let proof = Data(base64Encoded: String(fields[2]))
    else { throw WireError.invalid }
    func context(_ purpose: String) -> Data { Data("gc2|\(purpose)|\(nonce)|\(fields[1])".utf8) }
    guard
      HMAC<SHA256>.isValidAuthenticationCode(proof, authenticating: context("proof"), using: root)
    else { throw WireError.invalid }
    func derive(_ name: String) -> SymmetricKey {
      SymmetricKey(data: HMAC<SHA256>.authenticationCode(for: context(name), using: root))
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
    guard let key = receiving, data.count > 16, data.count < 64 else { throw WireError.invalid }
    let box = try ChaChaPoly.SealedBox(
      nonce: Self.number(incoming + 1), ciphertext: data.dropLast(16), tag: data.suffix(16))
    let raw = try ChaChaPoly.open(box, using: key)
    guard let command = Command(rawValue: String(decoding: raw, as: UTF8.self)) else {
      throw WireError.invalid
    }
    incoming += 1
    return command
  }
}
enum Command: String { case start, stop, show, hide, pong }
enum Status: String {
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
}
func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }
func unixMilliseconds() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
