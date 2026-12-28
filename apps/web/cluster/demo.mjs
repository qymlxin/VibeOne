// Disposable local demo only. All records pass through normal role and revision checks.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { withLab } from './lab.mjs'

const shutdown = new AbortController()
const { signal } = shutdown
const stop = () => shutdown.abort()
const plugins = fileURLToPath(new URL('../../../examples/cluster-plugins/', import.meta.url))

async function populate({ origin, keys, bin, env }) {
  async function command(role, body) {
    const response = await fetch(origin + '/api/projects/VO/commands', {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: 'Bearer ' + keys['VO_' + role],
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    if (!response.ok)
      throw new Error('演示初始化失败，操作 ' + body.type + '，HTTP ' + response.status)
    return response.json()
  }

  const stage = (name) =>
    execFileSync(bin, ['stage', join(plugins, name)], { env, encoding: 'utf8' }).trim()
  const digest = stage('delivery-checks')
  stage('dependency-inspector')
  await command('ADM', {
    type: 'plugin.install',
    id: 'dev.vibeone.delivery-checks',
    generation: 0,
    digest,
    permissions: ['workspace.read'],
    config: {},
  })

  async function draft(value, design, items = []) {
    const record = await command('PM', {
      type: 'requirement.create',
      items,
      value: { ...value, owner: 'PM' },
    })
    const update = async (role, type, fields = {}) => {
      const next = await command(role, { type, id: record.id, version: record.version, ...fields })
      record.version = next.version
    }
    await update('PM', 'requirement.confirm')
    await update('DEV', 'design.save', { value: design })
    return {
      update,
      task: (title, role, owner, dependencies, criterionIndices) =>
        update('DEV', 'task.save', {
          value: { title, role, owner, dependencies, criterionIndices },
        }),
    }
  }

  const source = await command('PM', {
    type: 'intake.add',
    author: '财务共享组',
    text: '月底需要按结算周期导出所有门店的对账单。目前只能逐店下载，容易漏掉新开门店。',
  })
  await draft(
    {
      title: '按结算周期批量导出门店对账单',
      description: '财务人员选择结算周期后，可一次下载有权访问的门店对账单，并核对导出清单。',
      priority: 2,
      criteria: ['清单只包含当前账号可访问的门店', '无对账数据的门店在清单中标记为空'],
    },
    {
      solution: '按结算周期生成异步导出任务，下载包附带门店清单和每家门店的记录数。',
      validation: '分别用跨店账号、单店账号和当月无流水的门店核对导出结果。',
      risks: '导出期间可能发生权限变化。下载时需再次核对授权范围。',
    },
    [source.id],
  )

  const transfer = await draft(
    {
      title: '工单转派时保留跟进记录',
      description: '客服交班后，接手人可以按时间回看处理过程，识别最近一次转派的原因。',
      priority: 1,
      criteria: ['转派前后的记录按时间排序', '新负责人能看到转派原因和待办事项'],
    },
    {
      solution: '转派时原子写入负责人变化与交接说明，历史记录按工单编号和时间分页查询。',
      validation: '模拟连续转派与重复提交，对比时间线顺序并检查接手人的权限。',
      risks: '历史工单缺少转派说明时，展示“未填写”，不推断交接内容。',
    },
  )
  await transfer.task('保存转派原因与待办事项', 'backend', 'DEV', [], [1])
  await transfer.task('在工单时间线中展示交接记录', 'frontend', 'DEV', ['T-1'], [0, 1])
  await transfer.update('DEV', 'review.submit')

  const alerts = await draft(
    {
      title: '发布失败时提醒当班运维人员',
      description:
        '发布失败后，在值班工作台展示对应服务、失败阶段和回退入口。同一次发布的重复失败事件合并展示。',
      priority: 1,
      criteria: ['按发布编号去重，重复失败只保留一条提醒', '提醒可定位到对应服务和回退记录'],
    },
    {
      solution: '用发布编号关联失败事件，工作台按值班服务过滤提醒并提供发布记录链接。',
      validation: '在演示环境重复投递同一发布编号，对比提醒数量和链接目标。',
      risks: '值班表缺少负责人时保留未认领提醒，避免静默丢失。',
    },
  )
  await alerts.task('按发布编号归并失败事件', 'backend', 'DEV', [], [0])
  await alerts.task('在值班工作台展示提醒和回退入口', 'frontend', 'DEV', ['T-1'], [1])
  await alerts.task('演练重复失败和无人值班场景', 'sre', 'OPS', ['T-2'], [0, 1])
  await alerts.update('DEV', 'review.submit')
  await alerts.update('QA', 'review.decide', {
    outcome: 'approve',
    reason: '去重规则和回退入口已明确，同意进入开发。',
  })
  await alerts.update('DEV', 'task.move', {
    taskId: 'T-1',
    status: 'done',
    evidence: '模拟记录中，同一发布编号的三次失败事件归并为一条提醒。',
  })
  await alerts.update('DEV', 'task.move', { taskId: 'T-2', status: 'doing' })

  await command('PM', {
    type: 'intake.add',
    author: '客户成功组',
    text: '每周例会前要逐条核对延期需求。能否按负责人汇总逾期事项，并把预计交付日期列在一起？',
  })
}

async function demo(lab) {
  signal.throwIfAborted()
  await populate(lab)
  const file = join(dirname(lab.env.VIBEONE_CONFIG), 'access-keys.txt')
  const rows = Object.entries(lab.keys).map(([label, token]) => label + '\t' + token)
  writeFileSync(file, rows.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
  chmodSync(file, 0o600)
  console.log('工作台 ' + lab.origin + '/')
  console.log('临时密钥文件 ' + file)

  // A dead API must not strand the temporary database when the terminal stays open.
  while (!signal.aborted) {
    await delay(5000, undefined, { signal })
    const ready = await fetch(lab.origin + '/readyz', {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    })
    await ready.body?.cancel()
    if (!ready.ok) throw new Error('演示服务已停止响应')
  }
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
try {
  if (!existsSync(new URL('./dist/index.html', import.meta.url)))
    throw new Error('请先运行 npm run build:cluster')
  if (!process.env.PG_BIN) {
    const candidates = [
      ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
      '/opt/homebrew/opt/postgresql@16/bin',
      '/usr/local/opt/postgresql@16/bin',
      '/usr/lib/postgresql/16/bin',
    ]
    const bin = candidates.find((dir) =>
      ['initdb', 'pg_ctl'].every((name) => existsSync(join(dir, name))),
    )
    if (!bin) throw new Error('请将 PG_BIN 设置为 PostgreSQL 的 bin 目录')
    process.env.PG_BIN = bin
  }
  // The private socket directory is unique to this invocation.
  delete process.env.PGPORT
  await withLab(demo)
} catch (error) {
  if (!signal.aborted) {
    console.error(error.message)
    process.exitCode = 1
  }
} finally {
  process.off('SIGINT', stop)
  process.off('SIGTERM', stop)
}
