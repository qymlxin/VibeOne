import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyRequirements(env) {
  return scenario(
    env,
    async ({ page, login, viewer, button, click, api, command, modal, fits }) => {
      const label = (name) =>
        ['阶段', '优先级', '协作目的', '交接格式'].includes(name)
          ? modal.getByRole('combobox', { name, exact: true })
          : [
                '核对对话草稿',
                '核对交接内容',
                '业务目标',
                '验收条件',
                '设计方案',
                '评审记录',
                '添加任务',
              ].includes(name)
            ? modal.getByRole('textbox', { name, exact: true })
            : modal.getByLabel(name, { exact: true })
      const read = async () => (await api('resources/records/requirements')).items
      const storage = '**/resources/records/requirements'
      const heading = modal.locator('.req-head')
      const close = () => page.keyboard.press('Escape')
      const shot = async (name) => {
        await fits()
        for (const target of ['.req-app', '.req-pane', '.req-body', '.req-list', '.req-editor']) {
          const element = modal.locator(target)
          if (await element.isVisible())
            expect(
              await element.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
              target,
            ).toBe(true)
        }
        if (process.env.VO_REQ_SHOTS && env.kind === 'local')
          await page.screenshot({ path: process.env.VO_REQ_SHOTS + '/' + name + '.png' })
      }
      const posts = []
      let reads = 0
      page.on('request', (r) => {
        if (r.url().endsWith('/resources/records/requirements')) reads++
        if (r.method() === 'POST') posts.push(r.postData() || '')
      })
      await login()
      expect(reads).toBe(0)
      await page.route(storage, (route) => route.abort(), { times: 1 })
      await button('需求空间').focus()
      await page.keyboard.press('Enter')
      await expect(modal.getByRole('alert')).toContainText('无法读取需求')
      await click('重新读取')
      await expect(button('新建需求')).toBeEnabled()
      await expect(modal.locator('.req-blank')).toContainText('还没有需求')
      await shot('req-empty')
      await click('新建需求')
      await expect(label('需求标题')).toBeFocused()
      await click('保存需求')
      await expect(modal.getByRole('alert')).toContainText('标题')
      const title = '批量导出周报'
      await label('需求标题').fill(title)
      await label('来源或工单').fill('VO-128')
      await label('阶段').selectOption('build')
      await label('优先级').selectOption('high')
      await label('业务目标').fill('一次选择多个项目，按项目和周次整理到同一份文件。')
      await label('验收条件').fill('只导出当前用户有权查看的项目，下载失败可以重试。')
      await label('设计方案').fill('保留现有筛选器，在导出前核对范围。')
      await label('评审记录').fill('需要验证大文件处理和错误提示。')
      await label('添加任务').fill('梳理导出范围与权限\n实现多选和导出队列\n验证跨项目数据隔离')
      await click('加入任务 · 3')
      await close()
      await expect(button('继续编辑')).toBeFocused()
      await click('继续编辑')
      await expect(label('需求标题')).toHaveValue(title)
      await shot('req-form')
      await click('保存需求')
      await expect(heading).toHaveText(title)
      // The checkbox reflects a committed revision, never an optimistic write.
      await label('梳理导出范围与权限').click()
      await expect(label('梳理导出范围与权限')).toBeChecked()
      await expect(modal.getByRole('status')).toContainText('已保存')
      expect((await read()).length).toBe(1)
      await shot('req-full')
      await label('搜索需求').fill('不存在的内容')
      await expect(heading).toHaveCount(0)
      await label('搜索需求').fill('VO-128')
      await expect(heading).toHaveText(title)
      await click('编辑')
      await label('需求标题').fill('尚未提交的修改')
      const [prior] = await read()
      await command({
        type: 'record.save',
        collection: 'requirements',
        id: prior.id,
        previous: prior.revision,
        value: JSON.stringify({ ...JSON.parse(prior.value), review: '另一设备的修改' }),
      })
      await click('保存需求')
      await expect(modal.getByRole('alert')).toContainText('未覆盖')
      await expect(label('需求标题')).toHaveValue('尚未提交的修改')
      await click('保留为新草稿')
      await label('需求标题').fill('移动端查看发布记录')
      await label('来源或工单').fill('VO-129')
      await label('阶段').selectOption('inbox')
      await label('优先级').selectOption('normal')
      await label('需求标题').press('Control+Enter')
      await expect(heading).toHaveText('移动端查看发布记录')
      await click('归档需求')
      await expect(modal.getByRole('status')).toContainText('已归档')
      await click('已归档 1')
      await click('恢复需求')
      await expect(modal.getByRole('status')).toContainText('已恢复')
      await close()
      await expect(button('需求空间')).toBeFocused()
      await login()
      await click('需求空间')
      const row = modal.locator('.req-item').filter({ hasText: title })
      await row.click()
      await expect(modal.locator('.req-pane')).toContainText('另一设备的修改')
      await expect(label('梳理导出范围与权限')).toBeChecked()
      await shot('req-list')
      await click('交接到收件箱')
      await label('核对交接内容').fill('仅交接业务目标')
      const before = posts.length
      await click('生成交接文件')
      const event = JSON.parse(await label('需求交接文件').inputValue())
      expect(event.data).toEqual({ text: '仅交接业务目标' })
      expect(event.source).toBe('urn:vibeone:chat:VO')
      await label('交接格式').selectOption('csv')
      await expect(label('需求交接文件')).toHaveCount(0)
      await click('生成交接文件')
      const generated = await label('需求交接文件').inputValue()
      expect(generated).toContain('来源系统,工单编号,正文')
      expect(generated).toContain('仅交接业务目标')
      expect(generated).not.toContain(title)
      await shot('req-ticket')
      const [download] = await Promise.all([page.waitForEvent('download'), click('下载 CSV')])
      expect(download.suggestedFilename()).toBe('vibeone-requirement.csv')
      expect(await download.failure()).toBeNull()
      await download.delete()
      expect(posts.length).toBe(before)
      await click('返回需求')
      await click('放弃更改')
      await click('起草对话')
      await label('协作目的').selectOption('只读评审')
      await expect(label('核对对话草稿')).toHaveValue(/^请只读评审/)
      await label('核对对话草稿').fill('仅作为新对话草稿，不能自动发送')
      await click('选择对话成员')
      await label('对话名称').fill('需求评审演练')
      await click('创建对话')
      await expect(page.getByLabel('消息', { exact: true })).toHaveValue(
        '仅作为新对话草稿，不能自动发送',
      )
      expect(
        posts.slice(before).some((s) => s.includes('仅作为新对话草稿') || s.includes('turn.send')),
      ).toBe(false)
      await click('设置')
      await label('显示需求空间').uncheck()
      await close()
      await expect(button('需求空间')).toHaveCount(0)
      await click('设置')
      await label('显示需求空间').check()
      await close()
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 320, height: 640 })
      await click('打开导航')
      await click('需求空间')
      await expect(row).toBeVisible()
      await shot('req-narrow')
      await row.click()
      await expect(heading).toHaveText(title)
      await shot('req-mobile')
      await expect(button('起草对话')).toBeInViewport()
      await expect(button('交接到收件箱')).toBeInViewport()
      await click('编辑')
      await shot('req-mobile-form')
      await click('取消')
      await click('返回列表')
      await click('交付工具')
      await expect(heading).toHaveText('交付工具')
      await shot('req-delivery')
      await close()
      await page.setViewportSize({ width: 1200, height: 720 })
      // Capture exactly the edited quote, with no autonomous turn, even while
      // the composer already contains an independent unsent draft.
      const session = (await api('space')).sessions.find((s) => s.title === '需求评审演练')
      const turn = await command({
        type: 'turn.send',
        id: session.id,
        text: '工单原始文字',
        agentId: session.agentIds[0],
      })
      await command({ type: 'turn.cancel', id: turn })
      await button('引用新建').first().click()
      await modal.getByLabel('核对引用').fill('仅保留有权交接的目标')
      await click('将核对后的引用转为需求')
      await expect(modal.getByRole('textbox', { name: '业务目标' })).toHaveValue(
        '仅保留有权交接的目标',
      )
      await label('需求标题').fill('核对引用创建')
      await label('添加任务').fill('补充记录')
      await click('保存需求')
      await expect(heading).toHaveText('核对引用创建')
      await expect(modal.getByText('补充记录', { exact: true })).toBeVisible()
      await close()
      await expect(page.getByLabel('消息', { exact: true })).toHaveValue(
        '仅作为新对话草稿，不能自动发送',
      )
      await login(viewer)
      await click('需求空间')
      await row.click()
      await expect(heading).toHaveText(title)
      for (const name of ['新建需求', '编辑', '归档需求', '交接到收件箱', '起草对话'])
        await expect(button(name)).toHaveCount(0)
      await expect(label('梳理导出范围与权限')).toBeDisabled()
      await shot('req-viewer')
      expect((await read()).length).toBe(3)
    },
  )
}
