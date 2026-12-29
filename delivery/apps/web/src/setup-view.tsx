import { useRef, useState, useLayoutEffect, type FormEvent } from 'react'
import {
  Check,
  ArrowRight,
  ArrowLeft,
  FileDown,
  Trash2,
  UserPlus,
  CheckCircle2,
  FolderLock,
} from 'lucide-react'
import {
  setupTemplate,
  credentialFiles,
  setupCommands,
  fileName,
  type SetupTemplate,
} from '../../../packages/contracts/setup.ts'
import { downloadJson } from './download.ts'
import './setup.css'
import { ProjectMode, ExistingAccounts } from './project-options.tsx'
import {
  projectFile,
  projectCommand,
  extendProject,
} from '../../../packages/contracts/project-setup.ts'

type Member = SetupTemplate['members'][number]
type Services = SetupTemplate['services']
const roles: Record<Member['role'], string> = {
  admin: '管理员',
  product: '产品',
  developer: '开发',
  reviewer: '评审',
  operator: '运维',
  viewer: '观察者',
}
const baseline: SetupTemplate = {
  format: 'io.vibeone.setup.v1',
  project: '',
  name: '',
  separateReviews: true,
  requirePrototype: false,
  members: [
    { id: 'owner', name: '项目管理员', role: 'admin' },
    { id: 'product', name: '业务负责人', role: 'product' },
    { id: 'developer', name: '研发工程师', role: 'developer' },
    { id: 'reviewer', name: '验收评审人', role: 'reviewer' },
    { id: 'operator', name: '运维负责人', role: 'operator' },
  ],
  services: { intake: false, runner: false, metrics: false, alerts: false },
}
const steps = ['项目', '团队', '接入', '导出']
type Toggle = 'runner' | 'intake' | 'alerts' | 'metrics'
const options: [Toggle, string, string][] = [
  ['runner', 'AI 执行器', '仅生成执行器令牌。模型密钥在独立执行器配置。'],
  ['intake', 'CloudEvents 工单', '接收外部系统发送的业务工单。'],
  ['alerts', 'Alertmanager 告警', '接收告警与恢复通知。'],
  ['metrics', 'Prometheus 指标', '允许监控系统读取项目指标。'],
]
function Selection({
  plan,
  reuse,
  select,
}: {
  plan: SetupTemplate
  reuse?: string[]
  select: (ids: string[]) => void
}) {
  const { services } = plan
  const list = options.filter(([key]) => services[key]).map(([, title]) => title)
  if (services.github) list.push('GitHub · ' + services.github)
  if (services.stage) list.push('预发 · ' + services.stage)
  const policies = [
    plan.separateReviews && '独立评审',
    plan.requirePrototype && '强制页面原型',
  ].filter(Boolean)
  return (
    <div className="setup-recap">
      <div className="setup-summary">
        <FolderLock size={24} aria-hidden />
        <div>
          <b>
            {plan.name} · {plan.project}
          </b>
          <small>
            {plan.members.length} 位成员 · {credentialFiles(plan).length - (reuse?.length ?? 0)}{' '}
            份独立凭据 · {services.stage ? '一个预发环境' : '未设置发布环境'}
          </small>
        </div>
      </div>
      <dl>
        <div>
          <dt>策略</dt>
          <dd>{policies.join('、') || '常规评审'}</dd>
        </div>
        <div>
          <dt>管理员</dt>
          <dd>
            {plan.members
              .filter((m) => m.role === 'admin')
              .map((m) => m.id)
              .join('、')}
          </dd>
        </div>
        <div>
          <dt>接入</dt>
          <dd>{list.join('、') || '暂不启用外部接入'}</dd>
        </div>
      </dl>
      {reuse ? (
        <>
          <ExistingAccounts roles={roles} plan={plan} reuse={reuse} select={select} />
          <p>
            将 <code>{projectFile(plan)}</code>{' '}
            放到部署机，按实际实例目录调整命令。核对账号来源和授权，确认前不更改已有实例。
          </p>
          <pre tabIndex={0} aria-label="部署命令">
            {projectCommand(plan)}
          </pre>
          <p>不要在不同公司间共用实例。项目邀请产生的账号不能跨项目沿用。</p>
        </>
      ) : (
        <>
          <details>
            <summary>查看凭据文件名</summary>
            <pre>{credentialFiles(plan).join('\n')}</pre>
          </details>
          <p>
            将 <code>{fileName(plan)}</code> 放到部署机的 VibeOne
            项目根目录。安装依赖并构建后逐条运行，预演确认无误再初始化。
          </p>
          <pre tabIndex={0} aria-label="部署命令">
            {setupCommands(plan)}
          </pre>
          <p>模板含团队和内部地址，仅限授权人员使用。凭据在部署机生成，已有目录不会被覆盖。</p>
        </>
      )}
    </div>
  )
}
type Problem = { path: string; message: string }
export function InstanceSetup() {
  return (
    <SetupWizard
      save={(value, reuse) =>
        downloadJson(
          new TextEncoder().encode(
            JSON.stringify(reuse ? extendProject(value, reuse) : value, null, 2) + '\n',
          ),
          reuse ? projectFile(value) : fileName(value),
        )
      }
    />
  )
}

