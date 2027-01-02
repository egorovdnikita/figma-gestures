import { x25519 } from '@noble/curves/ed25519.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { base64, unbase64 } from './camera'

const bytes = (value: string) => new TextEncoder().encode(value)

// Панель фиксирует свой открытый ключ до получения открытого ключа Mac.
// Код сверяется глазами и никогда не передаётся по сокету.
export function beginPairing(hello: string) {
  if (!/^gc4\.[A-Za-z0-9+/]{43}=$/.test(hello)) throw Error('hello')
  const { secretKey, publicKey } = x25519.keygen()
  const panel = base64(publicKey)
  return {
    request: 'pair1.' + base64(sha256(bytes(hello + '|' + panel))),
    verify(reply: string) {
      if (!/^offer1\.[A-Za-z0-9+/]{43}=$/.test(reply)) throw Error('offer')
      const mac = reply.slice(7)
      const shared = x25519.getSharedSecret(secretKey, unbase64(mac))
      const salt = sha256(bytes('pair1|' + hello + '|' + panel + '|' + mac))
      const derive = (name: string) => hkdf(sha256, shared, salt, bytes(name), 32)
      const number = new DataView(derive('compare').buffer).getUint32(0) % 1000000
      const key = derive('credential')
      return {
        reveal: 'open1.' + panel,
        code: String(number).padStart(6, '0'),
        open(message: string) {
          if (!/^grant1\.[A-Za-z0-9+/]{80}$/.test(message)) throw Error('grant')
          const data = unbase64(message.slice(7))
          return chacha20poly1305(key, data.slice(0, 12)).decrypt(data.slice(12))
        },
      }
    },
  }
}
