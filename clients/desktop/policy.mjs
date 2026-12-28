const loopback = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function launchOrigin(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.origin !== value) return null
  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback.has(url.hostname)))
    return value
  return null
}

export function permitted(origin, { url, resourceType }) {
  try {
    const target = new URL(url)
    if (
      !['http:', 'https:'].includes(target.protocol) ||
      target.origin !== origin ||
      target.username ||
      target.password
    )
      return false
    if (resourceType === 'mainFrame') return target.pathname === '/' && !target.search
    return resourceType !== 'subFrame'
  } catch {
    return false
  }
}

export const preferences = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  devTools: false,
  plugins: false,
  navigateOnDragDrop: false,
  spellcheck: false,
  disableDialogs: true,
})

export function restrictSession(session, origin, retained) {
  session.setPermissionCheckHandler(() => false)
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, callback) => callback(null))
  session.on('will-download', (event) => event.preventDefault())
  session.webRequest.onBeforeRequest((details, callback) => {
    if (retained) {
      if (!retained.alive()) return callback({ cancel: true })
      if (details.webContentsId === retained.helper)
        return callback({
          cancel:
            details.method !== 'GET' ||
            details.resourceType !== 'mainFrame' ||
            details.url !== origin + '/healthz',
        })
    }
    callback({ cancel: !permitted(origin, details) })
  })
}

export function restrictContents(contents) {
  const deny = (event) => event.preventDefault()
  for (const name of [
    'will-navigate',
    'will-frame-navigate',
    'will-redirect',
    'will-attach-webview',
    'page-title-updated',
  ])
    contents.on(name, deny)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}
