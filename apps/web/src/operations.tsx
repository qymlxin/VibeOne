import { useState, type ReactNode } from 'react'
import {
  Activity,
  Check,
  ChevronRight,
  ClipboardList,
  CircleAlert,
  History,
  LoaderCircle,
  Network,
  Plus,
} from 'lucide-react'
import { allowed, type Incident, type Probe } from '../../../packages/contracts/model.ts'
import type { Workspace } from '../../../packages/contracts/views.ts'
import { useApp, usePage, request, failure } from './api.ts'
import {
  when,
  age,
  severityText,
  incidentText,
  probeText,
  resourceText,
  resourceKind,
} from './labels.ts'
import { IncidentEntry, caseFilters } from './incident-view.tsx'
import { IncidentDialog } from './incident-dialog.tsx'
import { MonitorView, MonitorNote } from './monitor-view.tsx'
import { engineLabels } from './runtime-target.tsx'
import { revision } from './forms.tsx'
import { Empty, Form, Modal, PageShell, value, type Close } from './ui.tsx'
import { Entries, RequirementPicker, Toolbar } from './collection.tsx'

type Asset = Workspace['resources'][number]
export function Report({
  requirement,
  resource,
  close,
}: Close & { requirement?: string; resource?: string }) {
  const { ws, apply } = useApp()
  return (
    <Form
      title="上报事件"
      submit="记录事件"
      success="已记录事件"
      close={close}
      send={(form, _, key) =>
        apply(
          {
            type: 'incident.report',
            title: value(form, 'title'),
            detail: value(form, 'detail'),
            severity: value(form, 'severity') as Incident['severity'],
            requirement: requirement || value(form, 'requirement').split('@')[0] || undefined,
            resource: value(form, 'resource') || undefined,
          },
          key,
        )
      }
    >
      <label>
        事件标题
        <input name="title" placeholder="异常现象与影响范围" required maxLength={180} />
      </label>
      <label>
        事件详情
        <textarea
          name="detail"
          rows={4}
          placeholder="说明首次发现时间、影响和已执行的处置"
          maxLength={2400}
          required
        />
      </label>
      <div className="field-grid">
        <label>
          严重程度
          <select name="severity" defaultValue="warning">
            {Object.entries(severityText).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          关联资源（可选）
          <select name="resource" defaultValue={resource ?? ''}>
            <option value="">暂不关联</option>
            {ws.resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.environment}
              </option>
            ))}
          </select>
        </label>
      </div>
      {requirement ? (
        <div className="note">将关联至 {requirement}</div>
      ) : (
        <RequirementPicker optional />
      )}
    </Form>
  )
}
export function IncidentRow({
  incident: i,
  inspect,
  compact = false,
}: {
  incident: Incident
  inspect: () => void
  compact?: boolean
}) {
  const { ws, apply, go } = useApp(),
    [modal, open] = useState<ReactNode>()
  const close = () => open(null)
  const ref = revision(i)
  const resource = ws.resources.find((r) => r.id === i.resource)
  const managed = i.origin === 'monitor' && resource?.monitor?.incident === i.id
  return (
    <section className="record incident">
      <div className="clusters">
        <CircleAlert
          size={17}
          className={i.status === 'resolved' ? 'good' : i.severity === 'critical' ? 'bad' : 'warn'}
        />
        <span
          className={
            'badge ' + (i.severity === 'critical' ? 'bad' : i.severity === 'warning' ? 'warn' : '')
          }
        >
          {severityText[i.severity]}
        </span>
        <strong>{i.title}</strong>
        <span className="grow" />
        <span className={'badge ' + (i.status === 'resolved' ? 'good' : 'blue')}>
          {incidentText[i.status]}
        </span>
      </div>
      <div className="clusters muted">
        <time>{when(i.createdAt)}</time>
        <small>
          {i.origin === 'manual'
            ? '手动上报'
            : i.origin === 'monitor'
              ? '定时巡检'
              : 'Alertmanager'}
        </small>
        {i.resource && (
          <button className="link" onClick={() => go('resources', i.resource)}>
            {resource?.name ?? i.resource}
          </button>
        )}
        {!compact && i.requirement && (
          <button className="link" onClick={() => go('work', i.requirement, 'delivery')}>
            {i.requirement}
            <ChevronRight size={13} />
          </button>
        )}
      </div>
      <p className="text">{i.detail}</p>
      {i.acknowledgedBy && (
        <p className="text muted">
          {i.acknowledgedBy.name} 认领{i.acknowledgedAt && ' · ' + when(i.acknowledgedAt)}
        </p>
      )}
      {i.resolvedBy && (
        <p className="text muted">
          {i.resolvedBy.name} 解决{i.resolvedAt && ' · ' + when(i.resolvedAt)}
        </p>
      )}
      {i.origin === 'monitor' && i.status !== 'resolved' && <MonitorNote managed={managed} />}
      {i.origin === 'alertmanager' && i.status !== 'resolved' && (
        <p className="text warn">等待 Alertmanager 确认恢复。请确保已开启 send_resolved。</p>
      )}
      {i.resolution && <p className="muted text">解决记录 · {i.resolution}</p>}
      <div className="clusters row-controls">
        <IncidentEntry i={i} open={inspect} />
        {allowed(ws.member, 'operator') && (
          <>
            {i.status === 'open' && (
              <button
                className="outline small"
                onClick={() =>
                  open(
                    <Form
                      title="认领事件"
                      submit="确认认领"
                      close={close}
                      send={(_, __, key) => apply({ type: 'incident.acknowledge', ...ref }, key)}
                    >
                      <p>{i.title}</p>
                    </Form>,
                  )
                }
              >
                认领
              </button>
            )}
            {!i.requirement && (
              <button
                className="outline small"
                onClick={() =>
                  open(
                    <Form
                      title="关联受影响需求"
                      submit="确认关联"
                      close={close}
                      send={(f, _, key) =>
                        apply(
                          {
                            type: 'incident.link',
                            ...ref,
                            requirement: value(f, 'requirement').split('@')[0]!,
                          },
                          key,
                        )
                      }
                    >
                      <RequirementPicker />
                    </Form>,
                  )
                }
              >
                关联需求
              </button>
            )}
            {(i.origin === 'manual' || (i.origin === 'monitor' && !managed)) &&
              i.status !== 'resolved' && (
                <button
                  className="outline small"
                  onClick={() =>
                    open(
                      <Form
                        title="解决事件"
                        submit="标为已解决"
                        close={close}
                        send={(f, _, key) =>
                          apply(
                            {
                              type: 'incident.resolve',
                              ...ref,
                              resolution: value(f, 'resolution'),
                            },
                            key,
                          )
                        }
                      >
                        <p>{i.title}</p>
                        <label>
                          处置与验证
                          <textarea name="resolution" rows={4} maxLength={2400} required />
                        </label>
                      </Form>,
                    )
                  }
                >
                  <Check size={14} />
                  解决
                </button>
              )}
            {!i.intake && !i.review?.pending && (
              <button
                className="outline small"
                onClick={() =>
                  open(
                    <Form
                      title="生成跟进收件"
                      close={close}
                      submit="放入收件箱"
                      success="已生成跟进收件"
                      send={(_, __, key) => apply({ type: 'incident.followUp', ...ref }, key)}
                    >
                      <div className="note">
                        <strong>{i.title}</strong>
                        <p>
                          把当前事件和已有处置记录发到项目收件箱，供产品负责人整理需求。每个事件仅生成一次。
                        </p>
                      </div>
                    </Form>,
                  )
                }
              >
                <ClipboardList size={14} />
                生成跟进收件
              </button>
            )}
          </>
        )}
        {i.intake && (
          <button className="link" onClick={() => go('inbox', i.intake)}>
            查看跟进收件
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      {modal}
    </section>
  )
}
export function Incidents() {
  const { ws, current } = useApp()
  const [q, search] = useState(current.id ?? ''),
    [scope, set] = useState(current.id ? 'all' : 'active'),
    [report, show] = useState(false)
  const [record, inspect] = useState<string>()
  const page = usePage('incident', scope, q)
  return (
    <PageShell
      subtitle="处理告警，关联受影响需求，记录恢复证据。"
      action={
        allowed(ws.member, 'operator', 'reviewer', 'developer', 'product') && (
          <button className="primary" onClick={() => show(true)}>
            <Plus size={15} />
            上报事件
          </button>
        )
      }
    >
      <div className="case-toolbar">
        <Toolbar
          query={q}
          search={search}
          placeholder="搜索事件、资源或需求"
          scope={scope}
          change={set}
          filters={caseFilters}
        />
      </div>
      <Entries query={page} empty="没有匹配的事件">
        {(i) => <IncidentRow key={i.id} incident={i} inspect={() => inspect(i.id)} />}
      </Entries>
      {record && <IncidentDialog id={record} close={() => inspect(undefined)} />}
      {report && <Report close={() => show(false)} />}
    </PageShell>
  )
}
function ProbeState({ probe }: { probe?: Probe }) {
  return probe ? (
    <span
      className={
        'badge ' +
        (probe.status === 'healthy' ? 'good' : probe.status === 'unhealthy' ? 'bad' : 'warn')
      }
    >
      {probeText[probe.status]}
    </span>
  ) : (
    <span className="badge">未检查</span>
  )
}
function ProbeLog({ resource, close }: Close & { resource: Asset }) {
  const history = usePage('probe', 'all', '', { resource: resource.id })
  return (
    <Modal title={resource.name + ' · 检查记录'} close={close}>
      <Entries query={history} empty="还没有检查记录。">
        {(p) => (
          <div className="record" key={p.id}>
            <div className="clusters">
              <ProbeState probe={p} />
              <time>{when(p.startedAt)}</time>
              <small>
                {p.checkedBy.name} · {p.latencyMs} ms
              </small>
            </div>
            <p>{p.summary}</p>
          </div>
        )}
      </Entries>
    </Modal>
  )
}
export function ResourceRow({
  resource: r,
  compact = false,
}: {
  resource: Asset
  compact?: boolean
}) {
  const { ws, url, refresh, notify, apply, go } = useApp()
  const monitor = r.monitor
  const expired =
    (r.type === 'kubeobject' || r.type === 'node' || r.type === 'prometheus') &&
    r.latest?.status === 'healthy' &&
    r.manual === 'stale'
  const target =
    r.type === 'runtime'
      ? ws.environments.find((env) => env.runtimeResource === r.id)?.runtime
      : undefined
  const [busy, set] = useState(false),
    [modal, open] = useState<ReactNode>(),
    [error, fail] = useState('')
  async function probe() {
    if (busy) return
    set(true)
    fail('')
    try {
      const result = await request<Probe>(url + '/probes/' + r.id, {})
      await refresh()
      notify(r.name + ' · ' + probeText[result.status])
    } catch (err) {
      fail(failure(err))
    } finally {
      set(false)
    }
  }
  const close = () => open(null)
  return (
    <section className="record asset">
      <div className="clusters">
        <Activity size={16} />
        <strong>{r.name}</strong>
        {expired ? <span className="badge warn">已过期</span> : <ProbeState probe={r.latest} />}
        <span className="grow" />
        {r.latest && (
          <time title={when(r.latest.startedAt)}>
            {age(r.latest.startedAt)} · {r.latest.latencyMs} ms
          </time>
        )}
      </div>
      <div className="clusters muted">
        <span>{target ? engineLabels[target.kind] + ' · ' + target.name : resourceKind(r)}</span>
        <span>{r.environment}</span>
        <span>{r.owner}</span>
        <code>{r.id}</code>
      </div>
      {r.latest && (
        <p>
          {r.latest.summary}
          {expired ? '。上次检查已过期，请重新检查。' : ''}
        </p>
      )}
      {monitor && !compact && (
        <MonitorView
          name={r.name}
          data={monitor}
          Modal={Modal}
          visit={() => go('incidents', monitor.incident)}
          act={
            allowed(ws.member, 'operator')
              ? async (input, key) => {
                  const target = {
                    id: r.id,
                    version: monitor.control,
                    fingerprint: monitor.fingerprint,
                  }
                  await apply(
                    input
                      ? { type: 'monitor.pause', ...target, ...input }
                      : { type: 'monitor.resume', ...target },
                    key,
                  )
                  notify(input ? '巡检已暂停' : '定时巡检已恢复')
                }
              : undefined
          }
        />
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <div className="clusters row-controls">
        {allowed(ws.member, 'operator', 'reviewer', 'developer') && (
          <button className="outline small" disabled={busy} onClick={probe}>
            {busy && <LoaderCircle size={14} className="spin" />}
            {busy ? '正在检查' : '立即检查'}
          </button>
        )}
        <button
          className="outline small"
          onClick={() => open(<ProbeLog resource={r} close={close} />)}
        >
          <History size={14} />
          检查记录
        </button>
        {!compact && (
          <button
            className="link"
            aria-label={'查看依赖 ' + r.name}
            onClick={() => go('topology', r.id)}
          >
            查看依赖
            <ChevronRight size={14} />
          </button>
        )}
        {!compact && allowed(ws.member, 'operator', 'reviewer', 'developer', 'product') && (
          <button className="link" onClick={() => open(<Report resource={r.id} close={close} />)}>
            上报事件
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      {modal}
    </section>
  )
}
export function Resources() {
  const { ws, current, go } = useApp()
  const [q, search] = useState(current.id ?? ''),
    [filter, set] = useState('')
  const rows = ws.resources.filter(
    (r) =>
      (!filter || r.type === filter) &&
      [
        r.name,
        r.owner,
        r.id,
        r.environment,
        resourceText[r.type],
        r.objectKind,
        resourceKind(r),
        ...ws.environments
          .filter((e) => e.runtimeResource === r.id && e.runtime)
          .map((e) => engineLabels[e.runtime!.kind] + ' ' + e.runtime!.name),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  )
  return (
    <PageShell
      subtitle="只读检查由管理员配置的目标。结果用于上线观察和事件分析。"
      action={
        <button className="outline" onClick={() => go('topology', current.id)}>
          <Network size={16} />
          资源依赖
        </button>
      }
    >
      <Toolbar query={q} search={search} placeholder="搜索资源、负责人或环境">
        <select
          aria-label="资源类型"
          value={filter}
          onChange={(e) => set(e.target.value)}
          className="picker"
        >
          <option value="">全部资源 · {ws.resources.length}</option>
          {Object.entries(resourceText).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      </Toolbar>
      {rows.map((r) => (
        <ResourceRow key={r.id} resource={r} />
      ))}
      {!rows.length && (
        <Empty>
          {ws.resources.length
            ? '未找到符合条件的资源。'
            : '项目尚未配置资源。管理员可在「接入配置」中添加检查。'}
        </Empty>
      )}
    </PageShell>
  )
}
