#!/usr/bin/env node
/**
 * VibeOne 插件开发工具 CLI（vibeone-plugin）
 * 提供 init / build / validate 三条零配置命令，供公网开发者与 AI Agent 独立开发插件。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { normalizeManifest } from './manifest.js';
import { validatePluginDirectory } from './validate.js';

const SHARED_APP_EXTERNALS = [
  'react',
  'react-dom',
  'react-dom/client',
  'react/jsx-runtime',
  '@vibeone/plugin-sdk',
  '@vibeone/plugin-sdk/app',
];

function findFirstExisting(root: string, candidates: string[]): string | null {
  for (const rel of candidates) {
    const abs = resolve(root, rel);
    if (existsSync(abs)) {
      return abs;
    }
  }
  return null;
}

function initPlugin(targetDir: string, template: string) {
  const root = resolve(targetDir);
  const slug = basename(root).toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'hello-plugin';
  mkdirSync(resolve(root, 'src'), { recursive: true });
  mkdirSync(resolve(root, 'dist'), { recursive: true });

  writeFileSync(
    resolve(root, 'package.json'),
    `${JSON.stringify(
      {
        name: slug,
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: {
          build: 'vibeone-plugin build',
          validate: 'vibeone-plugin validate',
        },
        devDependencies: {
          '@vibeone/plugin-sdk': '^0.1.0',
          react: '^19.0.0',
          typescript: '^5.8.0',
        },
      },
      null,
      2,
    )}\n`,
  );

  if (template === 'tool') {
    writeFileSync(
      resolve(root, 'plugin.json'),
      `${JSON.stringify(
        {
          id: `dev.example.${slug}`,
          name: `${slug} 工具`,
          version: '0.1.0',
          description: '自定义工作区工具插件',
          worker: 'dist/worker.mjs',
          permissions: ['workspace.read'],
          tools: [{ id: 'workspace.inspect', title: '检查工作区条目' }],
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      resolve(root, 'src/worker.ts'),
      `import { defineTool } from '@vibeone/plugin-sdk/worker';

export default defineTool({
  async 'workspace.inspect'(input, ctx) {
    const req = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const path = typeof req.path === 'string' ? req.path : '.';
    return ctx.host.call('workspace.read', 'scan', { path });
  },
});
`,
    );
  } else if (template === 'loop') {
    writeFileSync(
      resolve(root, 'plugin.json'),
      `${JSON.stringify(
        {
          id: `dev.example.${slug}`,
          name: `${slug} 循环`,
          version: '0.1.0',
          description: '可插拔自定义 Agent Loop 插件',
          worker: 'dist/worker.mjs',
          permissions: ['model.call', 'tool.call', 'event.emit'],
          loops: [{ id: 'custom-loop', title: '自定义执行循环' }],
          config: {
            maxSteps: { type: 'integer', title: '最大推理步数', default: 8 },
          },
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      resolve(root, 'src/worker.ts'),
      `import { defineAgentLoop } from '@vibeone/plugin-sdk/worker';

export default defineAgentLoop(async (loop) => {
  loop.progress({ message: '启动自定义 Agent Loop' });
  const tools = await loop.listTools();
  const reply = await loop.chat({
    messages: [...loop.messages, { role: 'user', content: loop.prompt }],
    tools,
  });
  await loop.emit('loop.completed', reply, '自定义 Loop 执行完成');
  return reply;
});
`,
    );
  } else {
    writeFileSync(
      resolve(root, 'plugin.json'),
      `${JSON.stringify(
        {
          id: `dev.example.${slug}`,
          name: slug,
          version: '0.1.0',
          description: 'VibeOne 极简工作区面板插件',
          app: 'dist/app.mjs',
          panels: [{ id: 'main', title: slug, icon: 'blocks' }],
          config: {
            greeting: { type: 'string', title: '欢迎语', default: '你好，VibeOne！' },
          },
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      resolve(root, 'src/app.tsx'),
      `import React from 'react';
import { defineApp, type AppPanelProps } from '@vibeone/plugin-sdk/app';

export default defineApp((ctx) => {
  function MainPanel({ workspaceId, theme = 'dark' }: AppPanelProps) {
    const greeting = String(ctx.config.greeting ?? '你好，VibeOne！');
    return (
      <section style={{ padding: '16px', fontSize: '13px' }}>
        <h3 style={{ margin: '0 0 8px' }}>{greeting}</h3>
        <p style={{ opacity: 0.72, margin: 0 }}>
          主题：{theme} · 工作区：{workspaceId ?? '未选择'}
        </p>
      </section>
    );
  }

  ctx.panels.register('main', MainPanel);
});
`,
    );
  }

  console.log(`✔ 已创建插件模板 (${template})：${root}`);
  console.log('下一步：');
  console.log(`  cd ${targetDir}`);
  console.log('  npm install');
  console.log('  npx vibeone-plugin build && npx vibeone-plugin validate');
}

async function buildPlugin(targetDir: string) {
  const root = resolve(targetDir);
  const manifestPath = resolve(root, 'plugin.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`未找到 plugin.json：${manifestPath}`);
  }
  const manifest = normalizeManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const entrypoints = (manifest.entrypoints ?? {}) as Record<string, { path?: string }>;
  const { build } = await import('esbuild');

  let builtCount = 0;
  if (entrypoints.app?.path) {
    const entry = findFirstExisting(root, [
      'src/app.tsx',
      'src/app.ts',
      'src/app.jsx',
      'src/app.js',
      'src/index.tsx',
      'src/index.ts',
    ]);
    if (!entry) {
      throw new Error('plugin.json 声明了 app 入口，但未找到 src/app.{tsx,ts,jsx,js} 源文件');
    }
    const outfile = resolve(root, entrypoints.app.path);
    mkdirSync(dirname(outfile), { recursive: true });
    await build({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'chrome120',
      minify: true,
      external: SHARED_APP_EXTERNALS,
    });
    console.log(`✔ 已打包前端入口 -> ${entrypoints.app.path}`);
    builtCount++;
  }

  if (entrypoints.worker?.path) {
    const entry = findFirstExisting(root, [
      'src/worker.ts',
      'src/worker.mjs',
      'src/worker.js',
    ]);
    if (!entry) {
      throw new Error('plugin.json 声明了 worker 入口，但未找到 src/worker.{ts,mjs,js} 源文件');
    }
    const outfile = resolve(root, entrypoints.worker.path);
    mkdirSync(dirname(outfile), { recursive: true });
    await build({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      external: ['node:*'],
    });
    console.log(`✔ 已打包 Worker 入口 -> ${entrypoints.worker.path}`);
    builtCount++;
  }

  if (builtCount === 0) {
    console.log('未在 plugin.json 中发现需要编译打包的 app / worker 入口，已跳过。');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`VibeOne 插件开发工具

用法:
  vibeone-plugin init <目录> [--template panel|tool|loop]   初始化极简插件项目
  vibeone-plugin build [目录]                               自动打包 app 与 worker
  vibeone-plugin validate [目录...]                         校验清单与自包含产物`);
    return;
  }

  if (cmd === 'init') {
    const dir = args[1] && !args[1].startsWith('-') ? args[1] : 'my-vibeone-plugin';
    const tplIdx = args.indexOf('--template');
    const template = tplIdx !== -1 && args[tplIdx + 1] ? args[tplIdx + 1]! : 'panel';
    initPlugin(dir, template);
    return;
  }

  if (cmd === 'build') {
    const dir = args[1] ?? '.';
    await buildPlugin(dir);
    return;
  }

  if (cmd === 'validate') {
    const dirs = args.slice(1).length > 0 ? args.slice(1) : ['.'];
    let hasError = false;
    for (const dir of dirs) {
      const result = validatePluginDirectory(dir);
      if (result.ok) {
        console.log(
          `✔ 校验通过: ${result.name ?? result.pluginId} (${result.pluginId}@${result.version}) -> ${result.dir}`,
        );
      } else {
        hasError = true;
        console.error(`✘ 校验失败: ${result.dir}`);
        for (const err of result.errors) {
          console.error(`  - ${err}`);
        }
      }
    }
    if (hasError) process.exit(1);
    return;
  }

  console.error(`未知命令: ${cmd}（运行 vibeone-plugin --help 查看帮助）`);
  process.exit(2);
}

main().catch((err) => {
  console.error(`✘ 执行失败：${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
