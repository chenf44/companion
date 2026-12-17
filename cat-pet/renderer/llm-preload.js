'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('llm', { get: () => ipcRenderer.invoke('llm:get'), test: v => ipcRenderer.invoke('llm:test', v), save: v => ipcRenderer.invoke('llm:save', v) });
