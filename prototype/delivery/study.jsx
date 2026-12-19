import { InstallPlanner } from '../../apps/web/src/install-view.tsx'
import { HostStudy } from './host-study.tsx'
import { HandoverStudy } from './handover-study.tsx'
import { SwitchStudy } from './switch-study.jsx'
import { IncidentStudy } from './incident-study.jsx'
import { ClaimStudy } from './claim-study.tsx'
import { Installer } from './install-study.tsx'
import { WorkerSetupStudy } from './worker-setup-study.jsx'
import { AuditStudy } from './audit-study.jsx'
import { NotificationsStudy } from './notifications-study.jsx'
import { IterationStudy } from './iteration-study.jsx'
import { TopologyStudy } from './topology-study.jsx'
import { IdentityStudy } from './identity-study.jsx'
import { LoadingStudy } from './loading-study.jsx'
import { FlowStudy } from './flow-study.jsx'
import { UsageStudy } from './usage-study.jsx'
import { ReadinessStudy } from './readiness-study.jsx'
import { MonitorStudy } from './monitor-study.jsx'
import { CriteriaStudy } from './criteria-study.jsx'
import { ReworkStudy } from './rework-study.jsx'
import { ReviewerStudy } from './reviewer-study.jsx'
import { WorkloadStudy } from './workload-study.jsx'
import { DependencyStudy } from './dependency-study.jsx'
import { WithdrawalStudy } from './withdrawal-study.jsx'
import { OwnershipStudy } from './ownership-study.jsx'
import { TicketStudy } from './ticket-study.jsx'
import { ExcerptStudy } from './excerpt-study.jsx'
import { IntakeStudy } from './intake-study.jsx'
import { JiraStudy } from './jira-study.jsx'
import { WecomStudy } from './wecom-study.jsx'
import { RepliesStudy } from './replies-study.jsx'
import { FeishuStudy } from './feishu-study.jsx'
import { FeedbackStudy } from './feedback-study.jsx'
import { ProjectStudy } from './project-study.jsx'
import { WindowStudy } from './prometheus-window-study.jsx'
import { CapacityStudy } from './node-capacity-study.jsx'
import { GatewayPrefixStudy } from './gateway-prefix-study.jsx'
import { GatewayBudgetStudy } from './gateway-budget-study.jsx'
import { ContainerStudy } from './container-study.jsx'
import { BusinessStudy, UpgradeStudy } from './business-study.jsx'
import { ReceiverStudy } from './receiver-study.jsx'
import { ConnectionStudy } from './connection-study.jsx'
import { RuntimeStudy } from './runtime-study.jsx'
import { MembersStudy } from './members-study.jsx'
import { ImageStudy } from './image-study.jsx'
import { RunnerStudy } from './runner-study.jsx'
import { useVisibleTab } from '../../apps/web/src/visible-tab.ts'
import { PromotionStudy } from './promotion-study.jsx'
import { FollowStudy } from './follow-study.jsx'
import { ClarifyStudy } from './clarify-study.jsx'
import { SetupStudy } from './setup-study.jsx'
import { EvidenceStudy } from './evidence-study.jsx'
import { AssignmentStudy } from './assignment.jsx'
import { CompareStudy } from './comparison-study.tsx'
import { ReviewThreadsStudy } from './review-threads-study.jsx'
import { AcceptanceStudy } from './acceptance-study.jsx'
import { ScreenStudy } from './screen-study.jsx'
import { ResponsibilityStudy } from './responsibility.jsx'
import { TelemetryStudy } from './telemetry.jsx'
import { EnvironmentStudy } from './environment.jsx'
import { CheckpointStudy } from './checkpoint.jsx'
import { BuildStudy } from './build-study.jsx'
import { TeamStudy } from './team.jsx'
import { useState, useRef, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Inbox,
  Layers,
  CircleCheckBig,
  Bot,
  Activity,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
  PanelLeft,
  Plus,
  Box,
  Rocket,
  Workflow,
  Settings2,
  Search,
  Sun,
  Moon,
  ScrollText,
  TriangleAlert,
  SquareArrowOutUpRight,
  Star,
  Copy,
  Check,
  Circle,
  CircleDashed,
  GitPullRequest,
  CircleDot,
  ListChecks,
  ChevronLeft,
  ArrowUpRight,
  ArrowRight,
  Plug,
  CircleEllipsis,
  BookOpen,
  ListFilter,
  Sparkles,
  Clock3,
  FileText,
  X,
  Container,
  LayoutGrid,
  Building2,
  MessagesSquare,
  CalendarDays,
  Database,
  Server,
  Send,
  User,
  ShieldCheck,
  Command,
  Menu,
} from 'lucide-react'
import { Brand } from '../../apps/web/src/brand.tsx'
import './workspace.css'
import './source-filter.css'

