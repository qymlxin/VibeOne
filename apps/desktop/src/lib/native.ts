import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DaemonConnection } from "./types";

interface ElectronBridge {
  platform: string;
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  on: (channel: string, listener: (payload: unknown) => void) => () => void;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    __VIBEONE_ELECTRON__?: ElectronBridge;
  }
}

export function isElectronRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__VIBEONE_ELECTRON__);
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export function isDesktopRuntime(): boolean {
  return isElectronRuntime() || isTauriRuntime();
}

export function isMacElectron(): boolean {
  return isElectronRuntime() && window.__VIBEONE_ELECTRON__?.platform === "darwin";
}

export function isRemoteBrowserMode(): boolean {
  if (isDesktopRuntime()) return false;
  const params = new URLSearchParams(window.location.search);
  return params.get("remote") === "1";
}

/**
 * 获取当前共享 Daemon 连接凭证：
 * - Electron / Tauri 桌面端：拉起或附着 `~/.vibeone/daemon.json`
 * - 局域网手机端 (?remote=1)：复用当前 origin 与配对凭据
 * - 浏览器预览模式：支持 URL 参数或 localStorage 直连
 */
export async function getDaemonConnection(): Promise<DaemonConnection> {
  if (isElectronRuntime()) {
    return window.__VIBEONE_ELECTRON__!.invoke("daemon_connection") as Promise<DaemonConnection>;
  }
  if (isTauriRuntime()) {
    return invoke<DaemonConnection>("daemon_connection");
  }
  const params = new URLSearchParams(window.location.search);
  const remoteToken = localStorage.getItem("vibeone.remoteToken");

  if (isRemoteBrowserMode()) {
    const origin = window.location.origin;
    if (!remoteToken) {
      throw new Error("REMOTE_PAIRING_REQUIRED");
    }
    return {
      url: origin,
      wsUrl: origin.replace(/^http/, "ws") + "/v2/events",
      token: remoteToken,
      pid: 0,
      version: "remote-web",
      dataDir: "remote",
    };
  }

  const url =
    params.get("daemonUrl") ||
    localStorage.getItem("vibeone.daemonUrl") ||
    import.meta.env.VITE_DAEMON_URL;
  const token =
    params.get("token") ||
    localStorage.getItem("vibeone.daemonToken") ||
    import.meta.env.VITE_DAEMON_TOKEN;

  if (!url || !token) {
    throw new Error(
      "未检测到桌面运行时，也未提供 Daemon 连接参数（可通过 ?daemonUrl=...&token=... 连接本地 vibeone-daemon）。"
    );
  }
  localStorage.setItem("vibeone.daemonUrl", url);
  localStorage.setItem("vibeone.daemonToken", token);

  const wsUrl = url.replace(/^http/, "ws") + "/v2/events";
  return {
    url,
    wsUrl,
    token,
    pid: 0,
    version: "web-preview",
    dataDir: "~/.vibeone",
  };
}

export async function restartDaemon(): Promise<DaemonConnection> {
  if (isElectronRuntime()) {
    return window.__VIBEONE_ELECTRON__!.invoke("restart_daemon") as Promise<DaemonConnection>;
  }
  if (isTauriRuntime()) {
    return invoke<DaemonConnection>("restart_daemon");
  }
  return getDaemonConnection();
}

export async function chooseWorkspaceFolder(): Promise<string | null> {
  if (isElectronRuntime()) {
    return window.__VIBEONE_ELECTRON__!.invoke("choose_workspace") as Promise<string | null>;
  }
  if (isTauriRuntime()) {
    return invoke<string | null>("choose_workspace");
  }
  return window.prompt("请输入本地目录绝对路径：", "/Users");
}

