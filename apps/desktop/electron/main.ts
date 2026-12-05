import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  Notification,
  shell,
  WebContentsView,
} from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

interface DaemonConnection {
  url: string;
  wsUrl: string;
  token: string;
  pid: number;
  version: string;
  dataDir: string;
}

interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BrowserOpenArgs {
  id: string;
  address: string;
  bounds?: BrowserBounds;
}

interface BrowserLayoutArgs {
  id: string;
  bounds?: BrowserBounds;
  visible: boolean;
}

interface BrowserActionArgs {
  id: string;
  action: "navigate" | "reload" | "back" | "forward" | "close";
  address?: string | null;
}

const REPO_ROOT = path.resolve(__dirname, "../../..");
const DATA_DIR = process.env.VIBEONE_DATA_DIR || path.join(os.homedir(), ".vibeone");
const DISCOVERY_FILE = path.join(DATA_DIR, "daemon.json");

let mainWindow: BrowserWindow | null = null;
let spawnedDaemon: ChildProcess | null = null;
let cachedConnection: DaemonConnection | null = null;
let connectingPromise: Promise<DaemonConnection> | null = null;

const browserViews = new Map<string, WebContentsView>();

function probeHealth(url: string): Promise<boolean> {
  // 使用 Node 原生 http.get 直连 127.0.0.1，彻底绕过系统代理/HTTP_PROXY 干扰
  return new Promise((resolve) => {
    try {
      const target = new URL("/v2/health", url);
      const req = http.get(
        {
          hostname: target.hostname,
          port: target.port,
          path: target.pathname,
          timeout: 1200,
        },
        (res) => {
          res.resume();
          resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300);
        }
      );
      req.on("timeout", () => {
        req.destroy();
        resolve(false);
      });
      req.on("error", () => resolve(false));
    } catch {
      resolve(false);
    }
  });
}

function readDiscovery(): DaemonConnection | null {
  try {
    if (!fs.existsSync(DISCOVERY_FILE)) return null;
    return JSON.parse(fs.readFileSync(DISCOVERY_FILE, "utf8")) as DaemonConnection;
  } catch {
    return null;
  }
}

