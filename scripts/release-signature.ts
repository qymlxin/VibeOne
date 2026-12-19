import { spawnSync } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'

export type SignerOptions = {
  signature?: string
  signer?: string
  allowedSigners?: string
  revokedKeys?: string
}

function externalFile(root: string, file: string, limit: number) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size === 0 || stat.size > limit)
    throw Error('Expected a bounded external signature or trust file')
  const path = realpathSync(file)
  const suffix = relative(root, path)
  if (!(suffix.startsWith('..' + sep) || isAbsolute(suffix)))
    throw Error('Signature and trust files must be outside the release directory')
  return path
}

export function hasSignatureOptions(policy: SignerOptions) {
  return [policy.signature, policy.signer, policy.allowedSigners, policy.revokedKeys].some(
    (value) => value !== undefined,
  )
}

export function verifySigner(root: string, checksums: Buffer, policy: SignerOptions) {
  if (!hasSignatureOptions(policy)) return
  verifyDetached(root, checksums, policy, 'vibeone-release')
}

export function verifyAcceptanceSigner(root: string, record: Buffer, policy: SignerOptions) {
  verifyDetached(root, record, policy, 'vibeone-acceptance')
}

function verifyDetached(
  root: string,
  bytes: Buffer,
  policy: SignerOptions,
  namespace: 'vibeone-release' | 'vibeone-acceptance',
) {
  const { signature, signer, allowedSigners, revokedKeys } = policy
  if (
    !signature ||
    !signer ||
    !allowedSigners ||
    revokedKeys === '' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._@+-]{0,253}$/.test(signer)
  )
    throw Error(
      'Use --signature, an exact --signer and --allowed-signers together, with optional --revoked-keys',
    )
  const base = realpathSync(root)
  const result = spawnSync(
    '/usr/bin/ssh-keygen',
    [
      '-Y',
      'verify',
      '-n',
      namespace,
      '-I',
      signer,
      '-s',
      externalFile(base, signature, 65536),
      '-f',
      externalFile(base, allowedSigners, 4 * 1024 * 1024),
      ...(revokedKeys ? ['-r', externalFile(base, revokedKeys, 16 * 1024 * 1024)] : []),
    ],
    {
      input: bytes,
      env: { LANG: 'C' },
      timeout: 15_000,
      stdio: ['pipe', 'ignore', 'ignore'],
    },
  )
  if (result.error)
    throw Error('Could not run /usr/bin/ssh-keygen for offline signature verification')
  if (result.status !== 0)
    throw Error(
      namespace === 'vibeone-release'
        ? 'Release signature or signer policy rejected'
        : 'Acceptance signature or signer policy rejected',
    )
}
