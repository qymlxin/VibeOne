import { createSocket } from 'node:dgram'
import { Resolver } from 'node:dns/promises'
import { once } from 'node:events'
import type { TestContext } from 'node:test'
import type { DnsRecord } from '../packages/contracts/domain-health.ts'
type Mode = 'approved' | 'changed' | 'extra' | 'absent' | 'missing' | 'failure' | 'silent'
const types = { A: 1, AAAA: 28, CNAME: 5 }
const name = (host: string) =>
  Buffer.concat([
    ...host.split('.').map((s) => Buffer.from(String.fromCharCode(s.length) + s)),
    Buffer.of(0),
  ])
const host = 'orders.example'
const owner = name(host)
function answer(kind: number, value: Buffer) {
  const prefix = Buffer.alloc(12)
  prefix.writeUInt16BE(0xc00c)
  prefix.writeUInt16BE(kind, 2)
  prefix.writeUInt16BE(1, 4)
  prefix.writeUInt32BE(60, 6)
  prefix.writeUInt16BE(value.length, 10)
  return Buffer.concat([prefix, value])
}
function answers(kind: number, mode: Mode) {
  if (mode === 'absent' || mode === 'missing' || mode === 'failure') return []
  if (kind === types.CNAME)
    return [answer(kind, name(mode === 'changed' ? 'other.example' : 'EdGe.Example'))]
  if (kind === types.AAAA)
    return [answer(kind, Buffer.from('20010db8000000000000000000000001', 'hex'))]
  const ends = mode === 'changed' ? [1, 3] : mode === 'extra' ? [1, 2, 3] : [2, 1, 2]
  return ends.map((n) => answer(kind, Buffer.of(192, 0, 2, n)))
}

export async function dnsServer(t: TestContext) {
  const socket = createSocket('udp4')
  const queries: number[] = []
  let mode: Mode = 'approved'
  const end = 12 + owner.length
  socket.on('message', (packet, peer) => {
    if (packet.length < end + 4 || !packet.subarray(12, end).equals(owner)) return
    const kind = packet.readUInt16BE(end)
    queries.push(kind)
    if (mode === 'silent') return
    const records = answers(kind, mode)
    const response = Buffer.alloc(12)
    response.writeUInt16BE(packet.readUInt16BE(0))
    const rcode = mode === 'missing' ? 3 : mode === 'failure' ? 2 : 0
    response.writeUInt16BE(0x8580 | rcode, 2)
    response.writeUInt16BE(1, 4)
    response.writeUInt16BE(records.length, 6)
    socket.send(
      Buffer.concat([response, packet.subarray(12, end + 4), ...records]),
      peer.port,
      peer.address,
    )
  })
  socket.bind(0, '127.0.0.1')
  await once(socket, 'listening')
  t.after(() => socket.close())
  const { port } = socket.address()
  const resolve = Resolver.prototype.resolve
  const calls: { name: string; record: DnsRecord }[] = []
  // The application exposes no resolver selector. Redirect only the fixture's resolver.
  t.mock.method(
    Resolver.prototype,
    'resolve',
    function (this: Resolver, name: string, record: DnsRecord) {
      calls.push({ name, record })
      this.setServers(['127.0.0.1:' + port])
      return resolve.call(this, name, record)
    },
  )
  return { host, calls, queries, reply: (value: Mode) => (mode = value) }
}
