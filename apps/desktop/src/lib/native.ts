import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DaemonConnection } from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

/**
 * 获取当前共享 Daemon 连接凭证：
 * - 在 Tauri 桌面应用中，自动调用 Rust 命令拉起或附着 `~/.vibeone/daemon.json`
 * - 在浏览器/Playwright 预览环境中，支持通过 URL `?daemonUrl=...&token=...` 或 localStorage 直连
 */
export async function getDaemonConnection(): Promise<DaemonConnection> {
  if (isTauriRuntime()) {
    return invoke<DaemonConnection>("daemon_connection");
  }
  const params = new URLSearchParams(window.location.search);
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
      "未检测到 Tauri 运行时，也未提供 Daemon 连接参数（可通过 ?daemonUrl=...&token=... 连接本地 vibeone-daemon）。"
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
  if (isTauriRuntime()) {
    return invoke<DaemonConnection>("restart_daemon");
  }
  return getDaemonConnection();
}

export async function chooseWorkspaceFolder(): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>("choose_workspace");
  }
  return window.prompt("请输入要添加的本地工作区绝对路径：", "/Users");
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("open_external", { url });
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function sendDesktopNotification(
  title: string,
  body: string
): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("desktop_notify", { title, body }).catch(() => {});
  }
}

export async function terminalOpen(
  cwd: string,
  cols = 80,
  rows = 24
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("内置 PTY 终端仅在 Tauri 原生桌面应用中可用，浏览器模式请使用 `vibeone attach`");
  }
  return invoke<string>("terminal_open", { cwd, cols, rows });
}

export async function terminalWrite(id: string, data: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("terminal_write", { id, data });
}

export async function terminalClose(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("terminal_close", { id }).catch(() => {});
}

export async function listenTerminalEvents(
  onData: (id: string, data: string) => void,
  onExit: (id: string) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const u1 = await listen<{ id: string; data: string }>(
    "terminal://data",
    (e) => onData(e.payload.id, e.payload.data)
  );
  const u2 = await listen<{ id: string }>("terminal://exit", (e) =>
    onExit(e.payload.id)
  );
  return () => {
    u1();
    u2();
  };
}
