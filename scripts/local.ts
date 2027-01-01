import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
export const support = join(homedir(), 'Library/Application Support/Gesture Controls')
export function installationKey() {
  mkdirSync(support, { recursive: true, mode: 0o700 })
  chmodSync(support, 0o700)
  const path = join(support, 'installation.key')
  if (!existsSync(path)) writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  chmodSync(path, 0o600)
  const key = readFileSync(path)
  if (key.length !== 32) throw Error('Ключ установки повреждён')
  return key.toString('base64')
}
if (process.argv.includes('--prepare-installation')) installationKey()
