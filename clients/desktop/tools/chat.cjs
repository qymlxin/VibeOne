// One-way hints. The network renderer has no local request or response channel.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('vibeonePanel', {
  context: ({ user, project, session, revision, dark, running, waiting }) =>
    ipcRenderer.send('vo:hint', {
      user,
      project,
      session,
      revision,
      dark,
      ...(typeof running === 'boolean' ? { running } : {}),
      ...(typeof waiting === 'boolean' ? { waiting } : {}),
    }),
  clear: () => ipcRenderer.send('vo:hint', null),
  toggle: () => ipcRenderer.send('vo:toggle'),
})
