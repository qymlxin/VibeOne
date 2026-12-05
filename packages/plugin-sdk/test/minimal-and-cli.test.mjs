import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  defineAgentLoop,
  defineModel,
  defineTool,
  normalizeManifest,
} from '../dist/index.js';
import { validatePluginDirectory } from '../dist/validate.js';

test('normalizeManifest expands minimal shorthand cleanly while staying backwards compatible', () => {
  const normalized = normalizeManifest({
    id: 'dev.example.mini',
    name: '极简插件',
    version: '0.1.0',
    app: 'dist/app.mjs',
    worker: 'dist/worker.mjs',
    permissions: ['workspace.read', 'model.call', 'tool.call', 'event.emit'],
    panels: [{ id: 'ui', title: '面板' }],
    tools: ['fs.read'],
    models: ['deepseek-chat'],
    loops: ['react'],
    config: {
      maxSteps: { type: 'integer', title: '最大步数', default: 10 },
    },
  });
  assert.equal(normalized.manifestVersion, 1);
  assert.equal(normalized.engines.pluginApi, '>=0.1 <0.2');
  assert.equal(normalized.entrypoints.app.path, 'dist/app.mjs');
  assert.equal(normalized.entrypoints.worker.runtime, 'node');
  assert.equal(normalized.configSchema.properties.maxSteps.default, 10);
  assert.equal(normalized.contributions.length, 4);
});

test('defineTool, defineModel and defineAgentLoop register clean handlers and call host bus', async () => {
  const toolDef = defineTool({
    ping: (input) => ({ pong: input }),
  });
  const modelDef = defineModel((req) => ({ reply: req.messages.length }));
  const loopDef = defineAgentLoop(async (loop) => {
    const tools = await loop.listTools();
    const res = await loop.callTool('ping', { ok: true });
    await loop.emit('step', { count: tools.length });
    return { toolsCount: tools.length, toolRes: res };
  });

  const registered = new Map();
  const registrar = { handle: (id, fn) => registered.set(id, fn) };
  const fakeCtx = {
    identity: { pluginId: 'test', generation: 1, version: '0.1.0' },
    config: {},
    host: {
      call: async (cap, op) => {
        if (cap === 'tool.call' && op === 'list') return { tools: [{ id: 'ping' }] };
        if (cap === 'tool.call' && op === 'execute') return { pong: true };
        return { ok: true };
      },
    },
    signal: new AbortController().signal,
    scope: { add: () => () => {} },
    log: { info: () => {} },
    requestId: 'r1',
    progress: () => {},
  };

  await toolDef.setup(registrar, fakeCtx);
  await modelDef.setup(registrar, fakeCtx);
  await loopDef.setup(registrar, fakeCtx);

  assert.deepEqual(await registered.get('ping')('hi', fakeCtx), { pong: 'hi' });
  assert.deepEqual(await registered.get('model.chat')({ messages: [1, 2] }, fakeCtx), { reply: 2 });
  assert.deepEqual(await registered.get('loop.run')({ prompt: 'go', messages: [] }, fakeCtx), {
    toolsCount: 1,
    toolRes: { pong: true },
  });
});

test('vibeone-plugin CLI init creates valid minimal templates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vibeone-cli-'));
  try {
    const pluginDir = join(dir, 'demo-loop');
    execFileSync(
      process.execPath,
      [resolve('packages/plugin-sdk/dist/cli.js'), 'init', pluginDir, '--template', 'loop'],
      { stdio: 'pipe' },
    );
    assert.equal(existsSync(join(pluginDir, 'plugin.json')), true);
    assert.equal(existsSync(join(pluginDir, 'src/worker.ts')), true);
    const pkg = JSON.parse(readFileSync(join(pluginDir, 'plugin.json'), 'utf8'));
    assert.equal(pkg.manifestVersion, undefined);
    assert.ok(Array.isArray(pkg.loops));
    const validation = validatePluginDirectory(pluginDir);
    assert.equal(validation.ok, false); // 未执行 build 前 dist/worker.mjs 尚未生成
    assert.ok(validation.errors.some((e) => e.includes('dist/worker.mjs')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
