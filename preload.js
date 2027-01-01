const { contextBridge, ipcRenderer } = require('electron');
const api = {};
for (const n of ['status', 'create', 'unlock', 'recover', 'change', 'lock', 'list', 'put', 'del', 'photo', 'sweep', 'settings', 'draft', 'text', 'folder', 'backup', 'restore', 'merge', 'ics', 'startup'])
  api[n] = (...a) => ipcRenderer.invoke(n, ...a);
api.onLock = f => ipcRenderer.on('please-lock', () => f());
api.photoUrl = id => '/photo/' + id;
contextBridge.exposeInMainWorld('mnimi', api);
