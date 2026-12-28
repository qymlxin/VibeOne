// Registered only on the quick app's temporary chat session. This bridge can
// show the offline settings window or end the connection. It has no reply.
const { contextBridge, ipcRenderer } = require('electron')

if (
  process.sandboxed &&
  process.isMainFrame &&
  (location.href === 'http://127.0.0.1:4331/' ||
    location.href.startsWith('http://127.0.0.1:4331/#'))
) {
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
