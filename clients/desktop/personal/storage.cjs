// Only the hidden, sandboxed health document gets this preload. Never expose
// an API to its page or the chat renderer. Read values only for known keys.
const { ipcRenderer } = require('electron')
const globals = {
  theme: 'vo:theme',
  accent: 'vo:accent',
  rail: 'vo:rail',
  details: 'vo:details',
  trajectory: 'vibeone:trajectory-display-mode',
}
const prefix = { widths: 'vo:widths:', avatars: 'vo:avatar:1:' }
const project = /^(VO|P[0-9a-f]{32})$/
const scoped = /^vo:(widths|avatar:1):\["owner","(VO|P[0-9a-f]{32})"\]$/
const maxBytes = 16 * 1024 * 1024

function restoreSettings(entries) {
  for (const [name, value, settings] of entries) {
    if (Object.hasOwn(globals, name)) localStorage.setItem(globals[name], value)
    else if (Object.hasOwn(prefix, name) && project.test(value)) {
      localStorage.setItem(
        prefix[name] + JSON.stringify(['owner', value]),
        JSON.stringify(settings),
      )
    } else throw Error()
  }
}
function settings() {
  const entries = []
  for (const [name, key] of Object.entries(globals)) {
    const value = localStorage.getItem(key)
    if (value !== null) entries.push([name, value])
  }
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    const parts = scoped.exec(key)
    if (!parts) continue
    const raw = localStorage.getItem(key)
    if (!raw || entries.length >= 2048) throw Error()
    entries.push([parts[1] === 'widths' ? 'widths' : 'avatars', parts[2], JSON.parse(raw)])
  }
  return entries
}

function records(initial) {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('vibeone-app-data', 1)
    opening.onblocked = opening.onerror = () => reject(Error())
    opening.onupgradeneeded = () => {
      // A vanished database after restore is a failure, not an empty export.
      if (!initial) opening.transaction.abort()
      else opening.result.createObjectStore('records')
    }
    opening.onsuccess = () => {
      const db = opening.result
      const result = []
      let bytes = 0
      try {
        const tx = db.transaction('records', initial ? 'readwrite' : 'readonly')
        tx.onabort = () => reject(Error())
        tx.oncomplete = () => resolve(result)
        const store = tx.objectStore('records')
        if (initial) {
          for (const [scope, app, revision, value] of initial)
            store.add({ revision, raw: JSON.stringify(value) }, [
              scope,
              'owner',
              'dev.vibeone.' + app,
            ])
          return
        }
        const query = store.openKeyCursor()
        query.onsuccess = () => {
          const cursor = query.result
          if (!cursor) return
          const key = cursor.key
          if (
            !Array.isArray(key) ||
            key.length !== 3 ||
            typeof key[0] !== 'string' ||
            !project.test(key[0]) ||
            key[1] !== 'owner' ||
            !['dev.vibeone.journal', 'dev.vibeone.board'].includes(key[2])
          ) {
            cursor.continue()
            return
          }
          const read = store.get(key)
          read.onsuccess = () => {
            try {
              const { revision, raw } = read.result
              if (
                typeof revision !== 'string' ||
                revision.length !== 36 ||
                typeof raw !== 'string' ||
                Object.keys(read.result).length !== 2 ||
                raw.length > 512 * 1024
              )
                throw Error()
              bytes += new TextEncoder().encode(raw).length
              if (bytes > maxBytes || result.length >= 2048) throw Error()
              result.push([key[0], key[2].slice('dev.vibeone.'.length), revision, JSON.parse(raw)])
              cursor.continue()
            } catch {
              tx.abort()
            }
          }
        }
      } catch {
        reject(Error())
      } finally {
        db.close()
      }
    }
  })
}

const channel = 'vo:private-settings:'
function once(name, action) {
  ipcRenderer.once(channel + name, async (_event, value) => {
    try {
      if (
        location.href !== 'http://127.0.0.1:4331/healthz' ||
        document.contentType !== 'application/json' ||
        document.querySelector('pre')?.textContent.trim() !== '{"status":"ok"}'
      )
        throw Error()
      const data = await action(value)
      ipcRenderer.send(channel + name, data)
    } catch {
      ipcRenderer.send(channel + name, null)
    }
  })
}

if (process.isMainFrame && process.sandboxed) {
  once('check', async () => true)
  once('restore', async (snapshot) => {
    restoreSettings(snapshot.preferences)
    await records(snapshot.records)
    once('capture', async () => ({ preferences: settings(), records: await records() }))
    return true
  })
}
