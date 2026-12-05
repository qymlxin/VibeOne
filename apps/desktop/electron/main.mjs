import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  shell,
  WebContentsView,
} from "node:electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const DATA_DIR = process.env.VIBEONE_DATA_DIR || path.join(os.homedir(), ".vibeone");
const DISCOVERY_FILE = path.join(DATA_DIR, "daemon.json");

let mainWindow = null;
let spawnedDaemon = null;
let cachedConnection = null;

/** @type {Map<string, WebContentsView>} */
const browserViews = new Map();

async function probeHealth(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const resp = await fetch(`${url}/v2/health`, { signal: controller.signal });
    clearTimeout(timer);
    return resp.ok;
  } catch {
    return false;
  }
}

function readDiscovery() {
  try {
    if (!fs.existsSync(DISCOVERY_FILE)) return null;
    return JSON.parse(fs.readFileSync(DISCOVERY_FILE, "utf8"));
  } catch {
    return null;
  }
}

function findDaemonBinary() {
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    path.join(REPO_ROOT, "target", "release", `vibeone-daemon${ext}`),
    path.join(REPO_ROOT, "target", "debug", `vibeone-daemon${ext}`),
    path.join(process.resourcesPath || "", `vibeone-daemon${ext}`),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

async function ensureDaemonConnected() {
  if (cachedConnection && (await probeHealth(cachedConnection.url))) {
    return cachedConnection;
  }

  // 1. 优先附着已运行的共享 vibeone-daemon（支持与 CLI 实时互通）
  const existing = readDiscovery();
  if (existing?.url && (await probeHealth(existing.url))) {
    cachedConnection = existing;
    return existing;
  }

  // 2. 启动 Rust vibeone-daemon 子进程
  const bin = findDaemonBinary();
  if (!bin) {
    throw new Error(
      "未找到 Rust vibeone-daemon 可执行文件，请先在仓库根目录运行 `cargo build -p vibeone-daemon`"
    );
  }

  spawnedDaemon = spawn(bin, ["--workspace", REPO_ROOT], {
    cwd: REPO_ROOT,
    stdio: "ignore",
    env: { ...process.env },
  });

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const conn = readDiscovery();
    if (conn?.url && (await probeHealth(conn.url))) {
      cachedConnection = conn;
      return conn;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("启动 Rust vibeone-daemon 超时，请检查日志或端口状态");
}

function normalizeUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (trimmed.includes("://")) return trimmed;
  if (trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow() {
  const isMac = process.platform === "darwin";
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 620,
    title: "VibeOne",
    backgroundColor: "#0b0f17",
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: { x: 14, y: 15 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.VIBEONE_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  mainWindow.on("closed", () => {
    for (const view of browserViews.values()) {
      try {
        view.webContents.close();
      } catch {}
    }
    browserViews.clear();
    mainWindow = null;
  });
}

// ==================== IPC 通道（极简原生展示桥接） ====================

ipcMain.handle("daemon_connection", () => ensureDaemonConnected());

ipcMain.handle("restart_daemon", async () => {
  if (spawnedDaemon) {
    spawnedDaemon.kill("SIGTERM");
    spawnedDaemon = null;
  }
  cachedConnection = null;
  return ensureDaemonConnected();
});

ipcMain.handle("choose_workspace", async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
  });
  return res.canceled ? null : res.filePaths[0] ?? null;
});

ipcMain.handle("open_external", async (_ev, url) => {
  if (typeof url === "string" && url.trim()) {
    await shell.openExternal(url);
  }
});

ipcMain.handle("notification_permission", () => ({
  status: Notification.isSupported() ? "granted" : "unsupported",
  source: "electron-native",
}));

ipcMain.handle("desktop_notify", (_ev, title, body) => {
  if (Notification.isSupported()) {
    new Notification({ title: String(title || "VibeOne"), body: String(body || "") }).show();
  }
});

// ==================== 原生 WebContentsView 自适应浏览器 ====================

ipcMain.handle("browser_open", async (_ev, { id, address, bounds }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const url = normalizeUrl(address);
  if (!url) throw new Error("请输入有效的网页地址");

  const existing = browserViews.get(id);
  if (existing) {
    try {
      mainWindow.contentView.removeChildView(existing);
      existing.webContents.close();
    } catch {}
    browserViews.delete(id);
  }

  const view = new WebContentsView({
    webPreferences: {
      partition: "persist:vibeone-browser",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 1:1 严格对齐主窗口内容坐标系，完整自适应容器宽高
  view.setBounds({
    x: Math.max(0, Math.round(bounds?.x ?? 0)),
    y: Math.max(0, Math.round(bounds?.y ?? 0)),
    width: Math.max(1, Math.round(bounds?.width ?? 400)),
    height: Math.max(1, Math.round(bounds?.height ?? 300)),
  });

  mainWindow.contentView.addChildView(view);
  browserViews.set(id, view);

  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url: nextUrl }) => {
    void wc.loadURL(nextUrl);
    return { action: "deny" };
  });
  wc.on("did-start-loading", () => {
    sendToRenderer("browser://state", { id, state: "loading", url: wc.getURL() || url });
  });
  wc.on("did-stop-loading", () => {
    sendToRenderer("browser://state", { id, state: "ready", url: wc.getURL() || url });
  });
  wc.on("did-navigate", (_e, navUrl) => {
    sendToRenderer("browser://state", { id, state: "ready", url: navUrl });
  });
  wc.on("did-navigate-in-page", (_e, navUrl) => {
    sendToRenderer("browser://state", { id, state: "ready", url: navUrl });
  });

  await wc.loadURL(url);
});

ipcMain.handle("browser_layout", (_ev, { id, bounds, visible }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const view = browserViews.get(id);
  if (!view) return;
  if (visible && bounds && bounds.width > 8 && bounds.height > 8) {
    view.setVisible(true);
    view.setBounds({
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(1, Math.round(bounds.width)),
      height: Math.max(1, Math.round(bounds.height)),
    });
  } else {
    view.setVisible(false);
  }
});

ipcMain.handle("browser_action", async (_ev, { id, action, address }) => {
  const view = browserViews.get(id);
  if (!view) return;
  if (action === "close") {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.contentView.removeChildView(view);
      }
      view.webContents.close();
    } catch {}
    browserViews.delete(id);
    return;
  }
  const wc = view.webContents;
  if (action === "navigate" && address) {
    await wc.loadURL(normalizeUrl(address));
  } else if (action === "reload") {
    wc.reload();
  } else if (action === "back" && wc.navigationHistory.canGoBack()) {
    wc.navigationHistory.goBack();
  } else if (action === "forward" && wc.navigationHistory.canGoForward()) {
    wc.navigationHistory.goForward();
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  if (spawnedDaemon) {
    spawnedDaemon.kill("SIGTERM");
    spawnedDaemon = null;
  }
});
