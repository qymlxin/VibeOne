// Only app-owned data is serialized. No Chromium profile or authentication
// files are read. Validate both directions before using this local format.
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fsyncSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const maxBytes = 16 * 1024 * 1024
const maxRecord = 512 * 1024
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const projects = /^(VO|P[0-9a-f]{32})$/
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const text = (v, n) => typeof v === 'string' && v.length <= n
const id = (v, re) => typeof v === 'string' && re.test(v)
const plain = (v) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype
const exact = (v, keys) =>
  plain(v) && keys.length === Object.keys(v).length && keys.every((k) => Object.hasOwn(v, k))
function check(value) {
  if (!value) throw Error('Personal data unavailable')
}

const themes = {
  theme: ['light', 'dark', 'system'],
  accent: ['#3564f5', '#4f46e5', '#059669', '#d97706', '#e11d48', '#0891b2'],
  rail: ['open', 'closed'],
  details: ['open', 'closed'],
  trajectory: ['expanded', 'collapsed'],
}
const palette = [
  '#3564f5',
  '#208768',
  '#8055cf',
  '#d96a26',
  '#ea4057',
  '#168c99',
  '#c38a15',
  '#bd4b96',
]
const shapes = ['circle', 'square', 'hexagon', 'diamond', 'capsule', 'triangle']

function preference(entry) {
  check(Array.isArray(entry))
  const [key, scope, value] = entry
  check(typeof key === 'string')
  if (entry.length === 2) {
    check(Object.hasOwn(themes, key) && themes[key].includes(scope))
    return key
  }
  check(entry.length === 3 && id(scope, projects) && plain(value))
  if (key === 'widths') {
    const min = { navigation: 200, details: 280, reference: 280 }
    for (const [pane, size] of Object.entries(value)) {
      check(
        Object.hasOwn(min, pane) &&
          Number.isInteger(size) &&
          size >= min[pane] &&
          size <= (pane === 'navigation' ? 480 : 65535),
      )
    }
  } else {
    check(key === 'avatars')
    for (const [agent, look] of Object.entries(value)) {
      check(
        (agent === 'steward' || id(agent, uuid)) &&
          exact(look, ['color', 'shape']) &&
          palette.includes(look.color) &&
          shapes.includes(look.shape),
      )
    }
  }
  return key + ':' + scope
}

function table(rows) {
  check(Array.isArray(rows) && rows.length >= 2 && rows.length <= 41 && Array.isArray(rows[0]))
  const width = rows[0].length
  check(
    width >= 1 &&
      width <= 8 &&
      rows.every(
        (row) =>
          Array.isArray(row) &&
          row.length === width &&
          row.every((cell) => text(cell, 400) && !/[\r\n\t]/.test(cell)),
      ),
  )
  check(
    rows[0].every((cell) => cell.trim()) &&
      rows.slice(1).some((row) => row.some((cell) => cell.trim())),
  )
}

function record(entry) {
  check(Array.isArray(entry) && entry.length === 4)
  const [scope, app, revision, data] = entry
  const journal = app === 'journal'
  check(id(scope, projects) && (journal || app === 'board') && id(revision, uuid))
  check(
    exact(data, ['version', 'items']) &&
      data.version === 1 &&
      Array.isArray(data.items) &&
      data.items.length <= (journal ? 256 : 300),
  )
  check(Buffer.byteLength(JSON.stringify(data)) <= maxRecord)
  const ids = new Set()
  for (const item of data.items) {
    check(
      exact(item, [
        'id',
        'title',
        'updated',
        'body',
        ...(journal ? ['kind', 'favorite'] : ['status', 'due']),
      ]),
    )
    check(
      id(item.id, uuid) &&
        !ids.has(item.id) &&
        text(item.title, 100) &&
        item.title.trim() &&
        !/[\r\n]/.test(item.title),
    )
    ids.add(item.id)
    check(Number.isSafeInteger(item.updated) && item.updated > 0 && item.updated <= 8.64e15)
    if (journal) {
      check(['note', 'snippet', 'table'].includes(item.kind) && typeof item.favorite === 'boolean')
      if (item.kind === 'table') table(item.body)
      else check(text(item.body, 64000) && item.body.trim())
    } else {
      check(['todo', 'doing', 'done'].includes(item.status) && text(item.body, 16000))
      if (item.due !== '') {
        check(id(item.due, /^[1-9]\d{3}-\d{2}-\d{2}$/))
        const date = new Date(item.due + 'T00:00:00Z')
        check(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === item.due)
      }
    }
  }
  return scope + ':' + app
}

function valid(data) {
  check(exact(data, ['preferences', 'records']))
  for (const [entries, key] of [
    [data.preferences, preference],
    [data.records, record],
  ]) {
    check(Array.isArray(entries) && entries.length <= 2048)
    check(new Set(entries.map(key)).size === entries.length)
  }
  return data
}

function checked(info, directory = false) {
  check(info.uid === process.getuid() && (info.mode & 0o7777) === (directory ? 0o700 : 0o600))
  check(directory ? info.isDirectory() : info.isFile() && info.nlink === 1)
  return info
}

export function privateDirectory(path) {
  check(realpathSync(path) === path)
  return checked(lstatSync(path), true)
}

function installation(root) {
  const folder = privateDirectory(root)
  // The existing per-installation DB identity prevents accidental restore
  // after replacing a personal directory. No contents or keys are inspected.
  const db = checked(lstatSync(join(root, 'chat.sqlite')))
  return hash(JSON.stringify([folder.ino, folder.birthtimeMs, db.ino, db.birthtimeMs]))
}

function read(path) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) return null
  checked(info)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = checked(fstatSync(fd))
    check(
      opened.ino === info.ino &&
        opened.dev === info.dev &&
        opened.size > 0 &&
        opened.size <= maxBytes,
    )
    const bytes = Buffer.alloc(opened.size + 1)
    let n = 0
    while (n < bytes.length) {
      const got = readSync(fd, bytes, n, bytes.length - n)
      if (!got) break
      n += got
    }
    check(n === opened.size)
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n))
    return { raw, stamp: [opened.ino, opened.ctimeMs, hash(raw)].join(':') }
  } finally {
    closeSync(fd)
  }
}

function encode(binding, data) {
  const body = { version: 1, binding, data: valid(data) }
  const raw = JSON.stringify({ ...body, checksum: hash(JSON.stringify(body)) }) + '\n'
  check(Buffer.byteLength(raw) <= maxBytes)
  return raw
}

export function openState(root) {
  const binding = installation(root)
  const path = join(root, 'desktop-local-data.json')
  const previous = read(path)
  const data = previous ? JSON.parse(previous.raw).data : { preferences: [], records: [] }
  if (previous) check(encode(binding, data) === previous.raw)
  let closed = false
  return {
    data,
    save(next) {
      check(!closed)
      closed = true
      const raw = encode(binding, next)
      if (raw === previous?.raw || (!previous && !next.preferences.length && !next.records.length))
        return
      check(installation(root) === binding)
      const temp = join(root, '.desktop-data-' + randomUUID())
      const fd = openSync(
        temp,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      )
      let staged = true
      try {
        try {
          checked(fstatSync(fd))
          writeFileSync(fd, raw)
          fsyncSync(fd)
        } finally {
          closeSync(fd)
        }
        // The supervised Host still owns the exclusive port at this point.
        check(installation(root) === binding && read(path)?.stamp === previous?.stamp)
        renameSync(temp, path)
        staged = false
      } finally {
        if (staged) unlinkSync(temp)
      }
    },
  }
}
