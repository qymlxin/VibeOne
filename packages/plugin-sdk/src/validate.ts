import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { normalizeManifest } from './manifest.js';

const VALID_CAPABILITIES = new Set([
  'workspace.read',
  'artifact.write',
  'desktop.terminal',
  'desktop.browser',
  'agent.spawn',
  'notifications.send',
  'model.call',
  'tool.call',
  'event.emit',
]);

const VALID_CONFIG_TYPES = new Set(['string', 'number', 'integer', 'boolean']);
const MAX_MANIFEST_BYTES = 65536;
const MAX_APP_BYTES = 16 * 1024 * 1024;

export interface ValidationResult {
  ok: boolean;
  dir: string;
  pluginId?: string;
  name?: string;
  version?: string;
  errors: string[];
  warnings: string[];
}

function resolvePackageFile(packageRoot: string, relPath: unknown, label: string) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw new Error(`${label} 路径不能为空`);
  }
  if (isAbsolute(relPath)) {
    throw new Error(`${label} 不能使用绝对路径：${relPath}`);
  }
  const normalizedSegments = relPath.split(/[\\/]/).filter(Boolean);
  if (normalizedSegments.includes('..')) {
    throw new Error(`${label} 路径包含不允许的父目录跳转（..）：${relPath}`);
  }
  const target = resolve(packageRoot, relPath);
  const rel = relative(packageRoot, target);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`${label} 超出插件目录范围：${relPath}`);
  }
  if (!existsSync(target)) {
    throw new Error(`${label} 文件不存在：${relPath}`);
  }
  const lstat = lstatSync(target);
  if (lstat.isSymbolicLink()) {
    throw new Error(`${label} 不允许为符号链接：${relPath}`);
  }
  const realRoot = realpathSync(packageRoot);
  const realTarget = realpathSync(target);
  const realRel = relative(realRoot, realTarget);
  if (realRel.startsWith('..') || isAbsolute(realRel)) {
    throw new Error(`${label} 真实路径超出插件包目录：${relPath}`);
  }
  const st = statSync(target);
  if (!st.isFile()) {
    throw new Error(`${label} 不是普通文件：${relPath}`);
  }
  return { target, size: st.size };
}

