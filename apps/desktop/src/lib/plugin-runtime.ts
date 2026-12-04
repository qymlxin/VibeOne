import React from "react";
import * as jsx from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import type { PluginInfo } from "./types";
import type { DaemonClient } from "./daemon";
import {
  browserAction,
  browserLayout,
  browserOpen,
  isTauriRuntime,
  listenBrowserState,
  listenTerminalEvents,
  openExternalUrl,
  terminalClose,
  terminalOpen,
  terminalResize,
  terminalWrite,
  type BrowserBounds,
} from "./native";

declare global {
  interface Window {
    __vibeoneExtReact?: unknown;
    __vibeoneExtJsx?: unknown;
    __vibeoneExtDom?: unknown;
    __vibeoneExtDomClient?: unknown;
    __vibeoneExtSdk?: unknown;
  }
}

export interface LoadedPluginPanel {
  pluginId: string;
  panelId: string;
  title: string;
  Component: React.ComponentType<Record<string, unknown>>;
}

let importMapInjected = false;

function ensureSharedImportMap() {
  if (importMapInjected) return;
  importMapInjected = true;

  window.__vibeoneExtReact = React;
  window.__vibeoneExtJsx = jsx;
  window.__vibeoneExtDom = ReactDOM;
  window.__vibeoneExtDomClient = ReactDOMClient;
  window.__vibeoneExtSdk = {
    defineApp: (activate: unknown) =>
      Object.freeze({ apiVersion: "0.1", activate }),
  };

  const toBlobUrl = (globalName: string, keys: string[], hasDefault = false) =>
    URL.createObjectURL(
      new Blob(
        [
          `${hasDefault ? `export default window.${globalName};` : ""}${keys
            .filter((k) => k !== "default" && /^[A-Za-z_$][\w$]*$/.test(k))
            .map((k) => `export const ${k} = window.${globalName}.${k};`)
            .join("\n")}`,
        ],
        { type: "text/javascript" }
      )
    );

  const imports = {
    react: toBlobUrl("__vibeoneExtReact", Object.keys(React), true),
    "react-dom": toBlobUrl("__vibeoneExtDom", Object.keys(ReactDOM), true),
    "react-dom/client": toBlobUrl(
      "__vibeoneExtDomClient",
      Object.keys(ReactDOMClient)
    ),
    "react/jsx-runtime": toBlobUrl("__vibeoneExtJsx", [
      "jsx",
      "jsxs",
      "Fragment",
    ]),
    "@vibeone/plugin-sdk": toBlobUrl("__vibeoneExtSdk", ["defineApp"]),
    "@vibeone/plugin-sdk/app": toBlobUrl("__vibeoneExtSdk", ["defineApp"]),
  };

  const script = document.createElement("script");
  script.type = "importmap";
  script.textContent = JSON.stringify({ imports });
  document.head.appendChild(script);
}

interface StreamChannelHandle {
  events: {
    onmessage: ((event: Record<string, unknown>) => void) | null;
    __attach?: (unlisten: () => void) => void;
  };
  dispose: () => void;
}

function createDesktopBridge() {
  const streamChannel = (): StreamChannelHandle => {
    const unlisteners: Array<() => void> = [];
    const events: StreamChannelHandle["events"] = {
      onmessage: null,
      __attach: (fn: () => void) => unlisteners.push(fn),
    };
    return {
      events,
      dispose: () => {
        for (const fn of unlisteners.splice(0)) {
          try {
            fn();
          } catch {
            // 忽略清理异常
          }
        }
      },
    };
  };

  const invoke = async (
    cmd: string,
    args: Record<string, unknown> = {}
  ): Promise<unknown> => {
    switch (cmd) {
      case "terminal_open": {
        const id = String(args.id ?? crypto.randomUUID());
        const cwd = String(args.cwd ?? "");
        const cols = Number(args.cols ?? 80);
        const rows = Number(args.rows ?? 24);
        const ch = args.events as StreamChannelHandle["events"] | undefined;
        if (ch) {
          const unlisten = await listenTerminalEvents(
            (ptyId, data, bytes) => {
              if (ptyId !== id) return;
              const payload =
                bytes ?? Array.from(new TextEncoder().encode(data));
              ch.onmessage?.({ type: "data", data: payload });
            },
            (ptyId, code) => {
              if (ptyId !== id) return;
              ch.onmessage?.({ type: "exit", code: code ?? 0 });
            }
          );
          ch.__attach?.(unlisten);
        }
        await terminalOpen(cwd, cols, rows, id);
        return "zsh";
      }
      case "terminal_write":
        return terminalWrite(String(args.id ?? ""), String(args.data ?? ""));
      case "terminal_resize":
        return terminalResize(
          String(args.id ?? ""),
          Number(args.cols ?? 80),
          Number(args.rows ?? 24)
        );
      case "terminal_close":
        return terminalClose(String(args.id ?? ""));
      case "browser_open": {
        const id = String(args.id ?? crypto.randomUUID());
        const address = String(args.address ?? "");
        const bounds = (args.bounds ?? {
          x: 0,
          y: 0,
          width: 400,
          height: 300,
        }) as BrowserBounds;
        const ch = args.events as StreamChannelHandle["events"] | undefined;
        if (ch) {
          const unlisten = await listenBrowserState((viewId, state, url) => {
            if (viewId !== id) return;
            ch.onmessage?.({ state, url });
          });
          ch.__attach?.(unlisten);
        }
        return browserOpen(id, address, bounds);
      }
      case "browser_layout":
        return browserLayout(
          String(args.id ?? ""),
          (args.bounds ?? { x: 0, y: 0, width: 1, height: 1 }) as BrowserBounds,
          Boolean(args.visible)
        );
      case "browser_action":
        return browserAction(
          String(args.id ?? ""),
          String(args.action ?? "reload") as
            | "navigate"
            | "reload"
            | "back"
            | "forward"
            | "close",
          typeof args.address === "string" ? args.address : undefined
        );
      case "open_external":
        return openExternalUrl(String(args.url ?? ""));
      default:
        throw new Error(`未支持的桌面原生命令: ${cmd}`);
    }
  };

  return {
    available: isTauriRuntime(),
    invoke,
    streamChannel,
  };
}

