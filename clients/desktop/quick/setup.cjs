const { contextBridge, ipcRenderer } = require('electron')
if (process.isMainFrame && process.sandboxed && location.href === 'vo-local://setup/index.html') {
  const action = 'vo:setup:action'
  const run = (method) => () => ipcRenderer.invoke(action, method)
  contextBridge.exposeInMainWorld('localAgents', {
    status: run('status'),
    choose: run('choose'),
    reset: run('reset'),
    inspect: run('inspect'),
    install: run('install'),
    cancel: run('cancel'),
    remove: run('remove'),
    start: (codex, key, requestWrite) =>
      ipcRenderer.invoke(action, 'start', codex, key, requestWrite),
    stop: run('stop'),
    close: () => ipcRenderer.send('vo:setup:close'),
    onStop: (listener) => {
      ipcRenderer.on('vo:setup:stopped', () => listener())
    },
  })
}
