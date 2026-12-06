const {
  contextBridge,
  ipcRenderer
} = require('electron');

contextBridge.exposeInMainWorld('rehearsal', {
  choose: () => ipcRenderer.invoke('choose'),

  health: () => ipcRenderer.invoke('health'),

  plan: input =>
    ipcRenderer.invoke('plan', input),

  apply: input =>
    ipcRenderer.invoke('apply', input),

  history: () =>
    ipcRenderer.invoke('history'),

  undo: id =>
    ipcRenderer.invoke('undo', id),

  openOutput: id =>
    ipcRenderer.invoke('open-output', id),

  onProgress: callback => {
    const listener = (_event, value) => {
      callback(value);
    };

    ipcRenderer.on('progress', listener);

    return () => {
      ipcRenderer.removeListener('progress', listener);
    };
  }
});