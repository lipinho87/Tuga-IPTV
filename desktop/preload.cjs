const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tuga', {
  readSettings: () => ipcRenderer.invoke('settings:read'),
  writeSettings: value => ipcRenderer.invoke('settings:write', value),
  request: (url, options) => ipcRenderer.invoke('network:request', url, options || {}),
  proxyUrl: (url, headers) => ipcRenderer.invoke('stream:proxy-url', url, headers || {}),
  openExternal: url => ipcRenderer.invoke('external:open', url),
  streamPort: () => ipcRenderer.invoke('stream:port'),
});
