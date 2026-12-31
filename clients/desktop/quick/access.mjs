// This module and its preload exist only in the self-contained personal app.
export const origin = 'http://127.0.0.1:4331'
export const projectId = (id) => typeof id === 'string' && /^(VO|P[0-9a-f]{32})$/.test(id)
const documentURL = (value) => value === origin + '/' || value?.startsWith(origin + '/#')

export function personalMenu(app, Menu, select, browser) {
  const zh = app.getLocale().startsWith('zh')
  const edit = zh ? '编辑' : 'Edit'
  // AppKit dispatches to the focused control. No clipboard permission or
  // programmatic clipboard access is needed in the app or either renderer.
  return Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: 'quit', accelerator: 'Command+Q' }] },
    ...(select
      ? [
          {
            label: zh ? '连接' : 'Connection',
            submenu: [
              {
                id: 'switch-connection',
                label: zh ? '切换连接…' : 'Switch Connection…',
                accelerator: 'Command+Shift+K',
                click: () => select(),
              },
              ...(browser
                ? [
                    {
                      id: 'open-browser',
                      label: zh ? '在浏览器中打开' : 'Open in Browser',
                      click: () => browser(),
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
    {
      label: edit,
      submenu: [
        { role: 'undo', accelerator: 'Command+Z' },
        { role: 'redo', accelerator: 'Command+Shift+Z' },
        { type: 'separator' },
        { role: 'cut', accelerator: 'Command+X' },
        { role: 'copy', accelerator: 'Command+C' },
        { role: 'paste', accelerator: 'Command+V' },
        { role: 'selectAll', accelerator: 'Command+A' },
      ],
    },
  ])
}

function ownerRoute({ method, url }) {
  if (!['GET', 'POST'].includes(method)) return false
  const post = method === 'POST'
  const route = url.slice(origin.length)
  if (route === '/v1/personal/projects') return true
  if (/^\/v1\/me(?:\/activity\/(?:all|active|recent|waiting)\/\d+)?$/.test(route)) return !post
  const parts = /^\/v1\/projects\/([^/]+)\/(.+)$/.exec(route)
  if (!parts || !projectId(parts[1])) return false
  const tail = parts[2]
  if (post) return ['lookup', 'commands'].includes(tail)
  return (
    tail === 'space' ||
    tail === 'resources/records/requirements' ||
    /^sessions\/[a-f0-9-]{36}\?limit=40(?:&before=\d+)?$/i.test(tail) ||
    /^resources\/(?:archive|images|inbox|insights|library|queue)\/[a-zA-Z0-9_-]+(?:\.\d+)?$/.test(
      tail,
    )
  )
}

function chatFrame(page, sender, frame) {
  return (
    !page.isDestroyed() && sender === page && frame === page.mainFrame && documentURL(frame?.url)
  )
}

// The marker authorizes nothing at the loopback server. Only this exact chat
// frame, its same-origin Fetch calls and a short list of owner routes qualify.
export function ownerHeaders(page, request, owner) {
  const { webContentsId, frame, initiatorOrigin, method, requestHeaders, url } = request
  if (!owner || typeof url !== 'string' || !url.startsWith(origin + '/')) return { cancel: true }
  const keys = Object.keys(requestHeaders)
  const auth = keys.filter((k) => k.toLowerCase() === 'authorization')
  if (!url.startsWith(origin + '/v1/')) return { cancel: !!auth.length || method !== 'GET' }
  const sources = keys.filter((k) => k.toLowerCase() === 'origin')
  if (
    webContentsId !== page.id ||
    !chatFrame(page, request.webContents, frame) ||
    request.resourceType !== 'xhr' ||
    initiatorOrigin !== origin ||
    !ownerRoute(request) ||
    auth.length !== 1 ||
    requestHeaders[auth[0]] !== 'Bearer vo-personal-window' ||
    sources.length > 1 ||
    (method === 'POST' && !sources.length) ||
    (sources.length && requestHeaders[sources[0]] !== origin)
  )
    return { cancel: true }
  return { requestHeaders: { ...requestHeaders, [auth[0]]: 'Bearer ' + owner } }
}

export function bindSettings(page, panel, quit) {
  const current = (event) => chatFrame(page, event.sender, event.senderFrame)
  page.ipc.on('vo:personal:open', (event, project, ...extra) => {
    if (current(event) && projectId(project) && !extra.length)
      void Promise.resolve()
        .then(() => panel.open(project))
        .catch(quit)
  })
  page.ipc.on('vo:personal:quit', (event, ...extra) => {
    if (current(event) && !extra.length) quit()
  })
}
