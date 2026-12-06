const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('axon', {
  status: () => ipcRenderer.invoke('status'),
  start: () => ipcRenderer.invoke('start'),
  stop: () => ipcRenderer.invoke('stop'),
  copy: (text) => ipcRenderer.invoke('copy', text),
  openDir: () => ipcRenderer.invoke('open-dir'),
  newToken: () => ipcRenderer.invoke('new-token'),
  setAutostart: (enable) => ipcRenderer.invoke('autostart', enable),
  getAutostart: () => ipcRenderer.invoke('get-autostart'),
  createShortcut: () => ipcRenderer.invoke('create-shortcut'),
  hide: () => ipcRenderer.invoke('hide'),
  openUrl: (url) => ipcRenderer.invoke('open-url', url),
  onStatus: (cb) => {
    ipcRenderer.on('status-changed', (e, s) => cb(s))
  }
})