function checkJsSyntax(filePath: string, label: string) {
  if (!/\.(?:mjs|js|cjs)$/i.test(filePath)) {
    return;
  }
  try {
    execFileSync(process.execPath, ['--check', filePath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err ? String(err.stderr) : String(err);
    throw new Error(`${label} JavaScript 语法检查失败：\n${stderr.trim()}`);
  }
}

/**
 * 校验单个 VibeOne 插件目录（同时支持极简写法与完整标准清单）。
 */
export function validatePluginDirectory(pluginDir: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const root = resolve(pluginDir);

  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { ok: false, dir: root, errors: [`插件目录不存在或不是文件夹：${root}`], warnings };
  }

  const manifestPath = resolve(root, 'plugin.json');
  if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) {
    return { ok: false, dir: root, errors: ['缺少必需的 plugin.json 清单文件'], warnings };
  }

  const manifestStat = statSync(manifestPath);
  if (manifestStat.size > MAX_MANIFEST_BYTES) {
    errors.push(`plugin.json 体积超过上限（${manifestStat.size} > ${MAX_MANIFEST_BYTES} 字节）`);
  }

  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return {
      ok: false,
      dir: root,
      errors: [`plugin.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`],
      warnings,
    };
  }

  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    return { ok: false, dir: root, errors: ['plugin.json 根节点必须是 JSON 对象'], warnings };
  }

  const manifest = normalizeManifest(rawManifest);

  const id = manifest.id;
  if (typeof id !== 'string' || !id || id.length > 128 || !/^[A-Za-z0-9._-]+$/.test(id)) {
    errors.push('id 无效：必须为 1–128 位字母、数字、点号（.）、下划线（_）或短横线（-）');
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    errors.push('name 缺失：必须提供非空插件名称');
  }
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    errors.push('version 缺失：必须提供非空版本号（如 0.1.0）');
  }
  if (manifest.manifestVersion !== 1) {
    errors.push(`manifestVersion 必须为 1（当前：${String(manifest.manifestVersion)}）`);
  }
  const engines = manifest.engines as Record<string, unknown> | undefined;
  if (engines?.pluginApi !== '>=0.1 <0.2') {
    errors.push(`engines.pluginApi 必须为 ">=0.1 <0.2"（当前：${String(engines?.pluginApi)}）`);
  }

  if (
    manifest.dependencies &&
    (typeof manifest.dependencies !== 'object' ||
      Array.isArray(manifest.dependencies) ||
      Object.keys(manifest.dependencies).length > 0)
  ) {
    errors.push('当前宿主要求插件自包含运行：不可在 plugin.json 中声明非空 dependencies');
  }

  const capabilities = Array.isArray(manifest.hostRequirements) ? manifest.hostRequirements : [];
  if (manifest.hostRequirements !== undefined && !Array.isArray(manifest.hostRequirements)) {
    errors.push('hostRequirements / permissions 必须为字符串数组');
  } else {
    for (const cap of capabilities) {
      if (typeof cap !== 'string' || !VALID_CAPABILITIES.has(cap)) {
        errors.push(`不支持的宿主权限能力：${String(cap)}`);
      }
    }
  }

  const entrypoints = manifest.entrypoints as Record<string, Record<string, unknown>> | undefined;
  if (entrypoints !== undefined) {
    if (!entrypoints || typeof entrypoints !== 'object' || Array.isArray(entrypoints)) {
      errors.push('entrypoints 必须为对象');
    } else {
      if (entrypoints.worker !== undefined) {
        const worker = entrypoints.worker;
        if (!worker || typeof worker !== 'object') {
          errors.push('entrypoints.worker 必须为对象');
        } else {
          if (worker.runtime !== 'node') errors.push('entrypoints.worker.runtime 必须为 "node"');
          if (worker.protocolVersion !== 1) errors.push('entrypoints.worker.protocolVersion 必须为 1');
          try {
            const { target } = resolvePackageFile(root, worker.path, 'entrypoints.worker');
            checkJsSyntax(target, 'entrypoints.worker');
          } catch (err) {
            errors.push(err instanceof Error ? err.message : String(err));
          }
        }
      }
      if (entrypoints.app !== undefined) {
        const app = entrypoints.app;
        if (!app || typeof app !== 'object') {
          errors.push('entrypoints.app 必须为对象');
        } else {
          try {
            const { target, size } = resolvePackageFile(root, app.path, 'entrypoints.app');
            if (size > MAX_APP_BYTES) {
              errors.push(`entrypoints.app 文件体积超过 16 MiB 上限：${size}`);
            }
            checkJsSyntax(target, 'entrypoints.app');
          } catch (err) {
            errors.push(err instanceof Error ? err.message : String(err));
          }
        }
      }
    }
  }

  if (!Array.isArray(manifest.contributions)) {
    errors.push('插件缺少扩展点声明（至少提供一个 panels / tools / models / loops / commands / agents / contributions）');
  } else {
    const seenIds = new Set<string>();
    for (const rawItem of manifest.contributions) {
      if (!rawItem || typeof rawItem !== 'object') {
        errors.push('contributions 中存在非对象条目');
        continue;
      }
      const item = rawItem as Record<string, unknown>;
      if (typeof item.id !== 'string' || !item.id.trim()) {
        errors.push('contributions 条目缺少有效 id');
        continue;
      }
      if (seenIds.has(item.id)) {
        errors.push(`contributions 中存在重复 id：${item.id}`);
      }
      seenIds.add(item.id);
      if (item.kindVersion !== 1) {
        errors.push(`扩展点 ${item.id} 的 kindVersion 必须为 1`);
      }

      const binding = (item.binding && typeof item.binding === 'object' ? item.binding : {}) as Record<string, unknown>;
      const bindingType = binding.type;
      switch (item.kind) {
        case 'app.panel':
        case 'settings.section':
          if (bindingType !== 'app') {
            errors.push(`扩展点 ${item.id} (${String(item.kind)}) 的 binding.type 必须为 "app"`);
          }
          if (!entrypoints?.app) {
            errors.push(`扩展点 ${item.id} 依赖前端界面，但未声明 app 入口`);
          }
          break;
        case 'app.command':
          if (bindingType !== 'app' && bindingType !== 'worker') {
            errors.push(`扩展点 ${item.id} (app.command) 的 binding.type 必须为 "app" 或 "worker"`);
          }
          if (bindingType === 'worker' && typeof binding.handler !== 'string') {
            errors.push(`扩展点 ${item.id} 绑定 Worker 时必须指定 handler`);
          }
          break;
        case 'notification.channel':
        case 'tool.provider':
        case 'model.provider':
        case 'agent.loop':
          if (bindingType !== 'worker' || typeof binding.handler !== 'string' || !binding.handler.trim()) {
            errors.push(`扩展点 ${item.id} (${String(item.kind)}) 必须绑定有效 Worker handler`);
          }
          if (!entrypoints?.worker) {
            errors.push(`扩展点 ${item.id} 依赖后端 Worker，但未声明 worker 入口`);
          }
          break;
        case 'agent.provider': {
          if (!capabilities.includes('agent.spawn')) {
            errors.push(`扩展点 ${item.id} (agent.provider) 必须在 permissions 中声明 "agent.spawn"`);
          }
          const descriptor = (binding.descriptor && typeof binding.descriptor === 'object' ? binding.descriptor : {}) as Record<string, unknown>;
          const cmd = descriptor.command;
          if (bindingType !== 'declarative' || typeof cmd !== 'string' || !cmd.trim()) {
            errors.push(`扩展点 ${item.id} (agent.provider) 必须声明 command`);
            break;
          }
          if (cmd !== '$node' && !isAbsolute(cmd)) {
            try {
              resolvePackageFile(root, cmd, `provider ${item.id} command`);
            } catch (err) {
              errors.push(err instanceof Error ? err.message : String(err));
            }
          }
          if (descriptor.args !== undefined) {
            if (!Array.isArray(descriptor.args) || descriptor.args.length > 64) {
              errors.push(`扩展点 ${item.id} 的 args 必须为不超过 64 项的数组`);
            } else {
              for (const arg of descriptor.args) {
                if (typeof arg !== 'string' || arg.length > 4096) {
                  errors.push(`扩展点 ${item.id} 的 args 包含非法参数或超长字符串`);
                  continue;
                }
                if (arg.startsWith('$package/')) {
                  try {
                    resolvePackageFile(root, arg.slice('$package/'.length), `provider ${item.id} $package arg`);
                  } catch (err) {
                    errors.push(err instanceof Error ? err.message : String(err));
                  }
                }
              }
            }
          }
          break;
        }
        default:
          errors.push(`未知扩展点类型：${String(item.kind)}（id=${item.id}）`);
      }
    }
  }

  if (manifest.configSchema !== undefined) {
    const schema = manifest.configSchema as Record<string, unknown>;
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      errors.push('config / configSchema 必须为对象');
    } else {
      if (schema.type !== undefined && schema.type !== 'object') {
        errors.push('configSchema.type 必须为 "object"');
      }
      if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) {
        errors.push('configSchema.properties 必须为对象');
      } else {
        for (const [key, field] of Object.entries(schema.properties as Record<string, unknown>)) {
          const f = field as Record<string, unknown> | undefined;
          if (!f || typeof f !== 'object' || !VALID_CONFIG_TYPES.has(String(f.type))) {
            errors.push(`配置字段 ${key}.type 必须为 string / number / integer / boolean 之一`);
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    dir: root,
    pluginId: typeof id === 'string' ? id : undefined,
    name: typeof manifest.name === 'string' ? manifest.name : undefined,
    version: typeof manifest.version === 'string' ? manifest.version : undefined,
    errors,
    warnings,
  };
}
