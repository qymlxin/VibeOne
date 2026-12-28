import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { stage } from '../apps/web/chat/stage.mjs'
import { scenario } from './chat-ui-fixture.mjs'

const plugin = {
  id: 'fixture.local',
  name: '离线笔记验证',
  description: '测试记录的隔离与清除',
  author: 'Fixture',
  app: 'app.mjs',
  version: '1.0.0',
  permissions: ['storage.local'],
  commands: [{ id: 'open', title: '检查私有记录' }],
  panels: [{ id: 'detail', title: '检查记录' }],
}

export async function verifyShelf(env) {
  const folder = mkdtempSync(join(env.tmp, 'local-app-'))
  const file = join(env.web, 'assets/apps/catalog.json')
  const before = readFileSync(file)
  const body = join(folder, 'app.mjs')
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify(plugin))
  writeFileSync(
    body,
    [
      "export default {apiVersion:'0.1', activate(ctx){",
      'const {ui,workbench,composer}=ctx.services',
      "if(composer || workbench.snapshot()!==null)throw Error('grant leak')",
      'globalThis.testAppRequest=workbench.request',
      "ctx.scope.add(()=>document.body.dataset.cleanup='done')",
      "ctx.hooks.on('chat.commands.closed',()=>document.body.dataset.panelClosed='true')",
      "ctx.commands.register('open',async()=>{",
      "const {revision,value}=await workbench.request('storage.read')",
      "if(!revision)await workbench.request('storage.write',{expected:null,value:'first'})",
      "ui.openPanel('detail',{text:value||'created'})",
      '})',
      "ctx.panels.register('detail',({params})=>ui.element('strong',null,params.text))",
      '}}',
    ].join('\n'),
  )
  try {
    await stage([folder], 'VO', env.web)
    await scenario(env, async ({ page, login, click, modal, button, fits }) => {
      await login()
      await click('项目插件')
      await click('信任并启用 离线笔记验证')
      await expect(button('管理本地数据 离线笔记验证')).toHaveCount(0)
      await click('检查私有记录')
      await expect(modal).toContainText('created')
      await click('返回项目插件')
      await expect(page.locator('body')).toHaveAttribute('data-panel-closed', 'true')
      await assert.rejects(
        page.evaluate(() => window.testAppRequest('insights.current')),
        /不支持/,
      )
      await click('检查私有记录')
      await expect(modal).toContainText('first')
      await click('关闭')
      await page.setViewportSize({ width: 320, height: 615 })
      await click('打开导航')
      await click('项目插件')
      await click('停用 离线笔记验证')
      await expect(page.locator('body')).toHaveAttribute('data-cleanup', 'done')
      await assert.rejects(
        page.evaluate(() => window.testAppRequest('storage.read')),
        /停用/,
      )
      await click('管理本地数据 离线笔记验证')
      await expect(modal).toContainText('清除离线笔记验证的本地数据？')
      await expect(button('返回')).toBeFocused()
      await fits()
      await page.keyboard.press('Enter')
      await click('信任并启用 离线笔记验证')
      await click('检查私有记录')
      await expect(modal).toContainText('first')
      await click('返回项目插件')
      await click('停用 离线笔记验证')
      await click('管理本地数据 离线笔记验证')
      await click('确认清除')
      await expect(modal).toContainText('已清除本地记录。')
      await click('返回')
      await click('管理本地数据 离线笔记验证')
      await expect(modal).toContainText('当前项目尚无本地记录。')
    })
  } finally {
    writeFileSync(file, before)
  }
}
