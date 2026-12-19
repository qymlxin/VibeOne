import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { workerPlan } from '../../packages/contracts/worker-setup.ts'

export function readPlan(file: string, pin?: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size < 2 ||
      info.size > 4096 ||
      !lstatSync(file).isFile()
    )
      throw Error()
    const data = Buffer.alloc(info.size + 1)
    let bytes = 0
    while (bytes < data.length) {
      const n = readSync(fd, data, bytes, data.length - bytes, null)
      if (!n) break
      bytes += n
    }
    if (bytes !== info.size) throw Error()
    if (
      pin !== undefined &&
      createHash('sha256').update(data.subarray(0, bytes)).digest('hex') !== pin
    )
      throw Error('Worker plan digest mismatch')
    return workerPlan.parse(JSON.parse(data.toString('utf8', 0, bytes)))
  } finally {
    closeSync(fd)
  }
}
