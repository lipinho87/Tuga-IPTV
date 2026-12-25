const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tuga', {
  readSettings: () => ipcRenderer.invoke('settings:read'),
  writeSettings: value => ipcRenderer.invoke('settings:write', value),
  request: (url, options) => ipcRenderer.invoke('network:request', url, options || {}),
  proxyUrl: (url, headers, tracks) => ipcRenderer.invoke('stream:proxy-url', url, headers, tracks),
  readTracks: from => ipcRenderer.invoke('stream:tracks', from),
  readAudio: (track, from) => ipcRenderer.invoke('stream:audio', track, from),
  onDownload: listener => ipcRenderer.on('network:download', (_event, progress) => listener(progress)),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateProgress: listener => {
    ipcRenderer.removeAllListeners('update:progress');
    ipcRenderer.on('update:progress', (_event, progress) => listener(progress));
  },
  openExternal: url => ipcRenderer.invoke('external:open', url),
  checkLicense: options => ipcRenderer.invoke('license:check', options),
  activateLicense: options => ipcRenderer.invoke('license:activate', options),
  version: () => ipcRenderer.invoke('app:version'),
  readCatalog: (source, kind) => ipcRenderer.invoke('catalog:read', source, kind),
  writeCatalog: (source, kind, text) => ipcRenderer.invoke('catalog:write', source, kind, text),
  streamPort: () => ipcRenderer.invoke('stream:port'),
});
