const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notesDesktop', {
  openExternalSearch: (engine, text) => ipcRenderer.invoke('open-external-search', engine, text),
  deepseekChat: (payload) => ipcRenderer.invoke('deepseek-chat', payload)
});
