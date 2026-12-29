import { connect } from 'node:net'
import { createConnection, type RowDataPacket } from 'mysql2'
import { createClient } from '@redis/client'
import type { ResourceConfig } from './config.ts'

type Database = Extract<ResourceConfig, { type: 'mysql' | 'redis' }>
const timeout = 5000
const tls = { minVersion: 'TLSv1.2', rejectUnauthorized: true } as const

async function bounded<T>(read: () => Promise<T>) {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Database probe timed out')), timeout)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
async function mysql({ host, port, user }: Database, password: string) {
  // Hold the original TCP socket so that a stalled TLS upgrade can also be cancelled.
  const stream = connect({ host, port })
  try {
    const client = createConnection({
      host,
      port,
      user,
      password,
      stream,
      connectTimeout: timeout,
      flags: ['-LOCAL_FILES', '-MULTI_STATEMENTS'],
      multipleStatements: false,
      ssl: { ...tls, verifyIdentity: true },
    })
    try {
      return await bounded(
        () =>
          new Promise<boolean>((resolve, reject) => {
            client.on('error', reject)
            client.query<RowDataPacket[]>('SELECT 1 AS health', (error, rows) => {
              if (error) return reject(error)
              resolve(rows?.length === 1 && rows[0]?.health === 1)
            })
          }),
      )
    } finally {
      client.destroy()
    }
  } finally {
    stream.destroy()
  }
}
async function redis({ host, port, user }: Database, password: string) {
  const client = createClient({
    username: user,
    password,
    disableOfflineQueue: true,
    disableClientInfo: true,
    maintNotifications: 'disabled',
    RESP: 2,
    socket: {
      ...tls,
      tls: true,
      servername: host,
      host,
      port,
      reconnectStrategy: false,
      connectTimeout: timeout,
      socketTimeout: timeout,
    },
  })
  try {
    return await bounded(
      () =>
        new Promise<boolean>((resolve, reject) => {
          client.on('error', reject)
          client
            .connect()
            .then(() => client.ping())
            .then((reply) => resolve(reply === 'PONG'), reject)
        }),
    )
  } finally {
    if (client.isOpen) client.destroy()
  }
}
export function checkDatabase(resource: Database, password: string) {
  return resource.type === 'mysql' ? mysql(resource, password) : redis(resource, password)
}
