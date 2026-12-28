import { expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyFolders(env) {
  return scenario(env, async ({ api, page, command, login, click, modal, button, fits }) => {
    const root = join(env.tmp, 'sample-directory-' + env.kind)
    await mkdir(join(root, '设计', '历史'), { recursive: true })
    await writeFile(join(root, '设计', '历史', 'archive.md'), 'not listed')
    await writeFile(join(root, '设计', 'private.txt'), 'filtered')
    await writeFile(join(root, '设计', 'workbench.md'), 'not opened')
    await writeFile(join(root, '桌面.md'), 'another')
    const id = await command({ type: 'session.create', title: '目录引用', agentIds: ['steward'] })
    await login()
    await click('项目插件')
    await click('信任并启用 本地引用')
    await expect(button('停用 本地引用')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button('项目插件')).toBeFocused()
    await page.setViewportSize({ width: 320, height: 660 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const input = page.getByLabel('消息', { exact: true })
    await expect(button('打开导航')).toBeVisible()
    await input.fill('检查 @ref')
    await expect(page.getByRole('option', { name: /本地引用/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await input.press('Enter')
    const picker = modal.getByLabel('选择文件夹', { exact: true })
    await expect(picker).toBeVisible()
    await expect(picker).toHaveJSProperty('webkitdirectory', true)
    await picker.setInputFiles(root)
    await expect(button('浏览目录')).toBeEnabled()
    await click('浏览目录')
    await click('进入目录 设计/')
    await expect(button('预览 设计/private.txt')).toHaveCount(0)
    await expect(button('预览 设计/历史/archive.md')).toHaveCount(0)
    await click('进入目录 设计/历史/')
    await expect(button('预览 设计/历史/archive.md')).toBeVisible()
    await click('返回上级')
    const field = page.getByLabel('搜索相对路径')
    await field.fill('wrkbch')
    await expect(button('预览 设计/workbench.md')).toBeVisible()
    await expect(button('预览本层清单')).toBeDisabled()
    await field.fill('')
    await fits()
    await button('预览本层清单').press('Enter')
    await expect(modal.getByLabel('引用预览')).toHaveValue(
      '本层可见条目（只含名称）\n历史/\nworkbench.md',
    )
    await fits()
    await click('插入引用')
    await expect(input).toHaveValue('检查 本层可见条目（只含名称）\n历史/\nworkbench.md')
    expect((await api('space')).sessions.find((s) => s.id === id).turnCount).toBe(0)
    await command({ type: 'session.archive', id, value: true })
  })
}