function findDaemonBinary(): string | null {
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

async function ensureDaemonConnected(): Promise<DaemonConnection> {
  // 单飞并发锁：防止 React 19 StrictMode 首次双挂载并发 spawn 两个 vibeone-daemon 抢写 daemon.json
  if (connectingPromise) {
    return connectingPromise;
  }

  connectingPromise = ensureDaemonConnectedInner().finally(() => {
    connectingPromise = null;
  });
  return connectingPromise;
}

async function ensureDaemonConnectedInner(): Promise<DaemonConnection> {
  if (cachedConnection && (await probeHealth(cachedConnection.url))) {
    return cachedConnection;
  }

  // 优先附着已运行的共享 Rust vibeone-daemon（实现与 CLI 实时互通）
  const existing = readDiscovery();
  if (existing?.url && (await probeHealth(existing.url))) {
    cachedConnection = existing;
    return existing;
  }

  // 清理失效的旧 discovery 文件，避免轮询误读死端口
  try {
    if (fs.existsSync(DISCOVERY_FILE)) {
      fs.unlinkSync(DISCOVERY_FILE);
    }
  } catch {
    // 忽略清理失败
  }

  const bin = findDaemonBinary();
  if (!bin) {
    throw new Error(
      "未找到 Rust vibeone-daemon 可执行文件，请先在仓库根目录运行 `cargo build -p vibeone-daemon`"
    );
  }

  // 补齐 macOS/Linux 常见开发工具 PATH（nvm / homebrew / cargo / local），避免桌面 GUI 启动时 ACP 子进程找不到 node/rg/python 报 exit 127
  const extraPaths: string[] = [];
  const home = os.homedir();
  const nvmVersions = path.join(home, ".nvm", "versions", "node");
  if (fs.existsSync(nvmVersions)) {
    try {
      const vers = fs.readdirSync(nvmVersions).sort().reverse();
      for (const v of vers) {
        extraPaths.push(path.join(nvmVersions, v, "bin"));
      }
    } catch {
      // 忽略读取异常
    }
  }
  extraPaths.push(
    path.join(home, ".volta", "bin"),
    path.join(home, ".fnm", "current", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  );
  const existingPath = process.env.PATH || "";
  const mergedPath = Array.from(
    new Set([
      ...existingPath.split(path.delimiter).filter(Boolean),
      ...extraPaths.filter((p) => fs.existsSync(p)),
    ])
  ).join(path.delimiter);

  const stderrChunks: string[] = [];
  let earlyExitCode: number | null = null;
  let earlyExitSignal: NodeJS.Signals | null = null;

  const child = spawn(bin, ["--workspace", REPO_ROOT], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, PATH: mergedPath },
  });
  spawnedDaemon = child;

  child.stderr?.on("data", (buf: Buffer) => {
    const text = buf.toString("utf8").trim();
    if (text) {
      stderrChunks.push(text);
      if (stderrChunks.length > 8) stderrChunks.shift();
    }
  });
  child.once("exit", (code, signal) => {
    earlyExitCode = code;
    earlyExitSignal = signal;
  });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const conn = readDiscovery();
    if (conn?.url && (!child.pid || conn.pid === child.pid)) {
      if (await probeHealth(conn.url)) {
        cachedConnection = conn;
        return conn;
      }
    }
    if (earlyExitCode !== null || earlyExitSignal !== null) {
      const detail = stderrChunks.join(" | ");
      throw new Error(
        `Rust vibeone-daemon 提前退出 (code=${earlyExitCode}, signal=${earlyExitSignal})${detail ? `：${detail}` : ""}`
      );
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  const tail = stderrChunks.join(" | ");
  throw new Error(
    `启动 Rust vibeone-daemon 超时，请检查本地端口或日志状态${tail ? `（${tail}）` : ""}`
  );
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes("://")) return trimmed;
  if (trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function resolveAppIconPath(): string | undefined {
  const candidate = path.join(__dirname, "../assets/icons/icon.png");
  return fs.existsSync(candidate) ? candidate : undefined;
}

function createWindow(): void {
  const isMac = process.platform === "darwin";
  const iconPath = resolveAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: "VibeOne",
    ...(iconPath ? { icon: iconPath } : {}),
    backgroundColor: "#f6f7f9",
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: { x: 14, y: 15 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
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
      } catch {
        // 忽略窗口关闭时的清理异常
      }
    }
    browserViews.clear();
    mainWindow = null;
  });
}

// ==================== 核心原生展示 IPC 通道 ====================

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
  return res.canceled ? null : (res.filePaths[0] ?? null);
});

