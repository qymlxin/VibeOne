import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const signature = 'manifest.sig'
const manifest = 'manifest.json'

function bounded(path: string, limit: number, secret = false) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.nlink !== 1 || info.size > limit || !lstatSync(path).isFile())
      throw Error('Expected bounded regular file without links')
    if (
      secret &&
      process.platform !== 'win32' &&
      (info.mode & 0o077 || info.uid !== process.getuid?.())
    )
      throw Error('Signing key must be private to its owner')
    const bytes = Buffer.alloc(info.size + 1)
    let n = 0
    while (n < bytes.length) {
      const count = readSync(fd, bytes, n, bytes.length - n, null)
      if (!count) break
      n += count
    }
    if (n !== info.size) throw Error('File changed during read')
    return bytes.subarray(0, n)
  } finally {
    closeSync(fd)
  }
}

function key(file: string, secret: boolean) {
  try {
    const pem = bounded(file, 4096, secret).toString('utf8').trim()
    const type = secret ? 'PRIVATE KEY' : 'PUBLIC KEY'
    if (
      !pem.startsWith('-----BEGIN ' + type + '-----') ||
      !pem.endsWith('-----END ' + type + '-----') ||
      pem.split('-----BEGIN ').length !== 2
    )
      throw Error()
    const key = secret ? createPrivateKey(pem) : createPublicKey(pem)
    if (key.asymmetricKeyType !== 'ed25519') throw Error()
    return key
  } catch {
    throw Error(
      secret
        ? 'Expected private Ed25519 PEM in an owner-only file'
        : 'Expected independent Ed25519 public PEM',
    )
  }
}

export function manifestWriter(signKey?: string) {
  const signer = signKey === undefined ? undefined : key(signKey, true)
  return (directory: string, value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n')
    const options = { flag: 'wx', mode: 0o600 }
    if (signer) writeFileSync(join(directory, signature), sign(null, bytes, signer), options)
    writeFileSync(join(directory, manifest), bytes, options)
  }
}

export function verifiedManifest(directory: string, verifyKey?: string) {
  if (!lstatSync(directory).isDirectory()) throw Error('Expected snapshot directory without links')
  const bytes = bounded(join(directory, manifest), 16384)
  const file = join(directory, signature)
  const signed = !!lstatSync(file, { throwIfNoEntry: false })
  if (signed || verifyKey !== undefined) {
    if (!signed || !verifyKey)
      throw Error('Both a signature and an independent verification key are required')
    const publicKey = key(verifyKey, false)
    if (!verify(null, bytes, publicKey, bounded(file, 64)))
      throw Error('Snapshot signature invalid')
  }
  return { body: new TextDecoder('utf-8', { fatal: true }).decode(bytes), signed }
}