export async function queryProjectDetails(path: string): Promise<{
  path: string;
  name: string;
  isRepo: boolean;
  branch: string;
  dirty: boolean;
  homeDirectory: string;
} | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke("project_details", { path });
  } catch {
    return null;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isElectronRuntime()) {
    await window.__VIBEONE_ELECTRON__!.invoke("open_external", url);
  } else if (isTauriRuntime()) {
    await invoke("open_external", { url });
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function revealInFolder(filePath: string): Promise<void> {
  if (isElectronRuntime()) {
    await window.__VIBEONE_ELECTRON__!.invoke("reveal_in_folder", filePath);
  } else if (isTauriRuntime()) {
    await invoke("open_external", { url: `file://${filePath}` });
  }
}

export async function checkNotificationPermission(): Promise<{
  status: string;
  source: string;
}> {
  if (isElectronRuntime()) {
    return window.__VIBEONE_ELECTRON__!.invoke("notification_permission") as Promise<{
      status: string;
      source: string;
    }>;
  }
  if (isTauriRuntime()) {
    return invoke("notification_permission");
  }
  if (typeof Notification === "undefined") {
    return { status: "unsupported", source: "browser" };
  }
  return { status: Notification.permission, source: "browser" };
}

export async function sendDesktopNotification(
  title: string,
  body: string
): Promise<void> {
  if (isElectronRuntime()) {
    await window.__VIBEONE_ELECTRON__!.invoke("desktop_notify", title, body).catch(() => {});
  } else if (isTauriRuntime()) {
    await invoke("desktop_notify", { title, body }).catch(() => {});
  } else if (
    typeof Notification !== "undefined" &&
    Notification.permission === "granted"
  ) {
    new Notification(title, { body });
  }
}

export async function terminalOpen(
  cwd: string,
  cols = 80,
  rows = 24,
  id?: string
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri 本地 PTY 命令不可用");
  }
  return invoke<string>("terminal_open", { id: id ?? null, cwd, cols, rows });
}

export async function terminalWrite(id: string, data: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("terminal_write", { id, data });
}

export async function terminalResize(
  id: string,
  cols: number,
  rows: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("terminal_resize", { id, cols, rows }).catch(() => {});
}

export async function terminalClose(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("terminal_close", { id }).catch(() => {});
}

export async function listenTerminalEvents(
  onData: (id: string, data: string, bytes?: number[]) => void,
  onExit: (id: string, code?: number) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const u1 = await listen<{ id: string; data: string; bytes?: number[] }>(
    "terminal://data",
    (e) => onData(e.payload.id, e.payload.data, e.payload.bytes)
  );
  const u2 = await listen<{ id: string; code?: number }>("terminal://exit", (e) =>
    onExit(e.payload.id, e.payload.code)
  );
  return () => {
    u1();
    u2();
  };
}

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function browserOpen(
  id: string,
  address: string,
  bounds: BrowserBounds
): Promise<void> {
  if (isElectronRuntime()) {
    await window.__VIBEONE_ELECTRON__!.invoke("browser_open", { id, address, bounds });
    return;
  }
  if (isTauriRuntime()) {
    await invoke("browser_open", { id, address, bounds });
  }
}

export async function browserLayout(
  id: string,
  bounds: BrowserBounds,
  visible: boolean
): Promise<void> {
  if (isElectronRuntime()) {
    await window.__VIBEONE_ELECTRON__!.invoke("browser_layout", { id, bounds, visible }).catch(() => {});
    return;
  }
  if (isTauriRuntime()) {
    await invoke("browser_layout", { id, bounds, visible }).catch(() => {});
  }
}

export async function browserAction(
  id: string,
  action: "navigate" | "reload" | "back" | "forward" | "close",
  address?: string
): Promise<void> {
  if (isElectronRuntime()) {
    await window.__VIBEONE_ELECTRON__!.invoke("browser_action", {
      id,
      action,
      address: address ?? null,
    });
    return;
  }
  if (isTauriRuntime()) {
    await invoke("browser_action", { id, action, address: address ?? null });
  }
}

export async function listenBrowserState(
  onState: (id: string, state: string, url: string) => void
): Promise<UnlistenFn> {
  if (isElectronRuntime()) {
    return window.__VIBEONE_ELECTRON__!.on("browser://state", (raw) => {
      const p = raw as { id: string; state: string; url: string };
      if (p?.id) onState(p.id, p.state, p.url);
    });
  }
  if (isTauriRuntime()) {
    return listen<{ id: string; state: string; url: string }>(
      "browser://state",
      (e) => onState(e.payload.id, e.payload.state, e.payload.url)
    );
  }
  return () => {};
}
