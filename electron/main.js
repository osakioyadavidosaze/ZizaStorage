const { app, BrowserWindow, dialog, ipcMain, net, protocol, session } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

protocol.registerSchemesAsPrivileged([
  { scheme: "ziza", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function registerAppProtocol() {
  const webRoot = path.resolve(__dirname, "..", "out");

  protocol.handle("ziza", async (request) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return new Response("Invalid path", { status: 400 });
    }

    let targetPath = path.resolve(webRoot, `.${pathname.replace(/\//g, path.sep)}`);
    const relativePath = path.relative(webRoot, targetPath);
    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      return new Response("Not found", { status: 404 });
    }

    try {
      const details = await fs.stat(targetPath);
      if (details.isDirectory()) targetPath = path.join(targetPath, "index.html");
      const finalPath = path.relative(webRoot, targetPath);
      if (finalPath.startsWith("..") || path.isAbsolute(finalPath)) {
        return new Response("Not found", { status: 404 });
      }
      if (!(await fs.stat(targetPath)).isFile()) return new Response("Not found", { status: 404 });
      return await net.fetch(pathToFileURL(targetPath).toString());
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return new Response("Not found", { status: 404 });
      }
      console.error("Could not serve the packaged vault asset:", error);
      return new Response("Could not load the app asset.", { status: 500 });
    }
  });
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 760,
    minHeight: 620,
    title: "Ziza Vault",
    backgroundColor: "#111019",
    frame: false,
    titleBarStyle: "hidden",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (app.isPackaged) {
    void window.loadURL("ziza://app/");
  } else {
    void window.loadURL("http://localhost:3000");
  }

  return window;
}

app.whenReady().then(() => {
  registerAppProtocol();
  const mainWindow = createWindow();

  session.defaultSession.on("will-download", (_event, item) => {
    item.pause();
    void dialog.showSaveDialog(mainWindow, {
      defaultPath: item.getFilename(),
      buttonLabel: "Save file",
    }).then(({ canceled, filePath }) => {
      if (canceled || !filePath) {
        item.cancel();
        return;
      }

      item.setSavePath(filePath);
      item.resume();
    }).catch((error) => {
      console.error("Could not open the native save dialog:", error);
      item.cancel();
    });
  });

  ipcMain.on("app-window:minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.on("app-window:toggle-maximize", (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  ipcMain.on("app-window:close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
