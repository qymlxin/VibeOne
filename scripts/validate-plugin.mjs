#!/usr/bin/env node
/**
 * 仓库内校验快捷入口，底层直接复用 @vibeone/plugin-sdk/validate。
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validatePluginDirectory } from '../packages/plugin-sdk/dist/validate.js';

export { validatePluginDirectory };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const dirs = process.argv.slice(2);
  if (dirs.length === 0) {
    console.error('用法: npm run plugin:validate -- <插件目录> [更多插件目录...]');
    process.exit(2);
  }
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
}
