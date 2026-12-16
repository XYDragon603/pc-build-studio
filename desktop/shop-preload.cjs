const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('shop', {
  send: (type, value) => ipcRenderer.invoke('shop', type, value),
  progress: fn => ipcRenderer.on('progress', (_, state) => fn(state)),
  listen: fn => ipcRenderer.on('state', (_, state) => fn(state)),
});
