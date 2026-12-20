import { createHmac, timingSafeEqual } from 'node:crypto'

export interface CloudEvent<T = unknown> {
  specversion: '1.0'
  id: string
  source: string
  type: string
  subject: string
  time: string
  datacontenttype: 'application/json'
  data: T
}

export function event<T>(
  project: string,
  id: string,
  type: string,
  subject: string,
  time: string,
  data: T,
): CloudEvent<T> {
  return {
    specversion: '1.0',
    id,
    source: '/vibeone/projects/' + project,
    type: 'io.vibeone.' + type,
    subject,
    time,
    datacontenttype: 'application/json',
    data,
  }
}
function sign(body: Buffer | string, key: string, timestamp: string) {
  return (
    'sha256=' +
    createHmac('sha256', key)
      .update(timestamp + '.')
      .update(body)
      .digest('hex')
  )
}
export function signedRequest(payload: CloudEvent, key: string, now = Date.now()) {
  const timestamp = String(Math.floor(now / 1000))
  const body = JSON.stringify(payload)
  return {
    body,
    headers: {
      'content-type': 'application/cloudevents+json',
      'x-vibeone-timestamp': timestamp,
      'x-vibeone-signature': sign(body, key, timestamp),
      'idempotency-key': payload.id,
    },
  }
}
/** Verify the unparsed bytes. Consumers must also deduplicate source + event id. */
export function verifyRequest(
  raw: Buffer | string,
  timestamp: string,
  signature: string,
  key: string,
  now = Date.now(),
) {
  if (
    !key ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300 ||
    !/^sha256=[0-9a-f]{64}$/.test(signature)
  )
    return false
  return timingSafeEqual(Buffer.from(sign(raw, key, timestamp)), Buffer.from(signature))
}
