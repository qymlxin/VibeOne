// Registered only on the quick app's temporary chat session. This bridge can
// show the offline settings window or end the connection. It has no reply.
const { contextBridge, ipcRenderer } = require('electron')

if (
  process.sandboxed &&
  process.isMainFrame &&
  (location.href === 'http://127.0.0.1:4331/' ||
    location.href.startsWith('http://127.0.0.1:4331/#'))
) {
  // The page can ask the Host for its own view again. Never forward an
  // Electron event, the settings result, a project or any other data.
  ipcRenderer.on('vo:personal:refresh', () =>
    window.dispatchEvent(new Event('vo:personal:refresh')),
  )
  contextBridge.exposeInMainWorld('vibeonePersonal', {
    open(project) {
      if (typeof project === 'string' && /^(VO|P[0-9a-f]{32})$/.test(project))
        ipcRenderer.send('vo:personal:open', project)
    },
    quit() {
      ipcRenderer.send('vo:personal:quit')
    },
  })
}
