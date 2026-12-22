const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('alphaBootAPI', {
  onInitStatus: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_, rawData) => callback(rawData);
    ipcRenderer.on('init-status', listener);
    return () => {
      ipcRenderer.removeListener('init-status', listener);
    };
  }
});