export function SetupWizard({ save }: { save: (value: SetupTemplate, reuse?: string[]) => void }) {
  const [page, go] = useState(0),
    [plan, setPlan] = useState<SetupTemplate>(baseline)
  const [extend, choose] = useState(false)
  const [reuse, select] = useState<string[]>([])
  const [issue, notify] = useState<Problem>(),
    [saved, mark] = useState(false)
  const pane = useRef<HTMLDivElement>(null),
    heading = useRef<HTMLHeadingElement>(null)
  const { members, services } = plan
  const change = (part: Partial<SetupTemplate>) => {
    setPlan({ ...plan, ...part })
    select([])
    notify(undefined)
    mark(false)
  }
  const serve = (part: Partial<Services>) => change({ services: { ...services, ...part } })
  const member = (i: number, part: Partial<Member>) =>
    change({ members: members.map((m, n) => (n === i ? { ...m, ...part } : m)) })
  const focus = (path: string) =>
    requestAnimationFrame(() => {
      const field =
        pane.current?.querySelector<HTMLElement>('[data-field="' + path + '"]') ?? heading.current
      field?.focus()
      field?.scrollIntoView({ block: 'nearest' })
    })
  useLayoutEffect(() => {
    const dialog = pane.current?.closest('[role="dialog"]')
    if (dialog) dialog.scrollTop = 0
    heading.current?.focus({ preventScroll: true })
  }, [page])
  const next = (event: FormEvent) => {
    event.preventDefault()
    const result = setupTemplate.safeParse(plan)
    if (!result.success) {
      const invalid = result.error.issues.find((i) => {
        const step = i.path[0] === 'members' ? 1 : i.path[0] === 'services' ? 2 : 0
        return step <= page
      })
      if (invalid) {
        const path = invalid.path.join('.')
        notify({ path, message: invalid.message })
        focus(path)
        return
      }
    }
    notify(undefined)
    if (page < 3) {
      if (result.success) setPlan(result.data)
      go(page + 1)
      return
    }
    if (result.success) {
      try {
        save(result.data, extend ? reuse : undefined)
        mark(true)
      } catch {
        notify({ path: '', message: '未能生成模板文件，请检查浏览器下载权限后重试。' })
      }
    }
  }
  const field = (name: string) => ({
    'data-field': name,
    'aria-invalid': issue?.path === name || undefined,
    'aria-describedby': issue?.path === name ? 'setup-error' : undefined,
  })
  const add = () => {
    change({ members: [...members, { id: '', name: '', role: 'viewer' }] })
    focus('members.' + members.length + '.id')
  }
  const remove = (index: number) => {
    change({ members: members.filter((_, n) => n !== index) })
    focus(members.length > 1 ? 'members.' + Math.min(index, members.length - 2) + '.id' : 'members')
  }
  return (
    <form className="setup-wizard" onSubmit={next} autoComplete="off" noValidate>
      <ol aria-label="新实例配置步骤">
        {steps.map((step, n) => (
          <li
            key={step}
            aria-current={n === page ? 'step' : undefined}
            className={n < page ? 'complete' : ''}
          >
            <span>{n < page ? <Check size={13} aria-hidden /> : n + 1}</span>
            {step}
          </li>
        ))}
      </ol>
      <div ref={pane} className="setup-pane">
        <h3 ref={heading} tabIndex={-1}>
          {
            ['设置试点项目', '分配团队角色', '选择接入项', extend ? '核对新增项目' : '核对新实例'][
              page
            ]
          }
        </h3>
        {page === 0 ? (
          <>
            <ProjectMode
              extend={extend}
              choose={(value) => {
                if (value !== extend) {
                  choose(value)
                  select([])
                  mark(false)
                }
              }}
            />
            <p>
              {extend
                ? '向已有企业实例添加项目，最终核对时可选择沿用的账号。'
                : '为另一家公司准备独立实例。'}
              信息只在本页编辑，关闭后清空。请勿填写密钥。
            </p>
            <div className="setup-project">
              <label>
                项目编号
                <input
                  {...field('project')}
                  value={plan.project}
                  placeholder="SHOP"
                  maxLength={12}
                  spellCheck={false}
                  onChange={(e) => change({ project: e.target.value.toUpperCase() })}
                />
              </label>
              <label>
                项目名称
                <input
                  {...field('name')}
                  value={plan.name}
                  maxLength={100}
                  placeholder="订单中心"
                  onChange={(e) => change({ name: e.target.value })}
                />
              </label>
            </div>
            <p>
              项目编号需 2 至 12 位大写字母或数字。需求编号示例为{' '}
              <code>{plan.project || 'SHOP'}-1</code>。
            </p>
            <label className="setup-option">
              <input
                type="checkbox"
                checked={plan.separateReviews}
                onChange={(e) => change({ separateReviews: e.target.checked })}
              />
              <span>
                独立评审<small>提交人、方案作者及任务完成人不能审批对应工作。</small>
              </span>
            </label>
            <label className="setup-option">
              <input
                type="checkbox"
                checked={plan.requirePrototype}
                onChange={(e) => change({ requirePrototype: e.target.checked })}
              />
              <span>
                强制页面原型<small>所有需求都要通过原型走查才能提交方案。</small>
              </span>
            </label>
          </>
        ) : page === 1 ? (
          <>
            <p>
              请按分工调整示例成员。
              {extend ? '沿用账号需与企业实例中的账号完全一致。' : '每个账号有一个角色和独立凭据。'}
            </p>
            {members.map((m, i) => (
              <div className="setup-member" key={i} role="group" aria-label={'成员 ' + (i + 1)}>
                <label>
                  <span>账号</span>
                  <input
                    {...field('members.' + i + '.id')}
                    value={m.id}
                    maxLength={32}
                    spellCheck={false}
                    onChange={(e) => member(i, { id: e.target.value })}
                  />
                </label>
                <label>
                  <span>显示名</span>
                  <input
                    {...field('members.' + i + '.name')}
                    value={m.name}
                    maxLength={100}
                    onChange={(e) => member(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  <span>角色</span>
                  <select
                    {...field('members.' + i + '.role')}
                    value={m.role}
                    onChange={(e) => member(i, { role: e.target.value as Member['role'] })}
                  >
                    {Object.entries(roles).map(([role, label]) => (
                      <option key={role} value={role}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="icon"
                  aria-label={'移除成员 ' + (i + 1)}
                  onClick={() => remove(i)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            {!members.length && <p>尚未添加账号，请先添加一位管理员。</p>}
            <button
              {...field('members')}
              className="outline setup-add"
              type="button"
              onClick={add}
              disabled={members.length >= 32}
            >
              <UserPlus size={15} />
              添加成员
            </button>
          </>
        ) : page === 2 ? (
          <>
            <p>按需选择，不会尝试连接。更多渠道与生产流水线可在「配置接入」准备。</p>
            {options.map(([key, title, desc]) => (
              <label key={key} className="setup-option">
                <input
                  type="checkbox"
                  checked={services[key]}
                  onChange={(e) => serve({ [key]: e.target.checked })}
                />
                <span>
                  {title}
                  <small>{desc}</small>
                </span>
              </label>
            ))}
            <label className="setup-option">
              <input
                type="checkbox"
                checked={services.github !== undefined}
                onChange={(e) => serve({ github: e.target.checked ? '' : undefined })}
              />
              <span>
                GitHub Issues<small>为指定仓库生成独立的 Webhook 签名密钥。</small>
              </span>
            </label>
            {services.github !== undefined && (
              <label className="setup-extra">
                组织名/仓库名
                <input
                  {...field('services.github')}
                  value={services.github}
                  placeholder="example/orders"
                  onChange={(e) => serve({ github: e.target.value })}
                />
              </label>
            )}
            <label className="setup-option">
              <input
                type="checkbox"
                checked={services.stage !== undefined}
                onChange={(e) => serve({ stage: e.target.checked ? '' : undefined })}
              />
              <span>
                人工回执预发环境<small>通过 HTTPS 检查单个健康地址。请勿在路径中填入密钥。</small>
              </span>
            </label>
            {services.stage !== undefined && (
              <label className="setup-extra">
                预发健康地址
                <input
                  {...field('services.stage')}
                  value={services.stage}
                  maxLength={512}
                  placeholder="https://orders.example/ready"
                  onChange={(e) => serve({ stage: e.target.value })}
                />
              </label>
            )}
          </>
        ) : (
          <Selection
            plan={plan}
            reuse={extend ? reuse : undefined}
            select={(ids) => {
              select(ids)
              mark(false)
              notify(undefined)
            }}
          />
        )}
      </div>
      <div className="setup-footer">
        {issue && (
          <p id="setup-error" role="alert">
            {issue.message}
          </p>
        )}
        {saved && (
          <p role="status">
            <CheckCircle2 size={15} />
            已请求下载。{extend ? '请在部署机核对身份与授权。' : '请在部署机预演后再初始化。'}
          </p>
        )}
        <div>
          {page > 0 && (
            <button
              type="button"
              className="outline"
              onClick={() => {
                notify(undefined)
                mark(false)
                go(page - 1)
              }}
            >
              <ArrowLeft size={14} />
              上一步
            </button>
          )}
          <button type="submit" className="primary">
            {page === 3 ? (
              <>
                <FileDown size={15} />
                {extend ? '下载项目模板' : '下载模板'}
              </>
            ) : (
              <>
                下一步
                <ArrowRight size={14} />
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  )
}
