import type { Json } from './protocol.js';

/** 宿主授权给插件的能力标识 */
export type HostCapability =
  | 'workspace.read'
  | 'artifact.write'
  | 'desktop.terminal'
  | 'desktop.browser'
  | 'agent.spawn'
  | 'notifications.send'
  | 'model.call'
  | 'tool.call'
  | 'event.emit';

/** 贡献点类型 */
export type PluginContributionKind =
  | 'app.panel'
  | 'app.command'
  | 'settings.section'
  | 'agent.provider'
  | 'notification.channel'
  | 'tool.provider'
  | 'model.provider'
  | 'agent.loop';

/** 面板/UI 贡献点的建议挂载位置 */
export type PluginContributionSurface =
  | 'workspace.tool'
  | 'plugin.settings'
  | 'command.palette'
  | (string & {});

/** 声明式配置字段 Schema（用于在插件中心自动生成配置表单） */
export interface PluginConfigFieldSchema {
  type: 'string' | 'number' | 'integer' | 'boolean';
  title?: string;
  description?: string;
  default?: Json;
  enum?: readonly Json[];
  placeholder?: string;
  minimum?: number;
  maximum?: number;
}

/** 声明式配置对象 Schema */
export interface PluginConfigSchema {
  type?: 'object';
  title?: string;
  description?: string;
  required?: readonly string[];
  properties: Readonly<Record<string, PluginConfigFieldSchema>>;
}

/** 声明式 Agent Provider 启动描述 */
export interface AgentProviderDescriptor {
  name?: string;
  command: string;
  args?: readonly string[];
  env?: Readonly<Record<string, string>>;
  transport?: string;
}

/** 插件贡献点绑定方式 */
export type PluginContributionBinding =
  | { type: 'app' }
  | { type: 'worker'; handler: string }
  | { type: 'declarative'; descriptor: AgentProviderDescriptor };

/** 单个贡献点声明 */
export interface PluginContribution {
  id: string;
  kind: PluginContributionKind;
  kindVersion: 1;
  surface?: PluginContributionSurface;
  title?: string;
  description?: string;
  icon?: string;
  inputSchema?: Json;
  binding: PluginContributionBinding;
}

/** 插件入口配置 */
export interface PluginEntrypoints {
  worker?: {
    path: string;
    runtime: 'node';
    protocolVersion: 1;
  };
  app?: {
    path: string;
    runtime?: 'react' | 'esm';
  };
}

/** VibeOne 插件清单（plugin.json）标准内部契约 */
export interface PluginManifest {
  $schema?: string;
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  engines: {
    pluginApi: '>=0.1 <0.2';
  };
  hostRequirements?: readonly HostCapability[];
  entrypoints?: PluginEntrypoints;
  contributions: readonly PluginContribution[];
  configSchema?: PluginConfigSchema;
}

/** 面向开发者与 AI Agent 的极简插件清单（plugin.json）写法 */
export interface MinimalPluginManifest {
  $schema?: string;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  /** 前端 UI 入口路径（如 "dist/app.mjs"） */
  app?: string;
  /** 后端 Worker 入口路径（如 "dist/worker.mjs"） */
  worker?: string;
  /** 所需宿主权限 */
  permissions?: readonly HostCapability[];
  /** 右侧工具栏 / 界面面板声明 */
  panels?: readonly (string | {
    id: string;
    title?: string;
    description?: string;
    icon?: string;
    surface?: PluginContributionSurface;
  })[];
  /** 设置区块声明 */
  settings?: readonly (string | { id: string; title?: string; description?: string })[];
  /** 快捷命令声明 */
  commands?: readonly (string | { id: string; title?: string; handler?: string })[];
  /** 通知渠道声明 */
  notifications?: readonly (string | { id: string; handler?: string })[];
  /** 声明式外部 Agent Provider */
  agents?: readonly {
    id: string;
    name?: string;
    command: string;
    args?: readonly string[];
    env?: Readonly<Record<string, string>>;
  }[];
  /** 可被 Agent Loop 调用的工具扩展声明 */
  tools?: readonly (string | {
    id: string;
    title?: string;
    description?: string;
    handler?: string;
    inputSchema?: Json;
  })[];
  /** 模型适配器扩展声明 */
  models?: readonly (string | {
    id: string;
    title?: string;
    description?: string;
    handler?: string;
  })[];
  /** 可插拔 Agent Loop 声明 */
  loops?: readonly (string | {
    id: string;
    title?: string;
    description?: string;
    handler?: string;
  })[];
  /** 声明式配置项（自动渲染插件设置表单） */
  config?: Readonly<Record<string, PluginConfigFieldSchema>>;
}

/**
 * 将极简 plugin.json 写法归一化为内部标准结构，与 Rust 宿主 normalize_manifest 保持一致。
 */
