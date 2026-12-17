'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('names', { get: () => ipcRenderer.invoke('names:get'), set: v => ipcRenderer.send('names:set', v) });
