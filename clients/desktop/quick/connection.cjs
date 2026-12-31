const { contextBridge, ipcRenderer } = require('electron')
if (
  process.isMainFrame &&
  process.sandboxed &&
  location.href === 'vo-local://connection/index.html'
) {
  contextBridge.exposeInMainWorld('vibeoneConnection', {
    current: () => ipcRenderer.invoke('vo:connection:current'),
    select: (request) => ipcRenderer.invoke('vo:connection:select', request),
    cancel: () => ipcRenderer.send('vo:connection:cancel'),
  })
}
