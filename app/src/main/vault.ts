// Encrypted local vault. Everything SignKit stores lives under <userData>/vault,
// encrypted with AES-256-GCM. The master key is protected by the OS keychain
// (Electron safeStorage → DPAPI on Windows, Keychain on macOS, libsecret on Linux).
import { app, safeStorage } from 'electron'
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto'
import { promises as fs, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'

let masterKey: Buffer | null = null

export function vaultDir(): string {
  const dir = join(app.getPath('userData'), 'vault')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function loadKey(): Buffer {
  if (masterKey) return masterKey
  const keyFile = join(vaultDir(), 'master.key')
  if (existsSync(keyFile)) {
    const raw = readFileSync(keyFile)
    masterKey = safeStorage.isEncryptionAvailable() ? Buffer.from(safeStorage.decryptString(raw), 'base64') : raw
  } else {
    masterKey = randomBytes(32)
    const out = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(masterKey.toString('base64'))
      : masterKey
    writeFileSync(keyFile, out, { mode: 0o600 })
  }
  return masterKey
}

export function encrypt(data: Buffer): Buffer {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', loadKey(), iv)
  const enc = Buffer.concat([c.update(data), c.final()])
  return Buffer.concat([Buffer.from('SKV1'), iv, c.getAuthTag(), enc])
}

export function decrypt(blob: Buffer): Buffer {
  if (blob.subarray(0, 4).toString() !== 'SKV1') throw new Error('Not a SignKit vault file')
  const iv = blob.subarray(4, 16)
  const tag = blob.subarray(16, 32)
  const d = createDecipheriv('aes-256-gcm', loadKey(), iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(blob.subarray(32)), d.final()])
}

function p(rel: string): string {
  const full = join(vaultDir(), rel)
  mkdirSync(dirname(full), { recursive: true })
  return full
}

export async function writeBlob(rel: string, data: Buffer | Uint8Array): Promise<void> {
  const tmp = p(rel) + '.tmp'
  await fs.writeFile(tmp, encrypt(Buffer.from(data)))
  await fs.rename(tmp, p(rel))
}

export async function readBlob(rel: string): Promise<Buffer> {
  return decrypt(await fs.readFile(p(rel)))
}

export async function hasBlob(rel: string): Promise<boolean> {
  return existsSync(p(rel))
}

export async function removeBlob(rel: string): Promise<void> {
  await fs.rm(p(rel), { force: true, recursive: true })
}

export async function writeJson<T>(rel: string, value: T): Promise<void> {
  await writeBlob(rel, Buffer.from(JSON.stringify(value)))
}

export async function readJson<T>(rel: string, fallback: T): Promise<T> {
  if (!existsSync(p(rel))) return fallback
  return JSON.parse((await readBlob(rel)).toString('utf8')) as T
}

export async function listDir(rel: string): Promise<string[]> {
  const dir = p(rel + '/.keep')
  return (await fs.readdir(dirname(dir))).filter((f) => f !== '.keep')
}

export function sha256(data: Buffer | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export function uid(): string {
  return randomBytes(9).toString('base64url')
}