/**
 * 动态加载外部插件声明的前端 ESM 面板 (`app.mjs`)，
 * 注入完整兼容 v1 (`VibeOnePlugin`) 与 v2 插件的宿主上下文（含桌面 PTY / 原生浏览器 / 工作区数据桥接）。
 */
export async function loadPluginPanels(
  plugin: PluginInfo,
  client: DaemonClient,
  helpers: {
    getSnapshot: () => unknown;
    insertText: (text: string) => void;
    notify: (msg: string) => void;
  }
): Promise<LoadedPluginPanel[]> {
  if (!plugin.manifest.appEntry || !plugin.manifest.enabled) {
    return [];
  }
  ensureSharedImportMap();
  const source = await client.fetchPluginAppSource(plugin.manifest.id);
  const blobUrl = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" })
  );
  try {
    const mod = (await import(/* @vite-ignore */ blobUrl)) as {
      default?: { activate?: (ctx: unknown) => void | Promise<void> };
    };
    const def = mod.default;
    if (!def?.activate) return [];

    const registeredPanels = new Map<
      string,
      React.ComponentType<Record<string, unknown>>
    >();
    const desktop = createDesktopBridge();

    const ctx = {
      identity: {
        pluginId: plugin.manifest.id,
        generation: 1,
        version: plugin.manifest.version,
      },
      config: plugin.configValues ?? {},
      panels: {
        register: (
          id: string,
          Comp: React.ComponentType<Record<string, unknown>>
        ) => {
          registeredPanels.set(id, Comp);
        },
      },
      commands: { register: () => {} },
      settings: { register: () => {} },
      hooks: { on: () => {} },
      services: {
        desktop,
        workbench: {
          snapshot: () => helpers.getSnapshot(),
          subscribe: () => () => {},
          request: async (method: string, params: Record<string, unknown> = {}) => {
            const snap = helpers.getSnapshot() as {
              workspaces?: Array<{ path: string }>;
            };
            const ws =
              (typeof params.workspace === "string" && params.workspace) ||
              snap?.workspaces?.[0]?.path ||
              "";
            if (method === "workspace.files" || method === "files.list") {
              return client.workspaceFiles(ws);
            }
            if (method === "workspace.file" || method === "files.read") {
              return client.workspaceFileContent(ws, String(params.path ?? ""));
            }
            if (method === "workspace.git" || method === "changes.list") {
              return client.workspaceGit(ws);
            }
            return { ok: true, method, params };
          },
        },
        ui: {
          notify: (msg: string) => helpers.notify(msg),
        },
        composer: {
          insertText: (text: string) => helpers.insertText(text),
        },
        invokeWorker: async (handler: string, input: unknown) => {
          if (handler === "workspace.scan") {
            const snap = helpers.getSnapshot() as {
              workspaces?: Array<{ path: string }>;
            };
            const firstWs = snap?.workspaces?.[0]?.path;
            if (firstWs) {
              return client.workspaceFiles(firstWs);
            }
          }
          return { handler, input, ok: true };
        },
      },
    };

    await def.activate(ctx);

    const out: LoadedPluginPanel[] = [];
    for (const decl of plugin.manifest.panels) {
      const Comp = registeredPanels.get(decl.id);
      if (Comp) {
        out.push({
          pluginId: plugin.manifest.id,
          panelId: decl.id,
          title: decl.title || decl.id,
          Component: Comp,
        });
      }
    }
    return out;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
