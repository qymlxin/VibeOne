import { acquireLease } from '../packages/contracts/lease.ts'

const file = process.argv[2]
if (!file || !process.send) throw Error('A host maintenance process is required')
process.umask(0o077)
const lock = acquireLease(file)
process.once('disconnect', () => lock.close())
process.send('locked')