ipcMain.handle("open_external", async (_ev, urlOrPath: string) => {
  if (typeof urlOrPath !== "string" || !urlOrPath.trim()) return;
  const trimmed = urlOrPath.trim();
  if (trimmed.startsWith("file://")) {
    const localPath = decodeURIComponent(trimmed.replace(/^file:\/\//, ""));
    await shell.openPath(localPath);
  } else if (trimmed.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    await shell.openPath(trimmed);
  } else {
    await shell.openExternal(trimmed);
  }
});

ipcMain.handle("reveal_in_folder", (_ev, filePath: string) => {
  if (typeof filePath !== "string" || !filePath.trim()) return;
  const localPath = filePath.trim().startsWith("file://")
    ? decodeURIComponent(filePath.trim().replace(/^file:\/\//, ""))
    : filePath.trim();
  shell.showItemInFolder(localPath);
});

ipcMain.handle("notification_permission", () => ({
  status: Notification.isSupported() ? "granted" : "unsupported",
  source: "electron-native",
}));

ipcMain.handle("desktop_notify", (_ev, title: string, body: string) => {
  if (Notification.isSupported()) {
    new Notification({
      title: String(title || "VibeOne"),
      body: String(body || ""),
    }).show();
  }
});

// ==================== 原生 WebContentsView 1:1 自适应内嵌浏览器 ====================

ipcMain.handle("browser_open", async (_ev, args: BrowserOpenArgs) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const url = normalizeUrl(args.address);
  if (!url) throw new Error("请输入有效的网页地址");

  const existing = browserViews.get(args.id);
  if (existing) {
    try {
      mainWindow.contentView.removeChildView(existing);
      existing.webContents.close();
    } catch {
      // 忽略清理异常
    }
    browserViews.delete(args.id);
  }

  const view = new WebContentsView({
    webPreferences: {
      partition: "persist:vibeone-browser",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  view.setBounds({
    x: Math.max(0, Math.round(args.bounds?.x ?? 0)),
    y: Math.max(0, Math.round(args.bounds?.y ?? 0)),
    width: Math.max(1, Math.round(args.bounds?.width ?? 400)),
    height: Math.max(1, Math.round(args.bounds?.height ?? 300)),
  });

  mainWindow.contentView.addChildView(view);
  browserViews.set(args.id, view);

  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url: nextUrl }) => {
    void wc.loadURL(nextUrl);
    return { action: "deny" };
  });
  wc.on("did-start-loading", () => {
    sendToRenderer("browser://state", {
      id: args.id,
      state: "loading",
      url: wc.getURL() || url,
    });
  });
  wc.on("did-stop-loading", () => {
    sendToRenderer("browser://state", {
      id: args.id,
      state: "ready",
      url: wc.getURL() || url,
    });
  });
  wc.on("did-navigate", (_e, navUrl) => {
    sendToRenderer("browser://state", { id: args.id, state: "ready", url: navUrl });
  });
  wc.on("did-navigate-in-page", (_e, navUrl) => {
    sendToRenderer("browser://state", { id: args.id, state: "ready", url: navUrl });
  });

  await wc.loadURL(url);
});

ipcMain.handle("browser_layout", (_ev, args: BrowserLayoutArgs) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const view = browserViews.get(args.id);
  if (!view) return;
  if (args.visible && args.bounds && args.bounds.width > 8 && args.bounds.height > 8) {
    const content = mainWindow.getContentBounds();
    const x = Math.max(0, Math.min(content.width - 1, Math.round(args.bounds.x)));
    const y = Math.max(0, Math.min(content.height - 1, Math.round(args.bounds.y)));
    const width = Math.max(1, Math.min(content.width - x, Math.round(args.bounds.width)));
    const height = Math.max(1, Math.min(content.height - y, Math.round(args.bounds.height)));
    view.setVisible(true);
    view.setBounds({ x, y, width, height });
  } else {
    view.setVisible(false);
  }
});

ipcMain.handle("browser_action", async (_ev, args: BrowserActionArgs) => {
  const view = browserViews.get(args.id);
  if (!view) return;
  if (args.action === "close") {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.contentView.removeChildView(view);
      }
      view.webContents.close();
    } catch {
      // 忽略清理异常
    }
    browserViews.delete(args.id);
    return;
  }
  const wc = view.webContents;
  if (args.action === "navigate" && args.address) {
    await wc.loadURL(normalizeUrl(args.address));
  } else if (args.action === "reload") {
    wc.reload();
  } else if (args.action === "back" && wc.navigationHistory.canGoBack()) {
    wc.navigationHistory.goBack();
  } else if (args.action === "forward" && wc.navigationHistory.canGoForward()) {
    wc.navigationHistory.goForward();
  }
});

app.whenReady().then(() => {
  if (process.platform === "darwin" && app.dock) {
    const iconPath = resolveAppIconPath();
    if (iconPath) {
      app.dock.setIcon(nativeImage.createFromPath(iconPath));
    }
  }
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
