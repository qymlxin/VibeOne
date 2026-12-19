import { claimJob, safeReason } from './claim-storage.ts'

// Only fixed, operator-assembled volumes. No network client or Kubernetes credentials.
process.umask(0o077)
try {
  const result = await claimJob(
    {
      source: '/source',
      archive: '/archive',
      target: '/target',
      key: '/keys/ed25519.pem',
      memory: '/private-keys',
      scratch: '/tmp',
    },
    process.argv.slice(2),
  )
  console.info(JSON.stringify(result))
} catch (error) {
  console.error(safeReason(error))
  process.exitCode = 1
}
