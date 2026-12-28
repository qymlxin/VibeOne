import type { Json } from '../../../packages/plugin-sdk/src/protocol.ts'

type Snapshot = { revision: string | null; value: Json }
type Edit = { expected: string | null; value: Json }
type Stored = { revision: string; raw: string }

const limit = 512 * 1024
const store = 'records'
const storage = '本机存储不可用或空间不足。请保留编辑内容，检查浏览器后重试。'
const changed = '其他窗口已修改记录，请保留当前编辑并重新核对。'
const stopped = '插件已停用或更新，请重新打开。'

function serialize(edit: Edit): Stored | null {
  const raw = JSON.stringify(edit.value)
  if (!raw || new TextEncoder().encode(raw).length > limit)
    throw Error('单个应用最多保存 512 KiB 数据。')
  return edit.value === null ? null : { revision: crypto.randomUUID(), raw }
}

// The read, revision check and write run within one IndexedDB transaction,
// including when two tabs of the same account try to save at the same time.
export async function record(
  scope: [string, string, string],
  active: () => boolean,
  edit?: Edit,
): Promise<Snapshot> {
  if (!active()) throw Error(stopped)
  const next = edit ? serialize(edit) : undefined
  return new Promise<Snapshot>((resolve, reject) => {
    const fail = (msg = storage) => reject(Error(msg))
    let opening: IDBOpenDBRequest,
      abandoned = false
    try {
      opening = globalThis.indexedDB.open('vibeone-app-data', 1)
    } catch {
      fail()
      return
    }
    opening.onupgradeneeded = () => opening.result.createObjectStore(store)
    opening.onerror = () => fail()
    opening.onblocked = () => {
      abandoned = true
      fail()
    }
    opening.onsuccess = () => {
      const db = opening.result
      db.onversionchange = () => db.close()
      if (abandoned || !active()) {
        db.close()
        fail(stopped)
        return
      }
      try {
        const tx = db.transaction(store, edit ? 'readwrite' : 'readonly')
        const records = tx.objectStore(store)
        let snapshot: Snapshot | undefined
        tx.onabort = () => fail()
        tx.oncomplete = () => {
          if (!active()) fail(stopped)
          else if (!snapshot) fail()
          else resolve(snapshot)
        }
        const read = records.get(scope)
        read.onsuccess = () => {
          try {
            if (!active()) {
              fail(stopped)
              tx.abort()
              return
            }
            const current = read.result as Stored | undefined
            if (edit && edit.expected !== (current?.revision ?? null)) {
              fail(changed)
              tx.abort()
              return
            }
            if (next === null) records.delete(scope)
            else if (next) records.put(next, scope)
            const result = next === undefined ? current : next
            snapshot = result
              ? { revision: result.revision, value: JSON.parse(result.raw) }
              : { revision: null, value: null }
          } catch {
            fail()
            tx.abort()
          }
        }
      } catch {
        fail()
      } finally {
        db.close()
      }
    }
  })
}

export function localRequest(scope: [string, string, string], active: () => boolean) {
  return async (endpoint: string, body?: Json): Promise<Json> => {
    if (endpoint === 'storage.read' && body === undefined) return record(scope, active)
    if (
      endpoint === 'storage.write' &&
      body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      Object.keys(body).length === 2 &&
      Object.hasOwn(body, 'expected') &&
      Object.hasOwn(body, 'value') &&
      (body.expected === null || typeof body.expected === 'string') &&
      body.value !== undefined
    ) {
      return record(scope, active, { expected: body.expected, value: body.value })
    }
    throw Error('不支持的本机数据请求。')
  }
}
