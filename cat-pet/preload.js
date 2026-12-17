'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  init: () => ipcRenderer.invoke('pet:init'),
  clip: name => ipcRenderer.invoke('pet:clip', name),
  sticker: name => ipcRenderer.invoke('pet:sticker', name),
  on: (channel, fn) => { if (['play', 'bubble', 'resize', 'fx', 'config'].includes(channel)) ipcRenderer.on(`pet:${channel}`, (_e, data) => fn(data)); },
  ready: () => ipcRenderer.send('pet:ready'),
  ended: token => ipcRenderer.send('pet:ended', token),
  click: p => ipcRenderer.send('pet:click', p),
  stroke: p => ipcRenderer.send('pet:stroke', p),
  drag: phase => ipcRenderer.send('pet:drag', phase),
  menu: () => ipcRenderer.send('pet:menu'),
  ignore: on => ipcRenderer.send('pet:ignore', on),
  battery: level => ipcRenderer.send('pet:battery', level),
});
