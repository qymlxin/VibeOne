import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { asObject, PluginError, requiredString } from '@vibeone/plugin-sdk/protocol';

export interface WorkerPackage {
  id: string;
  version: string;
  entrypoint: string;
  handlers: string[];
}

export function normalizeManifest(raw: Record<string, unknown>): Record<string, unknown> {
  const manifest: Record<string, unknown> = structuredClone(raw);
  if (manifest.manifestVersion == null) manifest.manifestVersion = 1;
  const engines = (typeof manifest.engines === 'object' && manifest.engines !== null && !Array.isArray(manifest.engines))
    ? (manifest.engines as Record<string, unknown>)
    : {};
  if (engines.pluginApi == null) engines.pluginApi = '>=0.1 <0.2';
  manifest.engines = engines;

  if (manifest.hostRequirements == null && manifest.permissions != null) {
    manifest.hostRequirements = manifest.permissions;
  }

  const entrypoints = (typeof manifest.entrypoints === 'object' && manifest.entrypoints !== null && !Array.isArray(manifest.entrypoints))
    ? (manifest.entrypoints as Record<string, unknown>)
    : {};
  if (typeof manifest.app === 'string' && entrypoints.app == null) {
    entrypoints.app = { path: manifest.app };
  }
  if (typeof manifest.worker === 'string' && entrypoints.worker == null) {
    entrypoints.worker = { path: manifest.worker, runtime: 'node', protocolVersion: 1 };
  }
  manifest.entrypoints = entrypoints;

  const shorthandKeys = ['panels', 'settings', 'commands', 'notifications', 'agents', 'tools', 'models', 'loops'];
  const hasShorthand = shorthandKeys.some((key) => Array.isArray(manifest[key]));
  if (Array.isArray(manifest.contributions) || hasShorthand) {
    const contributions: Record<string, unknown>[] = Array.isArray(manifest.contributions)
      ? (manifest.contributions as Record<string, unknown>[]).map((item) => {
          const entry = { ...item };
          if (entry.kindVersion == null) entry.kindVersion = 1;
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
      for (const rawItem of list) {
        if (typeof rawItem === 'string') {
          contributions.push({
            id: rawItem,
            kind,
            kindVersion: 1,
            binding: { type: 'worker', handler: defaultHandler ?? rawItem },
          });
        } else if (rawItem && typeof rawItem === 'object') {
          const obj = rawItem as Record<string, unknown>;
          const id = String(obj.id ?? '');
          contributions.push({
            ...obj,
            kind,
            kindVersion: 1,
            binding: obj.binding ?? { type: 'worker', handler: String(obj.handler ?? defaultHandler ?? id) },
          });
        }
      }
    };

    if (Array.isArray(manifest.panels)) {
      for (const rawItem of manifest.panels) {
        const obj = typeof rawItem === 'string' ? { id: rawItem, title: rawItem } : (rawItem as Record<string, unknown>);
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
      for (const rawItem of manifest.settings) {
        const obj = typeof rawItem === 'string' ? { id: rawItem } : (rawItem as Record<string, unknown>);
        contributions.push({ ...obj, kind: 'settings.section', kindVersion: 1, binding: obj.binding ?? { type: 'app' } });
      }
    }
    if (Array.isArray(manifest.commands)) {
      for (const rawItem of manifest.commands) {
        const obj = typeof rawItem === 'string' ? { id: rawItem } : (rawItem as Record<string, unknown>);
        contributions.push({
          ...obj,
          kind: 'app.command',
          kindVersion: 1,
          binding: obj.binding ?? (typeof obj.handler === 'string' ? { type: 'worker', handler: obj.handler } : { type: 'app' }),
        });
      }
    }
    pushWorker('notifications', 'notification.channel', 'notifications.receive');
    pushWorker('tools', 'tool.provider');
    pushWorker('models', 'model.provider', 'model.chat');
    pushWorker('loops', 'agent.loop', 'loop.run');
    if (Array.isArray(manifest.agents)) {
      for (const rawItem of manifest.agents) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const obj = rawItem as Record<string, unknown>;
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

export async function loadWorkerPackage(directory: string): Promise<WorkerPackage> {
  const root = await realpath(directory);
  const contained = async (path: string) => {
    if (isAbsolute(path)) throw new PluginError('invalid_manifest', 'Package paths must be relative');
    const full = await realpath(resolve(root, path));
    const rel = relative(root, full);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new PluginError('entrypoint_escape', 'Package path escapes its directory');
    }
    return full;
  };
  const manifestPath = await contained('plugin.json');
  if ((await stat(manifestPath)).size > 65_536) throw new PluginError('invalid_manifest', 'Manifest exceeds 64 KiB');
  const manifest = normalizeManifest(asObject(JSON.parse(await readFile(manifestPath, 'utf8'))));
  if (manifest.manifestVersion !== 1) throw new PluginError('manifest_incompatible', 'Expected manifestVersion 1');
  const id = requiredString(manifest.id, 'id');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)) throw new PluginError('invalid_manifest', 'Invalid plugin id');
  const version = requiredString(manifest.version, 'version');
  const engines = asObject(manifest.engines);
  // P0 intentionally accepts one explicitly documented API range, not arbitrary semver expressions.
  if (engines.pluginApi !== '>=0.1 <0.2') throw new PluginError('api_incompatible', 'Supported pluginApi range is >=0.1 <0.2');
  const worker = asObject(asObject(manifest.entrypoints).worker);
  if (worker.runtime !== 'node' || worker.protocolVersion !== 1) throw new PluginError('runtime_incompatible', 'Expected node worker protocol 1');
  const entrypoint = await contained(requiredString(worker.path, 'worker.path'));
  if (!/\.(mjs|js|ts)$/.test(entrypoint)) throw new PluginError('invalid_manifest', 'Worker must be JavaScript or TypeScript ESM');
  if (!(await stat(entrypoint)).isFile()) throw new PluginError('invalid_manifest', 'Worker entry must be a file');
  if (!Array.isArray(manifest.contributions)) throw new PluginError('invalid_manifest', 'contributions must be an array');
  const ids = new Set<string>();
  const handlers: string[] = [];
  const kinds = new Set(['app.panel', 'app.view', 'app.slot', 'app.command', 'notification.channel', 'agent.provider', 'settings.section', 'tool.provider', 'model.provider', 'agent.loop']);
  for (const raw of manifest.contributions) {
    const contribution = asObject(raw);
    const contributionId = requiredString(contribution.id, 'contribution.id');
    if (ids.has(contributionId)) throw new PluginError('invalid_manifest', 'Duplicate contribution id');
    ids.add(contributionId);
    if (!kinds.has(String(contribution.kind)) || contribution.kindVersion !== 1) {
      throw new PluginError('contribution_incompatible', 'Unknown contribution kind or version');
    }
    const binding = asObject(contribution.binding);
    if (!['worker', 'app', 'declarative'].includes(String(binding.type))) throw new PluginError('invalid_manifest', 'Unknown contribution binding');
    if (binding.type === 'worker') handlers.push(requiredString(binding.handler, 'binding.handler'));
  }
  return { id, version, entrypoint, handlers };
}