const navigation = [
  [
    '工作空间',
    [
      ['需求池', Layers],
      ['收件箱', Inbox],
      ['待我评审', CircleCheckBig],
      ['AI 执行', Bot],
    ],
  ],
  [
    '发布与运维',
    [
      ['发布中心', Rocket],
      ['资源目录', Box],
      ['事件响应', Activity],
    ],
  ],
  [
    '项目管理',
    [
      ['集成与插件', Plug],
      ['审计日志', ScrollText],
    ],
  ],
]
const phases = [
  '需求确认',
  '方案设计',
  '方案评审',
  '开发中',
  '代码评审',
  '测试验收',
  '待发布',
  '上线观察',
  '已交付',
]
const tabs = ['概览', '方案与评审', '任务', 'AI 协作', '发布与运维', '动态']
const stages = [0, 1, 1, 2, 1, 1, 4, 4, 4]
const names = ['林知夏', '陈舟', '许言', '苏楠', '周衡', '顾星辰']
const colors = ['#526ab6', '#b97145', '#258375', '#9a5780', '#6b5ca3', '#52708d']
const queue = [
  ['VO-128', '订单中心支持批量导出', 3, 1, 0, '刚刚'],
  ['VO-127', '移动端结算页增加地址校验', 2, 2, 1, '12 分钟'],
  ['VO-126', '商家工作台接入企业单点登录', 4, 1, 2, '26 分钟'],
  ['VO-125', '库存低于阈值时推送补货提醒', 1, 2, 4, '1 小时'],
  ['VO-124', '修复退款后优惠券未返还的问题', 5, 0, 3, '2 小时'],
  ['VO-123', '商品搜索结果支持多维度排序', 0, 2, 0, '昨天'],
  ['VO-122', '统一对账单金额精度', 6, 1, 1, '昨天'],
  ['VO-121', '商品详情页图片加载优化', 7, 2, 5, '周三'],
  ['VO-120', '补充采购单变更历史', 8, 3, 4, '周二'],
]
const tasks = [
  ['定义导出字段与数据权限范围', 0, 'done'],
  ['实现异步导出与分片写入', 1, 'done'],
  ['接入导出入口与进度反馈', 2, 'doing'],
  ['验证大数据量与权限边界', 3, 'open'],
  ['配置导出任务监控与告警', 4, 'open'],
]
const inbox = [
  ['飞书', '运营 · 唐昕', '希望可以导出最近一个月的订单，保留当前筛选条件。'],
  ['钉钉', '财务 · 沈玥', '每天核对一万笔左右，能不能在后台异步导出 Excel？'],
  ['GitHub', 'Issue #237', 'Export job should keep its audit trail.'],
  ['GitLab', 'orders #42', '导出结果需隐藏客户联系方式。'],
  ['Jira', 'SHOP-217 · 叶筱', '导出历史里需要看到任务提交人和创建时间。'],
]
const resources = [
  ['订单生产集群', 'Kubernetes', Container],
  ['订单主库', 'PostgreSQL', Database],
  ['导出服务', 'HTTP', Server],
  ['支付成功率', 'Prometheus', Activity],
  ['订单应用日志', 'Loki', ScrollText],
]
const integrations = [
  ['GitLab Issues', 'Standard Webhooks'],
  ['Jira Cloud', 'SHOP · 已配置'],
  ['飞书', '消息订阅'],
  ['钉钉', 'Stream'],
  ['GitHub', 'Issues'],
  ['火山方舟 / 百炼', '需求整理'],
  ['Codex', '官方 SDK'],
  ['Claude Code', '官方 SDK'],
  ['CloudEvents', '扩展订阅'],
]
const counts = { 待我评审: 2, 收件箱: inbox.length }
function Icon({ icon: Icon, label, onClick, active }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={'icon ' + (active ? 'active' : '')}
      onClick={onClick}
    >
      <Icon size={17} />
    </button>
  )
}
function Avatar({ idx = 0 }) {
  return (
    <span title={names[idx]} className="avatar" style={{ '--avatar': colors[idx] }}>
      {names[idx][0]}
    </span>
  )
}
function Priority({ level }) {
  return (
    <span className={'priority p' + level}>
      <i />
      <i />
      <i /> P{level}
    </span>
  )
}
function Status({ index }) {
  const I = [
    CircleDashed,
    BookOpen,
    CircleEllipsis,
    CircleDot,
    GitPullRequest,
    ShieldCheck,
    Rocket,
    Activity,
    CircleCheckBig,
  ][index]
  return (
    <span className={'status phase-' + index}>
      <I size={14} />
      {phases[index]}
    </span>
  )
}
function Rail({ phase, go }) {
  return (
    <div className="rail">
      {['需求', '设计', '方案评审', '开发', '代码评审', '验收', '发布', '观察'].map((label, i) => (
        <button
          key={label}
          onClick={() => go(stages[i])}
          className={i < phase ? 'past' : i === phase ? 'current' : ''}
        >
          <i>{i < phase ? <Check size={12} strokeWidth={3} /> : i + 1}</i>
          <span className="full-label">{label}</span>
          <span className="short-label">
            {['需求', '设计', '评审', '开发', '审查', '验收', '发布', '观察'][i]}
          </span>
        </button>
      ))}
    </div>
  )
}
function TaskList({ onOpen }) {
  return (
    <>
      <div className="section-title">
        <h3>
          开发任务 <small>2 / 5</small>
        </h3>
        <button className="link" onClick={onOpen}>
          全部任务 <ChevronRight size={14} />
        </button>
      </div>
      <div className="task-list">
        {tasks.map(([name, who, state], i) => (
          <button className={'task ' + state} onClick={onOpen} key={i}>
            {state === 'done' ? (
              <CircleCheckBig size={16} />
            ) : state === 'doing' ? (
              <CircleDot size={16} />
            ) : (
              <Circle size={16} />
            )}
            <span>{name}</span>
            <small>
              {['已完成', '进行中', '待开始'][state === 'done' ? 0 : state === 'doing' ? 1 : 2]}
            </small>
            <Avatar idx={who} />
          </button>
        ))}
      </div>
    </>
  )
}
function Modal({ title, close, children, afterClose, wide = false, busy = false }) {
  const origin = useRef(document.activeElement)
  useEffect(() => () => origin.current?.focus(), [])
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="backdrop" />
        <Dialog.Content
          aria-describedby={undefined}
          className={'dialog' + (wide ? ' dialog-wide' : '')}
          onCloseAutoFocus={(e) => {
            if (afterClose) {
              e.preventDefault()
              ;(afterClose() ?? origin.current)?.focus()
            }
          }}
        >
          <div className="row">
            <Dialog.Title>{title}</Dialog.Title>
            <Icon icon={X} label="关闭" onClick={busy ? undefined : close} />
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
function Study() {
  const [dark, theme] = useState(false),
    [nav, view] = useState('需求池'),
    [list, save] = useState(queue),
    [id, choose] = useState('VO-128'),
    [filter, setFilter] = useState(0),
    [query, search] = useState(''),
    [tab, go] = useState(0),
    [fold, collapse] = useState(false),
    [mobile, show] = useState(false),
    [menu, toggle] = useState(false),
    [modal, open] = useState(''),
    [selected, select] = useState([]),
    [channel, setChannel] = useState(''),
    [messageQuery, filterMessages] = useState(''),
    picker = useRef(null),
    [fav, star] = useState([]),
    [message, notify] = useState('')
  const tabRow = useVisibleTab(tab)
  const matches = inbox
    .map((entry, i) => ({ entry, i }))
    .filter(
      ({ entry }) =>
        (!channel || entry[0] === channel) &&
        entry.join(' ').toLowerCase().includes(messageQuery.toLowerCase().trim()),
    )
  const field = useRef(null),
    [reviews, record] = useState({}),
    [preview, setPreview] = useState(location.hash.slice(1))
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    const hot = (e) => {
      if (e.key === '/' && e.target === document.body) {
        e.preventDefault()
        field.current?.focus()
      }
    }
    document.addEventListener('keydown', hot)
    return () => document.removeEventListener('keydown', hot)
  }, [])
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => notify(''), 2200)
      return () => clearTimeout(t)
    }
  }, [message])
  const shown = list.filter(
    ([key, title, phase, , person]) =>
      (filter === 3
        ? phase < 8 && (person === 0 || key === 'VO-127')
        : filter === 1 || (filter === 0 ? phase < 8 : fav.includes(key))) &&
      (key + ' ' + title).toLowerCase().includes(query.toLowerCase()),
  )
  const row = list.find((r) => r[0] === id)
  const [key, title, phase, priority, owner] = row
  const goTo = (name) => {
    view(name)
    toggle(false)
    show(false)
    go(0)
    search('')
    setFilter(0)
  }
  const openItem = (key, section = 0) => {
    if (nav !== '需求池') goTo('需求池')
    choose(key)
    go(section)
    show(true)
    document.querySelector('.paper')?.scrollTo(0, 0)
  }
  const create = (e) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setFilter(0)
    search('')
    const key = 'VO-' + (120 + list.length)
    save([[key, f.get('title'), 0, 2, 0, '刚刚', f.get('body')], ...list])
    openItem(key)
    open('')
    select([])
  }
  const decide = (e) => {
    e.preventDefault()
    record({ ...reviews, [key]: e.currentTarget.querySelector('textarea').value })
    let back = e.nativeEvent.submitter.value === 'back'
    const next = back ? (phase === 2 ? 1 : 3) : phase + 1
    save(list.map((r) => (r[0] !== key ? r : [key, title, next, priority, owner, '刚刚'])))
    open('')
    notify(back ? '已退回修改' : '已记录意见')
    go(1)
  }
  const railNav = (
    <nav>
      <div className="brand">
        <Brand />
        <Icon
          icon={PanelLeft}
          label="折叠侧栏"
          onClick={() => {
            collapse(!fold)
            toggle(false)
          }}
        />
      </div>
      <button className="project" onClick={() => open('切换项目')}>
        <span className="project-mark">
          <Layers size={17} />
        </span>
        <strong>星云商城</strong>
        <ChevronsUpDown size={15} />
      </button>
      {navigation.map(([group, links]) => (
        <div className="nav-group" key={group}>
          <small>{group}</small>
          {links.map(([name, I]) => (
            <button
              aria-label={name}
              title={name}
              key={name}
              className={
                nav === name || (name === '集成与插件' && nav === '安装 VibeOne') ? 'selected' : ''
              }
              onClick={() => goTo(name)}
            >
              <I size={17} />
              <span>{name}</span>
              {counts[name] && <b>{counts[name]}</b>}
            </button>
          ))}
        </div>
      ))}
      <div className="grow" />
      <div className="identity">
        <Avatar />
        <div>
          <strong>林知夏</strong>
          <small>演示项目</small>
        </div>
        <Icon icon={dark ? Sun : Moon} label="切换主题" onClick={() => theme(!dark)} />
      </div>
    </nav>
  )
  const bar = <Icon icon={Menu} label="导航菜单" onClick={() => toggle(!menu)} />
  return (
    <div
      className={
        'shell' + (fold ? ' fold' : '') + (menu ? ' menu' : '') + (mobile ? ' show-detail' : '')
      }
    >
      {railNav}
      {menu && <button className="scrim" onClick={() => toggle(false)} aria-label="关闭导航" />}
      {nav === '需求池' ? (
        <>
          <section className="queue">
            <div className="queue-head">
              <div className="row">
                <span className="mobile">{bar}</span>
                <h2>需求池</h2>
                <small className="counter">{shown.length}</small>
                <span className="grow" />
                <button className="primary small" onClick={() => open('新建需求')}>
                  <Plus size={15} />
                  新建
                </button>
              </div>
              <div className="search">
                <Search size={15} />
                <input
                  placeholder="搜索标题或编号"
                  value={query}
                  ref={field}
                  onChange={(e) => search(e.target.value)}
                />
                {query ? <Icon label="清空" icon={X} onClick={() => search('')} /> : <kbd>/</kbd>}
              </div>
              <div className="filters">
                {['进行中', '全部', '已关注', '我负责'].map((label, i) => (
                  <button
                    key={label}
                    className={i === filter ? 'selected' : ''}
                    onClick={() => setFilter(i)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="scroll rows">
              {preview === 'loading' ? (
                <p role="status" className="empty">
                  正在加载需求…
                </p>
              ) : preview === 'error' ? (
                <div className="empty">
                  <p>连接暂时中断</p>
                  <button className="outline" onClick={() => setPreview('ready')}>
                    重新加载
                  </button>
                </div>
              ) : shown.length ? (
                shown.map(([k, t, p, v, o, time]) => (
                  <button
                    key={k}
                    className={'item' + (k === id ? ' chosen' : '')}
                    onClick={() => openItem(k, filter === 3 && k === 'VO-127' ? 2 : 0)}
                  >
                    <div>
                      <code>{k}</code>
                      <time>{time}</time>
                    </div>
                    <strong>{t}</strong>
                    <div>
                      <Status index={p} />
                      <Priority level={v} />
                      <span className="grow" />
                      <Avatar idx={o} />
                    </div>
                    {filter === 3 && (
                      <span className="mine-note">
                        {o === 0 ? '需求负责人' : '任务 2 项 · 待开工'}
                      </span>
                    )}
                  </button>
                ))
              ) : (
                <p className="empty">没有匹配的需求</p>
              )}
            </div>
          </section>
          <main className="detail">
            <div className="crumb">
              <span className="mobile">
                <Icon icon={ChevronLeft} label="返回列表" onClick={() => show(false)} />
              </span>
              需求池
              <ChevronRight size={14} />
              <code>{key}</code>
              <Icon
                label="复制编号"
                icon={Copy}
                onClick={() => {
                  navigator.clipboard?.writeText(key)
                  notify('已复制编号')
                }}
              />
              <span className="grow" />
              <Icon
                label="关注"
                active={fav.includes(id)}
                icon={Star}
                onClick={() => star(fav.includes(id) ? fav.filter((x) => x !== id) : [...fav, id])}
              />
              <button className="outline small" onClick={() => open('发起 AI 协作')}>
                <Sparkles size={15} />
                AI 协作
              </button>
            </div>
            <div className="scroll paper">
              <div className="content">
                <div className="heading">
                  <h1>{title}</h1>
                  {phase < 8 && (
                    <button
                      className="primary"
                      onClick={() =>
                        phase === 3
                          ? go(2)
                          : phase >= 6
                            ? go(4)
                            : open(phase === 2 ? '评审方案' : '确认下一步')
                      }
                    >
                      {
                        [
                          '确认需求',
                          '提交方案',
                          '评审方案',
                          '继续开发',
                          '评审代码',
                          '记录验收',
                          '发布计划',
                          '完成观察',
                        ][phase]
                      }
                      <ArrowRight size={15} />
                    </button>
                  )}
                </div>
                <div className="meta">
                  <Status index={phase} />
                  <Priority level={priority} />
                  <span>
                    <Avatar idx={owner} />
                    {names[owner]}
                  </span>
                  <span>
                    <CalendarDays size={15} />
                    12 月 24 日
                  </span>
                </div>
                <Rail phase={phase} go={go} />
                <div className="tabs" ref={tabRow}>
                  {tabs.map((label, i) => (
                    <button
                      key={label}
                      onClick={() => go(i)}
                      className={tab === i ? 'selected' : ''}
                    >
                      {label}
                      {i === 2 && <small className="counter">5</small>}
                    </button>
                  ))}
                </div>
                {tab === 0 ? (
                  <div className="overview">
                    <article>
                      <h3>需求说明</h3>
                      <p>
                        {row[6] ||
                          (key === 'VO-128'
                            ? '运营团队在月末对账时需要逐页下载订单，耗时且容易遗漏。希望支持按当前筛选条件批量导出，并在后台查看导出进度。'
                            : '请结合业务反馈确认范围、影响和上线计划。')}
                      </p>
                      <h3>验收标准</h3>
                      <ul className="criteria">
                        {[
                          '沿用列表筛选条件，单次最多导出 5 万条订单。',
                          '大文件异步生成，完成后可在导出记录中下载。',
                          '敏感字段按角色脱敏，操作写入审计日志。',
                        ].map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                      <div className="separator" />
                      <TaskList onOpen={() => go(2)} />
                    </article>
                    <aside>
                      <h4>协作成员</h4>
                      {['产品负责人', '技术负责人', '前端开发', '测试工程师'].map((s, i) => (
                        <div key={s} className="fact">
                          <small>{s}</small>
                          <span>
                            <Avatar idx={i} />
                            {names[i]}
                          </span>
                        </div>
                      ))}
                      <div className="separator" />
                      <h4>需求来源</h4>
                      <button className="source" onClick={() => open('原始消息')}>
                        <span className="source-mark">
                          <Send size={16} />
                        </span>
                        <span>
                          飞书 · 运营反馈群<small>2 条关联消息</small>
                        </span>
                        <ChevronRight size={14} />
                      </button>
                      <div className="separator" />
                      <h4>最新动态</h4>
                      <div className="history">
                        {[
                          '许言 开始处理前端任务',
                          'Codex 已生成接口文档',
                          '陈舟 完成异步导出任务',
                        ].map((s, i) => (
                          <button key={s} onClick={() => go(5)}>
                            {s}
                            <small>{['刚刚', '26 分钟前', '1 小时前'][i]}</small>
                          </button>
                        ))}
                      </div>
                    </aside>
                  </div>
                ) : (
                  <article className="subpage">
                    <h2>{tabs[tab]}</h2>
                    {tab === 1 ? (
                      <>
                        <h3>方案 v2 · 异步导出与权限校验</h3>
                        <p>
                          复用异步任务队列，在创建任务和下载文件时分别校验权限。按 1,000
                          条分片，失败后可重试。
                        </p>
                        <h3>验证记录</h3>
                        <p>完成列表、空数据和下载失效状态的原型走查。</p>
                        {reviews[key] && (
                          <>
                            <h3>最近评审意见</h3>
                            <p>{reviews[key]}</p>
                          </>
                        )}
                        <button className="outline" onClick={() => open('原始消息')}>
                          查看来源
                        </button>
                      </>
                    ) : tab === 2 ? (
                      <TaskList onOpen={() => open('任务依赖')} />
                    ) : tab === 3 ? (
                      <>
                        <p>架构师 · Codex · 已完成</p>
                        <button className="outline" onClick={() => open('发起 AI 协作')}>
                          发起 AI 协作
                        </button>
                      </>
                    ) : tab === 4 ? (
                      <>
                        <div className="wide-row">
                          <Rocket size={18} />
                          预发环境 · order-api:v2.6.1
                          <span className="grow" />
                          <small>已通过审批</small>
                        </div>
                        <p>失败时回退到 v2.6.0，核对接口可用性与订单导出错误率。</p>
                        <button className="outline" onClick={() => open('核对发布目标')}>
                          查看发布计划
                        </button>
                      </>
                    ) : (
                      <p>
                        林知夏 创建需求
                        <br />
                        陈舟 递交设计与验证记录
                        <br />
                        苏楠 评审通过
                      </p>
                    )}
                  </article>
                )}
              </div>
            </div>
          </main>
        </>
      ) : (
        <main className="destination scroll">
          <div className="crumb">
            <span className="mobile">{bar}</span>星云商城
            <ChevronRight size={14} />
            {nav}
          </div>
          <div className="content">
            <div className="heading">
              <h1>{nav}</h1>
              {nav === '安装 VibeOne' && (
                <button className="outline" onClick={() => goTo('集成与插件')}>
                  返回集成
                </button>
              )}
              {nav === '收件箱' && (
                <button
                  disabled={!selected.length}
                  className="primary"
                  onClick={() => open('整理为需求')}
                >
                  整理为需求 ({selected.length})
                </button>
              )}
            </div>
            {nav === '集成与插件' && (
              <button type="button" className="wide-row" onClick={() => goTo('安装 VibeOne')}>
                <Server size={18} />
                <span className="grow">
                  <strong>安装 VibeOne</strong>
                  <p className="muted">在本机准备 Compose、Helm 或 Linux 主机部署文件。</p>
                </span>
                <ChevronRight size={16} />
              </button>
            )}
            {nav === '安装 VibeOne' ? (
              <InstallPlanner />
            ) : nav === '收件箱' ? (
              <>
                <div className="source-study">
                  <select
                    aria-label="收件来源"
                    className={'source-select' + (channel ? ' active' : '')}
                    value={channel}
                    onChange={(e) => setChannel(e.target.value)}
                    ref={picker}
                  >
                    <option value="">全部来源</option>
                    {['飞书', '钉钉', 'Jira', 'GitHub', 'GitLab', '工单', '手动', '运维反馈'].map(
                      (x) => (
                        <option key={x}>{x}</option>
                      ),
                    )}
                  </select>
                  <label className="search">
                    <Search size={15} />
                    <input
                      value={messageQuery}
                      onChange={(e) => filterMessages(e.target.value)}
                      placeholder="搜索消息、发件人或来源"
                    />
                  </label>
                </div>
                {!matches.length && (
                  <div className="empty">
                    <p>没有匹配的收件。</p>
                    <button
                      className="link"
                      onClick={() => {
                        setChannel('')
                        filterMessages('')
                        picker.current?.focus()
                      }}
                    >
                      清除筛选
                    </button>
                  </div>
                )}
                {matches.map(({ entry: [src, who, text], i }) => (
                  <label className="wide-row" key={i}>
                    <input
                      type="checkbox"
                      checked={selected.includes(i)}
                      onChange={(e) =>
                        select(
                          e.target.checked ? [...selected, i] : selected.filter((x) => x !== i),
                        )
                      }
                    />
                    <span>
                      <strong>
                        {src} · {who}
                      </strong>
                      <p>{text}</p>
                    </span>
                  </label>
                ))}
              </>
            ) : nav === '事件响应' ? (
              <button className="wide-row" onClick={() => openItem('VO-121', 4)}>
                <TriangleAlert size={18} />
                商品图加载超时
                <span className="grow" />
                VO-121 · 待处理
              </button>
            ) : nav === '资源目录' || nav === '集成与插件' ? (
              (nav === '资源目录' ? resources : integrations).map(([name, kind, I = Plug]) => (
                <div key={name} className="wide-row">
                  <I size={20} />
                  {name}
                  <span className="grow" />
                  {kind}
                </div>
              ))
            ) : (
              list
                .filter((r) =>
                  nav === '待我评审'
                    ? [2, 4].includes(r[2])
                    : nav === '发布中心'
                      ? r[2] >= 6
                      : true,
                )
                .map(([k, t, p]) => (
                  <button
                    className="wide-row"
                    key={k}
                    onClick={() =>
                      openItem(
                        k,
                        nav === '待我评审' ? 1 : nav === 'AI 执行' ? 3 : nav === '审计日志' ? 5 : 4,
                      )
                    }
                  >
                    <code>{k}</code>
                    {t}
                    <span className="grow" />
                    <Status index={p} />
                    <ChevronRight size={16} />
                  </button>
                ))
            )}
          </div>
        </main>
      )}
      {modal && (
        <Modal title={modal} close={() => open('')}>
          {['整理为需求', '新建需求'].includes(modal) ? (
            <form onSubmit={create}>
              <label>
                需求标题
                <input autoFocus required name="title" placeholder="描述希望解决的问题" />
              </label>
              <label>
                原始背景
                <textarea
                  name="body"
                  rows={4}
                  defaultValue={selected.map((i) => inbox[i][2]).join('\n')}
                />
              </label>
              <label>
                验收标准
                <textarea required rows={2} />
              </label>
              <button className="primary">创建需求</button>
            </form>
          ) : modal === '核对发布目标' ? (
            <>
              <p>
                预发环境 · order-api:v2.6.1
                <br />
                回退版本 · v2.6.0
                <br />
                观察项 · 接口可用性、订单导出错误率
              </p>
              <button className="primary" disabled>
                仅预览，未配置流水线
              </button>
            </>
          ) : modal === '原始消息' ? (
            inbox.slice(0, 2).map(([src, who, text]) => (
              <p key={who}>
                {src} · {who}
                <br />
                {text}
              </p>
            ))
          ) : modal === '任务依赖' ? (
            <p>接口开发 → 前端联调 → 权限验证 → 上线观察</p>
          ) : modal === '切换项目' ? (
            <button className="wide-row" onClick={() => open('')}>
              星云商城
              <Check size={15} />
            </button>
          ) : modal === '发起 AI 协作' ? (
            <>
              <label>
                协作角色
                <select>
                  <option>前端开发</option>
                  <option>架构师</option>
                  <option>评审工程师</option>
                </select>
              </label>
              <label>
                执行引擎
                <select>
                  <option>Codex</option>
                  <option>Claude Code</option>
                </select>
              </label>
              <p>仅在 {key} 独立工作区内处理已选任务。评审和运维角色只读。</p>
              <button className="primary" disabled>
                原型未连接执行器
              </button>
            </>
          ) : (
            <form onSubmit={decide}>
              <label>
                处理意见
                <textarea autoFocus required rows={4} />
              </label>
              <div className="actions">
                {[2, 4].includes(phase) && (
                  <button className="outline" value="back">
                    退回修改
                  </button>
                )}
                <button className="primary" value="pass">
                  确认通过
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
      {message && (
        <div role="status" className="toast">
          {message}
        </div>
      )}
    </div>
  )
}
function AccessStudy() {
  const enterprise = location.hash === '#enterprise'
  const [key, useKeyPath] = useState(!enterprise)
  const [dark, setDark] = useState(false)
  const [error, fail] = useState(false)
  return (
    <main className="access">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          fail(true)
        }}
      >
        <div className="brand">
          <Brand />
        </div>
        <h1>进入工作空间</h1>
        {key ? (
          <>
            <p>使用管理员分配的个人访问密钥登录。</p>
            <label>
              访问密钥
              <input type="password" autoComplete="current-password" required autoFocus />
            </label>
            {error && <p role="alert">密钥无效，请核对后重试</p>}
            <button className="primary">
              登录 <ArrowRight size={16} />
            </button>
          </>
        ) : (
          <>
            <p>使用企业身份登录已分配的项目。</p>
            <button className="primary" type="button" onClick={() => fail(true)}>
              星云集团 · 单点登录 <ArrowRight size={16} />
            </button>
            {error && <p role="alert">企业登录未完成，请重试或联系管理员。</p>}
          </>
        )}
        {enterprise && (
          <button
            type="button"
            className="link"
            onClick={() => {
              fail(false)
              useKeyPath(!key)
            }}
          >
            {key ? '返回企业登录' : '改用个人访问密钥'}
          </button>
        )}
      </form>
      {enterprise && (
        <button
          style={{ width: 40, position: 'absolute', top: 4, right: 18 }}
          className="icon"
          type="button"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            setDark(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')).render(
  location.hash === '#offline-acceptance' ? (
    <HandoverStudy />
  ) : location.hash === '#project-switcher' ? (
    <SwitchStudy Modal={Modal} />
  ) : location.hash === '#incident-case' ? (
    <IncidentStudy Modal={Modal} />
  ) : location.hash === '#claim-recovery' ? (
    <ClaimStudy />
  ) : location.hash === '#linux-host' ? (
    <HostStudy />
  ) : location.hash === '#installer' ? (
    <Installer />
  ) : location.hash === '#coverage' ? (
    <CriteriaStudy Modal={Modal} />
  ) : location.hash === '#rework' ? (
    <ReworkStudy Modal={Modal} />
  ) : location.hash === '#reviewers' ? (
    <ReviewerStudy Modal={Modal} />
  ) : location.hash === '#workload' ? (
    <WorkloadStudy Modal={Modal} />
  ) : location.hash === '#dependencies' ? (
    <DependencyStudy Modal={Modal} />
  ) : location.hash === '#withdrawal' ? (
    <WithdrawalStudy Modal={Modal} />
  ) : location.hash === '#handover' ? (
    <OwnershipStudy Modal={Modal} />
  ) : location.hash === '#ticket-imports' ? (
    <TicketStudy Modal={Modal} />
  ) : location.hash === '#worker' ? (
    <WorkerSetupStudy />
  ) : location.hash === '#audit-export' ? (
    <AuditStudy />
  ) : location.hash === '#notifications' ? (
    <NotificationsStudy Modal={Modal} />
  ) : location.hash === '#iterations' ? (
    <IterationStudy Modal={Modal} />
  ) : location.hash === '#topology' ? (
    <TopologyStudy />
  ) : location.hash === '#identity-setup' ? (
    <IdentityStudy Modal={Modal} />
  ) : location.hash === '#loading' ? (
    <LoadingStudy />
  ) : location.hash === '#flow' ? (
    <FlowStudy />
  ) : location.hash === '#usage' ? (
    <UsageStudy />
  ) : location.hash === '#readiness' ? (
    <ReadinessStudy />
  ) : location.hash === '#monitor' ? (
    <MonitorStudy Modal={Modal} />
  ) : location.hash === '#draft-excerpts' ? (
    <ExcerptStudy Modal={Modal} />
  ) : location.hash === '#intake-drafts' ? (
    <IntakeStudy Modal={Modal} />
  ) : location.hash === '#jira-visibility' ? (
    <JiraStudy Modal={Modal} />
  ) : location.hash === '#wecom' ? (
    <WecomStudy Modal={Modal} />
  ) : location.hash === '#gitlab-replies' ? (
    <RepliesStudy Modal={Modal} gitlab />
  ) : location.hash === '#source-replies' ? (
    <RepliesStudy Modal={Modal} />
  ) : location.hash === '#feishu-questions' ? (
    <FeishuStudy Modal={Modal} />
  ) : location.hash === '#feedback' ? (
    <FeedbackStudy Modal={Modal} />
  ) : location.hash === '#projects' ? (
    <ProjectStudy Modal={Modal} />
  ) : location.hash === '#business-upgrade' ? (
    <UpgradeStudy Modal={Modal} />
  ) : location.hash === '#prometheus-window' ? (
    <WindowStudy />
  ) : location.hash === '#node-capacity' ? (
    <CapacityStudy Modal={Modal} />
  ) : location.hash === '#gateway-prefix' ? (
    <GatewayPrefixStudy Modal={Modal} />
  ) : location.hash === '#gateway-budget' ? (
    <GatewayBudgetStudy Modal={Modal} />
  ) : location.hash === '#container' ? (
    <ContainerStudy />
  ) : location.hash === '#business' ? (
    <BusinessStudy Modal={Modal} />
  ) : location.hash === '#receiver' ? (
    <ReceiverStudy Modal={Modal} />
  ) : ['#connections', '#node-replace', '#prometheus-replace'].includes(location.hash) ? (
    <ConnectionStudy Modal={Modal} />
  ) : location.hash === '#runtimes' ? (
    <RuntimeStudy Modal={Modal} />
  ) : location.hash === '#members' ? (
    <MembersStudy Modal={Modal} />
  ) : location.hash === '#image-delivery' ? (
    <ImageStudy Modal={Modal} />
  ) : location.hash === '#runner-policy' ? (
    <RunnerStudy Modal={Modal} />
  ) : location.hash === '#promotion' ? (
    <PromotionStudy Modal={Modal} />
  ) : location.hash === '#follow-up' ? (
    <FollowStudy Modal={Modal} />
  ) : location.hash === '#clarification' ? (
    <ClarifyStudy Modal={Modal} />
  ) : location.hash === '#setup' ? (
    <SetupStudy Modal={Modal} />
  ) : location.hash === '#evidence' ? (
    <EvidenceStudy Modal={Modal} />
  ) : location.hash === '#assignment' ? (
    <AssignmentStudy Modal={Modal} />
  ) : location.hash === '#design-comparison' ? (
    <CompareStudy />
  ) : location.hash === '#review-threads' ? (
    <ReviewThreadsStudy Modal={Modal} />
  ) : location.hash === '#acceptance' ? (
    <AcceptanceStudy Modal={Modal} />
  ) : location.hash === '#wireflow' ? (
    <ScreenStudy />
  ) : location.hash === '#accountability' || location.hash === '#recovery' ? (
    <ResponsibilityStudy incident={location.hash === '#recovery'} />
  ) : location.hash === '#telemetry' ? (
    <TelemetryStudy />
  ) : location.hash === '#environment' ? (
    <EnvironmentStudy />
  ) : location.hash === '#checkpoint' ? (
    <CheckpointStudy />
  ) : location.hash === '#build' ? (
    <BuildStudy />
  ) : location.hash === '#team' ? (
    <TeamStudy Modal={Modal} />
  ) : location.hash === '#access' || location.hash === '#enterprise' ? (
    <AccessStudy />
  ) : (
    <Study />
  ),
)
