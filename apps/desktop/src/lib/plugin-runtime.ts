import React from "react";
import * as jsx from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import type { PluginInfo } from "./types";
import type { DaemonClient } from "./daemon";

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

/**
 * 动态加载外部插件声明的前端 ESM 面板 (`app.mjs`)，
 * 注入精简版 @vibeone/plugin-sdk 上下文，兼容 v1 示例及第三方 UI 面板扩展。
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
        workbench: {
          snapshot: () => helpers.getSnapshot(),
          subscribe: () => () => {},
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
