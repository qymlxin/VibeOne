const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('localPanel', {
  call: (...args) => ipcRenderer.invoke('vo:tools', ...args),
  listen: (fn) => {
    const handler = (_event, ...args) => fn(...args)
    ipcRenderer.on('vo:update', handler)
    return () => ipcRenderer.removeListener('vo:update', handler)
  },
})
