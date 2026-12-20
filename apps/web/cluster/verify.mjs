import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { withLab } from './lab.mjs'

await withLab(async ({ origin, keys }) => {
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER })
  const errors = []
  const title = '批量导出后通知申请人'
  const requirement = '#/VO/work/VO-1'
  function button(frame, name) {
    return frame.getByRole('button', { name, exact: true })
  }
  const click = (frame, name) => button(frame, name).click()
  async function login(key, hash = '') {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 920 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(origin + '/' + hash, { waitUntil: 'networkidle' })
    await expect(page.locator('.brand-signature .mark-light')).toBeVisible()
    await page.getByLabel('访问密钥').fill(keys[key])
    await click(page, '登录')
    await expect(page.getByRole('navigation')).toBeVisible()
    return page
  }
  async function submit(page, action) {
    const dialog = page.getByRole('dialog')
    await click(dialog, action)
    await expect(dialog).toBeHidden()
  }
  async function evidence(page, action, field, text, confirm) {
    await click(page, action)
    await page.getByRole('dialog').getByLabel(field).fill(text)
    await submit(page, confirm)
  }
  async function refresh(page, tab) {
    await page.goto(origin + '/' + requirement + '/' + tab)
    await click(page, '刷新项目')
  }
  async function layout(page) {
    await expect(page.locator('main h1')).toHaveText(title)
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') await click(page, '切换主题')
      for (const width of [1440, 1280, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 850 })
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        if (process.env.VO_SCREENSHOTS)
          await page.screenshot({
            path: process.env.VO_SCREENSHOTS + '/' + width + '-' + theme + '.png',
          })
        const scroll = await page.evaluate(() =>
          [...document.querySelectorAll('html,.detail,.content,.task-list,.cluster-task')]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.className),
        )
        assert.deepEqual(scroll, [], theme + ' at ' + width)
      }
      await page.setViewportSize({ width: 1440, height: 920 })
    }
    await click(page, '切换主题')
  }
  try {
    const pm = await login('VO_PM')
    await expect(button(pm, '新建')).toBeVisible()
    await pm.keyboard.press('/')
    await expect(pm.getByLabel('搜索标题或编号')).toBeFocused()
    await pm.keyboard.press('Escape')
    await click(pm, '收件箱')
    await click(pm, '录入')
    await pm.getByLabel('原始内容').fill(title + '\n导出结果仅允许申请人访问。')
    await submit(pm, '保存收件')
    await click(pm, '转为需求')
    await pm.getByLabel('验收标准（每行一条）').fill('重复投递只产生一条通知')
    await submit(pm, '创建需求')
    await click(pm, '确认需求')
    await submit(pm, '确认并进入设计')
    await click(pm, '动态')
    let keysSeen = []
    await pm.route('**/commands', async (route) => {
      keysSeen.push(route.request().headers()['idempotency-key'])
      if (keysSeen.length === 1) {
        const res = await route.fetch()
        assert.equal(res.status(), 200)
        await route.abort()
      } else await route.continue()
    })
    await click(pm, '添加评论')
    await pm.getByLabel('评论内容').fill('请重点验证历史批次')
    await click(pm, '发表评论')
    await expect(pm.getByRole('alert')).toContainText('连接失败')
    await submit(pm, '发表评论')
    assert.equal(keysSeen.length, 2)
    assert.ok(keysSeen[0] && keysSeen[0] === keysSeen[1])
    await expect(pm.getByText('请重点验证历史批次', { exact: true })).toHaveCount(1)
    await pm.unroute('**/commands')
    console.log('Intake, definition, keyboard search and lost-response replay passed')
    const dev = await login('VO_DEV', requirement + '/design')
    await click(dev, '编写方案')
    for (const [name, text] of [
      ['解决方案', '任务完成后写入站内通知。只把有效期内的下载入口发给申请人。'],
      ['验证方式', '重放成功事件，确认只有一条通知。'],
      ['风险与对策', '核对导出文件权限。'],
    ])
      await dev.getByLabel(name).fill(text)
    await submit(dev, '保存方案')
    for (const name of ['写入下载通知', '检查下载权限']) {
      await click(dev, '添加任务')
      await dev.getByLabel('任务名称').fill(name)
      if (name === '检查下载权限') await dev.getByLabel('写入下载通知',{exact:true}).check()
      await submit(dev, '保存任务')
    }
    await expect(dev.locator('.cluster-stats')).toContainText('等待依赖 1')
    await layout(dev)
    const edit = button(dev, '修改任务 写入下载通知')
    await edit.focus()
    await dev.keyboard.press('Enter')
    await dev.getByLabel('检查下载权限',{exact:true}).check()
    await expect(dev.getByRole('alert')).toContainText('循环依赖')
    await dev.keyboard.press('Escape')
    await expect(edit).toBeFocused()
    await click(dev, '提交方案评审')
    await submit(dev, '确认送审')
    await expect(dev.getByText(/不能自审/)).toBeVisible()
    console.log('Rust graph checks, focus, responsive layout and design submission passed')
    const qa = await login('VO_QA', requirement + '/tasks')
    await evidence(qa, '通过方案评审', '评审意见', '符合方案', '确认通过')
    await refresh(dev, 'design')
    for (let i = 0; i < 2; i++) {
      await click(dev, '开始')
      await submit(dev, '确认开始')
      await evidence(dev, '完成', '完成证据', '单元测试通过', '确认完成')
    }
    await evidence(dev, '提交代码评审', '变更证据', '提交与测试通过', '确认送审')
    await refresh(qa, 'tasks')
    await evidence(qa, '通过代码评审', '评审意见', '变更范围已核对', '确认通过')
    await expect(button(qa, '通过测试验收')).toBeDisabled()
    await click(qa, '记录验收')
    await qa.getByLabel('结论').selectOption('passed')
    await qa.getByLabel('实测证据').fill('重放两次仍只有一条通知')
    await submit(qa, '保存结论')
    await evidence(qa, '通过测试验收', '评审意见', '验收符合预期', '确认通过')
    console.log('Independent review, task prerequisites and evidence-backed acceptance passed')
    const ops = await login('VO_OPS', requirement + '/delivery')
    await click(ops, '提交发布计划')
    await ops.getByLabel('发布制品').fill('export-v2')
    await ops.getByLabel('回退制品').fill('export-v1')
    await ops.getByLabel('验证策略').fill('验证通知数量和访问权限')
    await submit(ops, '申请发布')
    await refresh(qa, 'delivery')
    await evidence(qa, '批准发布', '审批意见', '已核对回退版本', '确认批准发布')
    await refresh(ops, 'delivery')
    await click(ops, '下发发布')
    await submit(ops, '确认下发')
    await click(ops, '记录回执')
    await ops.getByLabel('执行结果').selectOption('success')
    await ops.getByLabel('执行证据').fill('测试环境版本已核对')
    await submit(ops, '确认回执')
    await evidence(ops, '完成交付', '观察证据', '通知数量及权限符合预期', '确认交付')
    await expect(ops.locator('.meta .status')).toHaveText('已交付')
    const read = await login('VO_READ', requirement)
    await expect(button(read, '新建')).toHaveCount(0)
    await read.setViewportSize({ width: 320, height: 760 })
    await click(read, '返回列表')
    await click(read, '导航菜单')
    await click(read, '个人与权限')
    await click(read, '退出登录')
    await expect(read.getByLabel('访问密钥')).toBeVisible()
    const admin = await login('VO_ADM', requirement)
    await expect(admin.locator('main h1')).toHaveText(title)
    await click(admin, '切换项目 交付研发组')
    await admin.getByRole('dialog').getByText('项目运维').click()
    await expect(button(admin, '切换项目 项目运维')).toBeVisible()
    await expect(admin.getByText(title)).toHaveCount(0)
    assert.deepEqual(errors, [])
    console.log('Manual release, read-only access, mobile logout and project isolation passed')
  } finally {
    await browser.close()
  }
})
