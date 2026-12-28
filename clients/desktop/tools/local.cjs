const { contextBridge, ipcRenderer } = require('electron')
// The main process consumes one trusted gesture for each PTY. The gesture
// channel itself is private to this isolated preload.
window.addEventListener(
  'click',
  (event) => {
    if (
      event.isTrusted &&
      event.target instanceof Element &&
      event.target.closest(
        'button[data-local-terminal],.interactive-terminal .terminal-status button',
      )
    ) {
      ipcRenderer.send('vo:terminal-intent')
    }
  },
  true,
)
contextBridge.exposeInMainWorld('localPanel', {
  call: (...args) => ipcRenderer.invoke('vo:tools', ...args),
  listen: (fn) => {
    const handler = (_event, ...args) => fn(...args)
    ipcRenderer.on('vo:update', handler)
    return () => ipcRenderer.removeListener('vo:update', handler)
  },
})