export function normalizeManifest(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const manifest = structuredClone(raw) as Record<string, unknown>;
  if (manifest.manifestVersion == null) {
    manifest.manifestVersion = 1;
  }
  const engines =
    manifest.engines && typeof manifest.engines === 'object' && !Array.isArray(manifest.engines)
      ? (manifest.engines as Record<string, unknown>)
      : {};
  if (engines.pluginApi == null) {
    engines.pluginApi = '>=0.1 <0.2';
  }
  manifest.engines = engines;

  if (manifest.hostRequirements == null && manifest.permissions != null) {
    manifest.hostRequirements = manifest.permissions;
  }
  if (
    manifest.configSchema == null &&
    manifest.config &&
    typeof manifest.config === 'object' &&
    !Array.isArray(manifest.config)
  ) {
    manifest.configSchema = {
      type: 'object',
      properties: manifest.config,
    };
  }

  const entrypoints =
    manifest.entrypoints &&
    typeof manifest.entrypoints === 'object' &&
    !Array.isArray(manifest.entrypoints)
      ? (manifest.entrypoints as Record<string, unknown>)
      : {};
  if (typeof manifest.app === 'string' && entrypoints.app == null) {
    entrypoints.app = { path: manifest.app };
  }
  if (typeof manifest.worker === 'string' && entrypoints.worker == null) {
    entrypoints.worker = { path: manifest.worker, runtime: 'node', protocolVersion: 1 };
  }
  if (Object.keys(entrypoints).length > 0) {
    manifest.entrypoints = entrypoints;
  }

  const shorthandKeys = [
    'panels',
    'settings',
    'commands',
    'notifications',
    'agents',
    'tools',
    'models',
    'loops',
  ];
  const hasShorthand = shorthandKeys.some((key) => Array.isArray(manifest[key]));
  if (Array.isArray(manifest.contributions) || hasShorthand) {
    const contributions: Record<string, unknown>[] = Array.isArray(manifest.contributions)
      ? (manifest.contributions as Record<string, unknown>[]).map((item) => {
          const entry = { ...item };
          if (entry.kindVersion == null) {
            entry.kindVersion = 1;
          }
          if (entry.binding == null) {
            const id = String(entry.id ?? '');
            if (entry.kind === 'app.panel' || entry.kind === 'settings.section' || entry.kind === 'app.command') {
              entry.binding = { type: 'app' };
            } else if (entry.kind === 'tool.provider') {
              entry.binding = { type: 'worker', handler: id };
            } else if (entry.kind === 'model.provider') {
              entry.binding = { type: 'worker', handler: 'model.chat' };
            } else if (entry.kind === 'agent.loop') {
              entry.binding = { type: 'worker', handler: 'loop.run' };
            } else if (entry.kind === 'notification.channel') {
              entry.binding = { type: 'worker', handler: 'notifications.receive' };
            }
          }
          return entry;
        })
      : [];

    const pushWorker = (key: string, kind: string, defaultHandler?: string) => {
      const list = manifest[key];
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (typeof item === 'string') {
          contributions.push({
            id: item,
            kind,
            kindVersion: 1,
            binding: { type: 'worker', handler: defaultHandler ?? item },
          });
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const id = String(obj.id ?? '');
          contributions.push({
            ...obj,
            kind,
            kindVersion: 1,
            binding: obj.binding ?? {
              type: 'worker',
              handler: String(obj.handler ?? defaultHandler ?? id),
            },
          });
        }
      }
    };

    if (Array.isArray(manifest.panels)) {
      for (const item of manifest.panels) {
        const obj =
          typeof item === 'string'
            ? { id: item, title: item }
            : (item as Record<string, unknown>);
        contributions.push({
          ...obj,
          kind: 'app.panel',
          kindVersion: 1,
          surface: obj.surface ?? 'workspace.tool',
          binding: obj.binding ?? { type: 'app' },
        });
      }
    }

    if (Array.isArray(manifest.settings)) {
      for (const item of manifest.settings) {
        const obj =
          typeof item === 'string' ? { id: item } : (item as Record<string, unknown>);
        contributions.push({
          ...obj,
          kind: 'settings.section',
          kindVersion: 1,
          binding: obj.binding ?? { type: 'app' },
        });
      }
    }

    if (Array.isArray(manifest.commands)) {
      for (const item of manifest.commands) {
        const obj =
          typeof item === 'string' ? { id: item } : (item as Record<string, unknown>);
        contributions.push({
          ...obj,
          kind: 'app.command',
          kindVersion: 1,
          binding:
            obj.binding ??
            (typeof obj.handler === 'string'
              ? { type: 'worker', handler: obj.handler }
              : { type: 'app' }),
        });
      }
    }

    pushWorker('notifications', 'notification.channel', 'notifications.receive');
    pushWorker('tools', 'tool.provider');
    pushWorker('models', 'model.provider', 'model.chat');
    pushWorker('loops', 'agent.loop', 'loop.run');

    if (Array.isArray(manifest.agents)) {
      for (const item of manifest.agents) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        contributions.push({
          id: String(obj.id ?? 'agent'),
          kind: 'agent.provider',
          kindVersion: 1,
          binding: {
            type: 'declarative',
            descriptor: obj.descriptor ?? {
              ...(obj.name !== undefined ? { name: obj.name } : {}),
              ...(obj.command !== undefined ? { command: obj.command } : {}),
              ...(obj.args !== undefined ? { args: obj.args } : {}),
              ...(obj.env !== undefined ? { env: obj.env } : {}),
            },
          },
        });
      }
    }

    manifest.contributions = contributions;
  }

  for (const key of [
    'app',
    'worker',
    'permissions',
    'config',
    ...shorthandKeys,
  ]) {
    delete manifest[key];
  }

  return manifest;
}
