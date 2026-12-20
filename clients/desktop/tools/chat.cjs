// One-way hints. The network renderer has no local request or response channel.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('vibeonePanel', {
  context: ({ user, project, session, revision, dark }) =>
    ipcRenderer.send('vo:hint', { user, project, session, revision, dark }),
  clear: () => ipcRenderer.send('vo:hint', null),
  toggle: () => ipcRenderer.send('vo:toggle'),
})
