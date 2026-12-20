import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import {
  ArrowUpRight,
  Download,
  ChartColumn,
  Activity,
  Box,
  Bot,
  ChevronRight,
  CircleDot,
  GitPullRequest,
  FolderPlus,
  ListChecks,
  ShieldCheck,
  Inbox as Mail,
  MessageSquare,
  Plug,
  Radio,
  Rocket,
  Server,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import { allowed, isActive, type Delivery, type Run } from '../../../packages/contracts/model.ts'
import type { Detail, Integration, RunSummary } from '../../../packages/contracts/views.ts'
import { useApp, useEndpoint, usePage, request } from './api.ts'
import type { UsageReport, UsageWindow } from '../../../packages/contracts/usage.ts'
import { AuditPanel } from './audit-panel.tsx'
import { FlowPage } from './flow-page.tsx'
import { Usage } from './usage-view.tsx'
import { JiraCheck } from './jira-check.tsx'
import { WecomNotice } from './wecom-view.tsx'
import { Readiness } from './readiness-view.tsx'
import type { ReadinessReport } from '../../../packages/contracts/readiness.ts'
import { useHandover, WorkHandoverButton } from './ownership.tsx'
import { DirectoryView } from './members.tsx'
import type { DirectoryList, Issued } from '../../../packages/contracts/members.ts'
import { RunCapacity } from './runner-policy.tsx'
import type { WorkerReport } from '../../../packages/contracts/worker-setup.ts'
import { WorkerSetup } from './worker-setup.tsx'
import { actionText, age, releaseText, roleText, when } from './labels.ts'
import {
  Form,
  MemberName,
  Modal,
  PageShell,
  Pager,
  Priority,
  SearchBox,
  Status,
  Waiting,
  Empty,
  type Close,
} from './ui.tsx'
import { Entries, Toolbar } from './collection.tsx'
import { Timeline } from './work.tsx'
import { Evidence, RunLine } from './agents.tsx'
import { Inbox } from './inbox.tsx'
import { TopologyView } from './topology-view.tsx'
import { Incidents, Resources } from './operations.tsx'

function ProjectQueue({ review = false }: { review?: boolean }) {
  const { ws, go } = useApp()
  const [q, search] = useState('')
  const rows = usePage('requirement', review ? 'reviews' : 'releases', q)
  return (
    <PageShell
      subtitle={
        review
          ? '仅列出你有权批准的方案、代码、验收和变更申请。'
          : '通过验收的需求及历史发布计划。创建、审批、下发与回执单独留痕。'
      }
      action={
        !review &&
        allowed(ws.member, 'product') && (
          <button className="outline" onClick={() => go('flow')}>
            <ChartColumn size={16} />
            交付度量
          </button>
        )
      }
    >
      <Toolbar query={q} search={search}>
        <small>{rows.data?.total ?? '–'} 项需求</small>
      </Toolbar>
      <Entries query={rows} empty={review ? '暂无待你评审的需求。' : '暂无发布记录。'}>
        {(r) => {
          const deploy = !review || r.stage === 'release' || r.stage === 'observation'
          const Label = deploy ? Rocket : GitPullRequest
          const environment = ws.environments.find((e) => e.id === r.release?.environment)
          return (
            <button
              key={r.id}
              className="wide-row record queue-line"
              onClick={() =>
                go(
                  'work',
                  r.id,
                  deploy ? 'delivery' : r.stage === 'acceptance' ? 'overview' : 'design',
                )
              }
            >
              <Label size={17} />
              <code>{r.id}</code>
              <div className="grow">
                <strong>{r.title}</strong>
                <div className="clusters muted">
                  <Priority level={r.priority} />
                  <MemberName id={r.owner} />
                  {r.release && deploy && (
                    <span>
                      {environment?.name ?? r.release.environment} · {r.release.artifact}
                    </span>
                  )}
                </div>
              </div>
              <Status stage={r.stage} />
              {r.release && deploy && <span className="badge">{releaseText[r.release.state]}</span>}
              <time>{age(r.updatedAt)}</time>
              <ChevronRight size={16} />
            </button>
          )
        }}
      </Entries>
    </PageShell>
  )
}
function Inspect({ selected, close }: Close & { selected: RunSummary }) {
  const { go } = useApp()
  const run = useEndpoint<Run>('/runs/' + selected.id, isActive(selected) ? 2200 : undefined)
  const info = useEndpoint<Detail>('/requirements/' + selected.requirement)
  return (
    <Modal wide close={close} title={roleText[selected.role] + ' · ' + selected.requirement}>
      <button className="wide-row" onClick={() => go('work', selected.requirement, 'agents')}>
        {info.data?.item.title ?? '查看对应需求'}
        <ArrowUpRight size={15} />
      </button>
      {run.data && info.data ? (
        <>
          <div className="wide-row">
            <RunLine run={run.data} />
          </div>
          <Evidence run={run.data} data={info.data} />
        </>
      ) : (
        <Waiting
          error={run.error ?? info.error}
          retry={() => {
            void run.refetch()
            void info.refetch()
          }}
        />
      )}
    </Modal>
  )
}
function Dependencies() {
  const { ws, go, current, workspaceStale } = useApp()
  return (
    <PageShell
      subtitle="按已配置的依赖关系查看上下游、责任人和发布范围。"
      action={
        <button className="outline" onClick={() => go('resources')}>
          返回资源目录
        </button>
      }
    >
      <TopologyView
        id={current.id}
        resources={ws.resources}
        environments={ws.environments}
        stale={workspaceStale}
        configure={allowed(ws.member, 'admin')}
        visit={(page, id) => (page === 'work' ? go('work', id, 'delivery') : go(page, id))}
      />
    </PageShell>
  )
}
function UsagePage() {
  const { ws, go } = useApp()
  const [days, change] = useState<UsageWindow>(30)
  const admin = allowed(ws.member, 'admin')
  const report = useEndpoint<UsageReport>(admin ? '/usage?days=' + days : '')
  return (
    <PageShell
      subtitle="按项目查看角色启动记录与官方 SDK 已上报的用量。"
      action={
        <button className="outline" onClick={() => go('runs')}>
          返回执行
        </button>
      }
    >
      {admin ? (
        <Usage
          key={ws.project.id}
          days={days}
          change={change}
          data={report.data}
          loading={report.isFetching}
          failed={!!report.error}
          reload={() => void report.refetch()}
        />
      ) : (
        <Empty>仅管理员可以查看 AI 用量。</Empty>
      )}
    </PageShell>
  )
}
function WorkerPage() {
  const { ws, go, workspaceStale } = useApp()
  const admin = allowed(ws.member, 'admin')
  const report = useEndpoint<WorkerReport>(admin ? '/worker-setup' : '', 30_000)
  const data = report.data
  const policy =
    data &&
    [
      data.project,
      data.origin,
      data.demo,
      data.configured,
      data.readOnly,
      ...data.engines.map((e) => e.allowed),
    ].join('|')
  return (
    <PageShell
      subtitle="核对项目授权与任务回执，为隔离主机准备接入文件。"
      action={
        <button className="outline" onClick={() => go('runs')}>
          返回执行
        </button>
      }
    >
      {admin ? (
        <WorkerSetup
          key={policy}
          data={data}
          loading={report.isFetching}
          failed={!!report.error || workspaceStale}
          reload={() => void report.refetch()}
          configure={() => go('connections')}
          visit={(id) => go('work', id, 'agents')}
        />
      ) : (
        <Empty>仅管理员可以接入项目执行器。</Empty>
      )}
    </PageShell>
  )
}
function Runs() {
  const { ws, go } = useApp()
  const [q, search] = useState(''),
    [scope, set] = useState('all'),
    [picked, select] = useState<RunSummary>()
  const list = usePage('run', scope, q)
  return (
    <PageShell
      subtitle="从需求的 AI 协作页发起执行。在此查看结果、步骤和取消状态。"
      action={
        allowed(ws.member, 'admin') && (
          <div className="row worker-actions">
            <button className="outline" onClick={() => go('worker')}>
              <Server size={16} />
              执行器接入
            </button>
            <button className="outline" onClick={() => go('usage')}>
              <ChartColumn size={16} />
              AI 用量
            </button>
          </div>
        )
      }
    >
      <RunCapacity data={ws.capacity} />
      {!ws.available.length && (
        <div className="note">
          项目暂无在线执行器。
          <button className="link" onClick={() => go('integrations')}>
            查看官方 SDK 连接状态
            <ChevronRight size={13} />
          </button>
        </div>
      )}
      <Toolbar
        query={q}
        search={search}
        placeholder="搜索需求编号、角色标识或引擎"
        scope={scope}
        change={set}
        filters={{ all: '全部', active: '执行中', failed: '失败' }}
      />
      <Entries query={list} empty="没有匹配的执行记录。">
        {(run) => (
          <button key={run.id} className="wide-row" onClick={() => select(run)}>
            <code>{run.requirement}</code>
            <RunLine run={run} />
            <ChevronRight size={15} />
          </button>
        )}
      </Entries>
      {picked && (
        <Inspect
          selected={list.data?.items.find((r) => r.id === picked.id) ?? picked}
          close={() => select(undefined)}
        />
      )}
    </PageShell>
  )
}
const statusText: Record<Integration['status'], string> = {
  disabled: '未配置',
  restricted: '项目未开放',
  configured: '已配置',
  connected: '已连接',
  failed: '异常',
  starting: '连接中',
  disconnected: '未连接',
}
const kinds: Record<Integration['kind'], LucideIcon> = {
  issue: Mail,
  chat: MessageSquare,
  event: Webhook,
  build: Box,
  metric: Activity,
  alert: Radio,
  engine: Bot,
  plugin: Plug,
  draft: Server,
}
const messageStatus: Record<Delivery['status'], string> = {
  queued: '排队中',
  sending: '发送中',
  delivered: '已投递',
  failed: '投递失败',
}
function Outbox() {
  const { ws, url, refresh } = useApp(),
    [failed, choose] = useState<Delivery>()
  const list = usePage('delivery')
  return (
    <>
      <h2>插件事件投递</h2>
      <Entries query={list} empty="还没有待投递或已投递的事件。">
        {(d) => (
          <div className="record" key={d.id}>
            <div className="clusters">
              <code>{d.subscription}</code>
              <strong>{actionText(d.event)}</strong>
              <span className="grow" />
              <span
                className={
                  'badge ' +
                  (d.status === 'failed' ? 'bad' : d.status === 'delivered' ? 'good' : '')
                }
              >
                {messageStatus[d.status]}
              </span>
              {d.status === 'failed' && allowed(ws.member, 'admin') && (
                <button className="outline small" onClick={() => choose(d)}>
                  重新投递
                </button>
              )}
            </div>
            <p className="muted">
              {when(d.createdAt)} · 已尝试 {d.attempts} 次 · #{d.event.seq} {d.message ?? ''}
            </p>
          </div>
        )}
      </Entries>
      {failed && (
        <Form
          title="重新投递插件事件"
          submit="确认重试"
          close={() => choose(undefined)}
          send={async () => {
            await request(url + '/deliveries/' + failed.id + '/retry', {})
            await refresh()
          }}
        >
          <p>
            使用同一事件编号向 {failed.subscription} 重新投递 #{failed.event.seq}
            ，请确认接收端会去重。
          </p>
        </Form>
      )}
    </>
  )
}
function SetupContent() {
  const ui = useQuery({
    queryKey: ['setup-view'],
    queryFn: async () => await import('./setup-view.tsx'),
    staleTime: Infinity,
  })
  if (!ui.data)
    return (
      <Waiting
        error={ui.error ? new Error('向导加载失败，请重新加载页面。') : undefined}
        retry={() => location.reload()}
      />
    )
  const { InstanceSetup } = ui.data
  return <InstanceSetup />
}

function SetupEntry() {
  const [visible, open] = useState(false)
  return (
    <>
      <button type="button" className="outline" onClick={() => open(true)}>
        <FolderPlus size={15} />
        新实例向导
      </button>
      {visible && (
        <Modal title="新实例向导" wide close={() => open(false)}>
          <SetupContent />
        </Modal>
      )}
    </>
  )
}

function Members() {
  const { ws, url, demo, refresh, notify } = useApp()
  const allowedHere = allowed(ws.member, 'admin')
  const list = useEndpoint<DirectoryList>(allowedHere ? '/members' : '', 15000)
  const [identity, open] = useState(false)
  const handover = useHandover()
  const show = allowedHere && identity && !!list.data
  const code = useQuery({
    queryKey: ['identity-view'],
    queryFn: () => import('./identity-view.tsx'),
    enabled: show,
    staleTime: Infinity,
  })
  return (
    <PageShell
      subtitle="管理本项目的邀请和权限。企业账号由身份管理员维护。"
      action={
        allowedHere && (
          <button
            className="outline"
            disabled={!list.data || !!list.error}
            onClick={() => open(true)}
          >
            <ShieldCheck size={15} />
            企业登录
          </button>
        )
      }
    >
      {handover.dialog}
      {show && list.data && (
        <Modal title="企业登录" wide close={() => open(false)}>
          {code.data ? (
            <code.data.IdentityView
              key={ws.project.id}
              project={ws.project.id}
              items={list.data.items}
              stale={!!list.error}
              origin={location.origin}
              serving={list.data.items.some((i) => i.source === 'enterprise')}
              close={() => open(false)}
            />
          ) : (
            <Waiting
              error={code.error ? new Error('登录方案加载失败，请重新加载页面。') : undefined}
              retry={() => location.reload()}
            />
          )}
        </Modal>
      )}
      {!allowedHere ? (
        <Empty>仅管理员可以管理项目成员。</Empty>
      ) : !list.data ? (
        <Waiting retry={list.refetch} error={list.error} />
      ) : (
        <DirectoryView
          {...list.data}
          handover={({ id, name }) => (
            <WorkHandoverButton
              compact
              label={'查看' + name + '的交接工作'}
              open={() => handover.open({ member: id, name })}
            />
          )}
          Modal={Modal}
          hint={
            demo
              ? '演示项目只读。请在独立实例中邀请团队成员。'
              : !list.data.enabled
                ? '本项目未开放本地邀请。由部署人员维护登录策略。'
                : list.error
                  ? '刷新失败，当前为上一次读取的成员。'
                  : undefined
          }
          submit={async ({ action, member, request: nonce, roles, name }) => {
            const payload =
              action === 'invite'
                ? { action, request: nonce, roles, name }
                : {
                    action,
                    id: member?.id,
                    version: member?.version,
                    roles: action === 'disable' ? undefined : roles,
                  }
            try {
              const result = await request<Issued>(url + '/members', payload)
              if (!result.code) notify(action === 'disable' ? '成员已停用' : '权限已更新')
              return result
            } finally {
              void refresh()
            }
          }}
        />
      )}
    </PageShell>
  )
}
function ReadinessPage() {
  const { ws, go } = useApp()
  const admin = allowed(ws.member, 'admin')
  const report = useEndpoint<ReadinessReport>(admin ? '/readiness' : '')
  return (
    <PageShell
      subtitle="核对当前项目配置与已有记录。自检不会调用外部服务或启动 AI 任务。"
      action={
        <button className="outline" onClick={() => go('integrations')}>
          返回集成
        </button>
      }
    >
      {admin ? (
        <Readiness
          key={ws.project.id}
          data={report.data}
          failed={!!report.error}
          loading={report.isFetching}
          reload={() => void report.refetch()}
          visit={go}
        />
      ) : (
        <Empty>仅管理员可以查看交付自检。</Empty>
      )}
    </PageShell>
  )
}
function InstallPage() {
  const { ws, go } = useApp()
  const admin = allowed(ws.member, 'admin')
  const ui = useQuery({
    queryKey: ['install-view'],
    queryFn: () => import('./install-view.tsx'),
    enabled: admin,
    staleTime: Infinity,
  })
  return (
    <PageShell
      subtitle="准备企业私有部署参数。团队与身份设置请使用新实例向导。"
      action={
        <button className="outline" onClick={() => go('integrations')}>
          返回集成
        </button>
      }
    >
      {!admin ? (
        <Empty>仅管理员可以准备部署文件。</Empty>
      ) : !ui.data ? (
        <Waiting
          error={ui.error ? new Error('安装向导加载失败，请刷新后重试。') : undefined}
          retry={() => location.reload()}
        />
      ) : (
        <ui.data.InstallPlanner key={ws.project.id} />
      )}
    </PageShell>
  )
}
function ConfigPage() {
  const { ws, go } = useApp()
  const admin = allowed(ws.member, 'admin')
  const ui = useQuery({
    queryKey: ['connections-view'],
    queryFn: () => import('./connections.tsx'),
    enabled: admin,
    staleTime: Infinity,
  })
  return (
    <PageShell
      subtitle="准备接入方案并核对变更。由部署主机保管凭据、启用配置。"
      action={
        <button className="outline" onClick={() => go('integrations')}>
          返回集成
        </button>
      }
    >
      {!admin ? (
        <Empty>仅管理员可以配置接入。</Empty>
      ) : !ui.data ? (
        <Waiting
          error={ui.error ? new Error('接入配置加载失败，请刷新后重试。') : undefined}
          retry={() => location.reload()}
        />
      ) : (
        <ui.data.Connections />
      )}
    </PageShell>
  )
}
function Integrations() {
  const { ws, demo, go } = useApp()
  const sections: [string, Integration['kind'][]][] = [
    ['代码与角色执行', ['engine']],
    ['需求入口与整理', ['issue', 'event', 'chat', 'draft']],
    ['构建、监控与插件', ['build', 'metric', 'alert', 'plugin']],
  ]
  const hasPlugins = ws.integrations.some((i) => i.kind === 'plugin')
  return (
    <PageShell
      action={
        allowed(ws.member, 'admin') && (
          <div className="integration-actions">
            <button className="outline" onClick={() => go('readiness')}>
              <ListChecks size={15} />
              交付自检
            </button>
            <SetupEntry />
            <button className="primary" onClick={() => go('connections')}>
              <Plug size={15} />
              配置接入
            </button>
          </div>
        )
      }
      subtitle="连接由企业管理员在实例配置中维护。此页展示当前项目的状态，不显示访问凭据。"
    >
      {demo && (
        <p className="note info">
          本机演示仅连接本服务的健康端点。消息样例、人员和发布演练均使用独立的演示数据。
        </p>
      )}
      {allowed(ws.member, 'admin') && (
        <button type="button" className="wide-row" onClick={() => go('install')}>
          <Server size={18} />
          <span className="grow">
            <strong>安装 VibeOne</strong>
            <p className="muted">在本机准备 Compose、Helm 或 Linux 主机部署文件。</p>
          </span>
          <ChevronRight size={16} />
        </button>
      )}
      {sections.map(([name, types]) => (
        <section key={name} className="integration">
          <h2>{name}</h2>
          {ws.integrations
            .filter((i) => types.includes(i.kind))
            .map((i) => {
              const Icon = kinds[i.kind]
              return (
                <div className="wide-row" key={i.id}>
                  <Icon size={18} />
                  <div className="grow">
                    <strong>{i.name}</strong>
                    <div className="muted">{i.description}</div>
                    {i.wecomCheck && <WecomNotice check={i.wecomCheck} />}
                  </div>
                  <span
                    className={
                      'badge ' +
                      (i.status === 'connected'
                        ? 'good'
                        : i.status === 'configured'
                          ? 'blue'
                          : i.status === 'failed'
                            ? 'bad'
                            : '')
                    }
                  >
                    <CircleDot size={13} />
                    {statusText[i.status]}
                  </span>
                  {i.id === 'jira' && i.status === 'configured' && allowed(ws.member, 'admin') && (
                    <JiraCheck project={ws.project.id} />
                  )}
                </div>
              )
            })}
          {types.includes('engine') && (
            <div className="muted">
              执行器需要项目专用凭据、隔离的仓库检出和对应供应商的 API 密钥。启动{' '}
              <code>npm run worker</code> 后根据心跳更新连接。
            </div>
          )}
        </section>
      ))}
      {hasPlugins ? (
        <Outbox />
      ) : (
        <p className="note list-actions">
          扩展订阅使用签名 CloudEvents 1.0。管理员可按事件类别配置 HTTPS 接收端。
        </p>
      )}
    </PageShell>
  )
}
function Audit() {
  const { ws, go, url, sessionRevision } = useApp()
  const [open, change] = useState(false)
  const admin = allowed(ws.member, 'admin')
  const [q, search] = useState('')
  const list = usePage('audit', 'all', q)
  return (
    <PageShell
      subtitle="按最新事件排序，关联人员、对象、操作标识和证据。"
      action={
        admin && (
          <button
            type="button"
            aria-expanded={open}
            className="outline"
            onClick={() => change(!open)}
          >
            <Download size={15} />
            {open ? '收起导出' : '导出记录'}
          </button>
        )
      }
    >
      {open && admin && (
        <AuditPanel
          project={ws.project.id}
          key={url + sessionRevision}
          load={(params) => request(url + '/audit-export?' + params)}
          collect={() => go('connections', 'audit')}
        />
      )}
      <div className="toolbar">
        <small>{list.data?.total ?? '–'} 条记录</small>
        <span className="grow" />
        <SearchBox value={q} change={search} placeholder="搜索成员、操作标识、编号或内容" />
      </div>
      {!list.data ? (
        <Waiting error={list.error} retry={list.refetch} />
      ) : !list.data.total ? (
        <Empty>没有匹配的记录。</Empty>
      ) : (
        <>
          <Timeline entries={list.data.items} showLinks />
          <Pager page={list.data} jump={list.jump} />
        </>
      )}
    </PageShell>
  )
}
export function Destination() {
  switch (useApp().current.view) {
    case 'inbox':
      return <Inbox />
    case 'reviews':
      return <ProjectQueue review />
    case 'releases':
      return <ProjectQueue />
    case 'worker':
      return <WorkerPage />
    case 'flow':
      return <FlowPage />
    case 'usage':
      return <UsagePage />
    case 'runs':
      return <Runs />
    case 'topology':
      return <Dependencies />
    case 'resources':
      return <Resources />
    case 'incidents':
      return <Incidents />
    case 'readiness':
      return <ReadinessPage />
    case 'install':
      return <InstallPage />
    case 'connections':
      return <ConfigPage />
    case 'members':
      return <Members />
    case 'integrations':
      return <Integrations />
    case 'audit':
      return <Audit />
  }
}
