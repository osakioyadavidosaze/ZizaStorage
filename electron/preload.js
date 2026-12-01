const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zizaWindow", {
  minimize: () => ipcRenderer.send("app-window:minimize"),
  toggleMaximize: () => ipcRenderer.send("app-window:toggle-maximize"),
  close: () => ipcRenderer.send("app-window:close"),
});
