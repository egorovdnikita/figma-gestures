import CryptoKit
import Foundation

// Отдельный ключ доступа плагина. Файл установки остаётся у помощника.
func panelCredential(_ root: SymmetricKey) -> SymmetricKey {
  SymmetricKey(data: HMAC<SHA256>.authenticationCode(
    for: Data("gc4|paired-panel-v1".utf8), using: root))
}

struct Pairing {
  private let secret = Curve25519.KeyAgreement.PrivateKey()
  private let commitment: Data
  private let hello: String
  private var mac: String { secret.publicKey.rawRepresentation.base64EncodedString() }
  var offer: Data { Data("offer1.\(mac)".utf8) }

  init(_ request: String, challenge: Data) throws {
    guard request.hasPrefix("pair1."), let hash = Data(base64Encoded: String(request.dropFirst(6))),
      hash.count == 32 else { throw WireError.invalid }
    commitment = hash
    hello = String(decoding: challenge, as: UTF8.self)
  }

  func verify(_ reveal: String) throws -> Confirmation {
    let panel = String(reveal.dropFirst(6))
    guard reveal.hasPrefix("open1."), let raw = Data(base64Encoded: panel), raw.count == 32,
      raw.base64EncodedString() == panel,
      Data(SHA256.hash(data: Data("\(hello)|\(panel)".utf8))) == commitment
    else { throw WireError.invalid }
    let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: raw)
    let shared = try secret.sharedSecretFromKeyAgreement(with: peer)
    let salt = Data(SHA256.hash(data: Data("pair1|\(hello)|\(panel)|\(mac)".utf8)))
    func derive(_ purpose: String) -> SymmetricKey {
      shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt,
        sharedInfo: Data(purpose.utf8), outputByteCount: 32)
    }
    let number = derive("compare").withUnsafeBytes { bytes in
      bytes.prefix(4).reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
    }
    return Confirmation(code: String(format: "%06u", number % 1_000_000), key: derive("credential"))
  }

  struct Confirmation {
    let code: String
    fileprivate let key: SymmetricKey
    func grant(_ root: Data) throws -> Data {
      let token = panelCredential(SymmetricKey(data: root)).withUnsafeBytes { Data($0) }
      let box = try ChaChaPoly.seal(token, using: key)
      return Data("grant1.\(box.combined.base64EncodedString())".utf8)
    }
  }
}
