// The layer over the real browser (overlay.html) has one thing to say: the person pressed Take control.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('golaamOverlay', {
  takeControl: () => ipcRenderer.send('golaam:take-control'),
});
