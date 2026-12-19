import { useState, type ReactNode } from 'react'
import {
  ArrowRight,
  LockKeyhole,
  CheckCircle2,
  ArrowLeftRight,
  Check,
  ChevronRight,
  Plus,
  Rocket,
  Undo2,
} from 'lucide-react'
import {
  allowed,
  canRework,
  observedChecks,
  type Dispatch,
  type Release,
  type Requirement,
} from '../../../packages/contracts/model.ts'
import { BusinessApproval } from './business-review.tsx'
import { businessLabel, engineLabels } from '../../../packages/contracts/resource-labels.ts'
import { Dependencies } from './dependencies.tsx'
import { ReleasePath } from './promotion-view.tsx'
import { EvidenceBar } from './evidence.tsx'
import { BuildPanel } from './build.tsx'
import { useApp } from './api.ts'
import { releaseText, when } from './labels.ts'
import { blocked, Decisions, type DetailProps } from './work.tsx'
import {
  CloseForm,
  DecideForm,
  DispatchForm,
  PlanForm,
  ReworkForm,
  ReceiptForm,
  RollbackForm,
  Target,
} from './rollout.tsx'
import { IncidentDialog } from './incident-dialog.tsx'
import { Report, IncidentRow, ResourceRow } from './operations.tsx'
import './environment.css'

const states: Record<Dispatch['state'], string> = {
  pending: '等待下发',
  cancelled: '发送前已撤销',
  sending: '下发中',
  waiting: '等待回执',
  uncertain: '需核对流水线',
  succeeded: '成功',
  failed: '失败',
}
function ContainerGuidance({ release, request }: { release: Release; request: Dispatch }) {
  const kind = release.runtime?.kind
  const attempt = request.id
  if (
    (kind !== 'docker' && kind !== 'podman') ||
    release.delivery !== 'webhook' ||
    (release.state !== 'deploying' && release.state !== 'rollingBack') ||
    (request.state !== 'waiting' && request.state !== 'uncertain') ||
    release.attempts.at(-1)?.id !== attempt ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(attempt)
  )
    return null
  const engine = engineLabels[kind]
  return (
    <details className="note container-guidance">
      <summary>{engine} 主机对账指引</summary>
      <p>请主机管理员在项目目录中将 R 设为接收器目录，先查看本次请求。以下两条命令仅用于核对。</p>
      <p>
        <code
          tabIndex={0}
          onFocus={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}
        >
          npm run -s runtime -- status "$R" {attempt}
        </code>
      </p>
      <p>若请求长时间未完成，请确认没有其他操作，停接收器后再检查正式、备用和候选容器。</p>
      <p>
        <code
          tabIndex={0}
          onFocus={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}
        >
          npm run -s runtime -- reconcile "$R" {attempt}
        </code>
      </p>
      <p>
        只有部署中断且能确认候选从未启动时，管理员才可在主机上审阅恢复计划。回滚中断或结果不明请升级处理，勿重发请求。
      </p>
    </details>
  )
}
function Records({ item, release: r }: { item: Requirement; release: Release }) {
  const list = item.decisions.filter((d) => d.releaseId === r.id)
  return (
    <>
      <div className="muted">
        {r.createdBy.name} 申请 · {when(r.at)}
        {r.rollbackBy ? ' · ' + r.rollbackBy.name + ' 申请回滚' : ''}
      </div>
      {list.length > 0 && <Decisions entries={list} />}
      {r.supplement && (
        <div className="note">
          <strong>补充业务验收</strong>
          <p>
            {r.supplement.approvedBy.name} 已批准 {r.supplement.resource} ·{' '}
            {businessLabel(r.supplement.kind)} · {when(r.supplement.approvedAt)}
          </p>
          <p className="text">{r.supplement.reason}</p>
          <code>{r.supplement.resourceRevision}</code>
          {r.state === 'observing' && (
            <p>请重新检查以下全部观察项。交付后，将响应验证加入该环境的检查清单。</p>
          )}
        </div>
      )}
      {r.attempts.map((a) => (
        <section key={a.id} className="record">
          <div className="clusters">
            <ArrowLeftRight size={15} />
            <strong>
              {a.action === 'deploy' ? '部署' : '回滚'} · {states[a.state]}
            </strong>
            <small>
              {a.actor.name} {a.state === 'cancelled' ? '申请下发' : '下发'}
            </small>
            <time>{when(a.at)}</time>
          </div>
          <code>{a.id}</code>
          {a.evidence && (
            <p className="text">
              {a.receivedBy?.name} · {a.evidence}
            </p>
          )}
          {a.state === 'cancelled' && (
            <p className="warn">
              缺少独立业务检查，系统已在发送前撤销。请核对环境检查项后重新申请。
            </p>
          )}
          {a.state === 'uncertain' && (
            <p className="warn">
              下发结果不明确，请用上方请求编号核对部署平台，并由已授权流水线补送回执。系统不会自动重发。
            </p>
          )}
          {item.releases.at(-1)?.id === r.id && <ContainerGuidance release={r} request={a} />}
        </section>
      ))}
      {(r.state === 'closed' || r.state === 'promoted') && (
        <section className="observation-proof">
          <h3>{r.state === 'closed' ? '交付时的健康记录' : '本环境通过时的健康记录'}</h3>
          {r.promotion?.verification && (
            <p>
              {r.promotion.verification.actor.name} 验证 · {when(r.promotion.verification.at)}
            </p>
          )}
          {r.observations?.length ? (
            r.observations.map((probe) => (
              <article key={probe.id}>
                <strong>
                  <CheckCircle2 size={16} />
                  {probe.resourceName} · {probe.summary}
                </strong>
                <p>
                  {probe.checkedBy.name} · {when(probe.startedAt)} · {probe.latencyMs} ms
                </p>
                <code>{probe.id}</code>
              </article>
            ))
          ) : (
            <p>早期记录未保留交付时的检查快照。</p>
          )}
        </section>
      )}
      {r.observed && (
        <div className="note">
          <strong className="good">上线观察结论</strong>
          <p className="text">{r.observed}</p>
        </div>
      )}
    </>
  )
}
export function Delivery({ data, stale }: DetailProps) {
  const { ws, go } = useApp()
  const { item, blocks, incidents, promotion } = data
  const fixedTarget = promotion?.path[promotion.index]
  const changed = promotion?.changed === true
  const r = item.releases.at(-1)
  const target = ws.environments.find((env) => env.id === r?.environment)
  const other =
    target?.occupiedBy &&
    target.occupiedBy !== item.id &&
    (r?.state === 'requested' || r?.state === 'approved')
      ? target.occupiedBy
      : undefined
  const [modal, open] = useState<ReactNode>()
  const close = () => open(null)
  const canOperate = allowed(ws.member, 'operator')
  const canPlan =
    item.stage === 'release' &&
    allowed(ws.member, 'operator', 'developer') &&
    (!r || ['failed', 'rejected', 'rolledBack', 'promoted'].includes(r.state))
  const frozen = blocked(data)
  const waiting =
    item.stage === 'release' && item.status !== 'withdrawn' && data.dependencies.waiting.length > 0
  const observes = r?.state === 'observing'
  const props = { item, close }
  function controls(release: Release) {
    const args = { ...props, release }
    const { state } = release
    const stopApproval = changed && state === 'requested'
    const stopDeploy = changed || !!target?.businessIssue
    const mustReturn = other || stopApproval || (state === 'requested' && target?.businessIssue)
    const next = release.promotion?.path[release.promotion.index + 1]
    if (state === 'requested' || state === 'rollbackRequested')
      return allowed(ws.member, 'reviewer') ? (
        <button
          className={mustReturn ? 'outline' : 'primary'}
          onClick={() => open(<DecideForm {...args} changed={stopApproval} />)}
        >
          {mustReturn ? '退回计划' : state === 'requested' ? '审批发布' : '审批回滚'}
        </button>
      ) : (
        <small>等待评审人员审批</small>
      )
    if (state === 'approved' || state === 'rollbackApproved')
      return canOperate ? (
        <button
          className="primary"
          disabled={!!other || (stopDeploy && state === 'approved')}
          onClick={() => open(<DispatchForm {...args} />)}
        >
          <Rocket size={15} />
          {state === 'approved' ? '下发部署' : '下发回滚'}
        </button>
      ) : (
        <small>等待运维人员下发</small>
      )
    if (state === 'deploying' || state === 'rollingBack')
      return release.delivery === 'manual' && !release.production && canOperate ? (
        <button className="primary" onClick={() => open(<ReceiptForm {...args} />)}>
          记录回执
        </button>
      ) : (
        <small>等待{release.delivery === 'manual' ? '运行人员' : '已授权流水线'}回执</small>
      )
    if (canOperate && ['observing', 'failed', 'rollbackFailed'].includes(state))
      return (
        <>
          <button className="outline" onClick={() => open(<RollbackForm {...args} />)}>
            <Undo2 size={15} />
            申请回滚
          </button>
          {observes && (
            <button
              className="primary"
              disabled={blocks.length > 0 || changed}
              onClick={() => open(<CloseForm {...args} />)}
            >
              <Check size={15} />
              {next ? '通过本环境' : '确认交付'}
            </button>
          )}
        </>
      )
  }
  return (
    <article className="subpage">
      <div className="section-title">
        <h2>发布与运维</h2>
        <div className="tools">
          {!frozen && canRework(item) && allowed(ws.member, 'reviewer') && (
            <button className="outline" onClick={() => open(<ReworkForm {...props} />)}>
              退回开发
            </button>
          )}
          {r && !frozen && controls(r)}
          {canPlan && !frozen && !!ws.environments.length && (
            <button
              className="primary"
              disabled={changed || waiting}
              onClick={() => open(<PlanForm {...props} fixedTarget={fixedTarget} />)}
            >
              <Plus size={15} />
              创建发布计划
            </button>
          )}
        </div>
      </div>
      {waiting && <Dependencies data={data} stale={stale} release />}
      {promotion && (
        <ReleasePath
          names={promotion.path.map(
            (id) => ws.environments.find((env) => env.id === id)?.name ?? id,
          )}
          index={promotion.index}
          changed={changed}
          done={item.stage === 'done'}
        />
      )}
      {other && (
        <section className="target-busy">
          <div>
            <LockKeyhole size={16} />
            <strong>{target?.name}正在使用中</strong>
          </div>
          <p>当前需求可退回修改，待环境释放后再批准。</p>
          <button className="link" onClick={() => go('work', other, 'delivery')}>
            查看占用需求 {other} <ArrowRight size={14} />
          </button>
        </section>
      )}
      {item.stage === 'release' && <BuildPanel item={item} build={data.build} />}
      {canPlan && !ws.environments.length && (
        <p className="note">此项目还没有发布环境。请管理员在项目配置中添加环境和观察项。</p>
      )}
      {!r && !waiting && (
        <p className="note">
          {item.status === 'withdrawn'
            ? '没有发布记录。'
            : item.stage === 'release'
              ? '验收已通过，等待提交制品、回退版本和发布策略。'
              : '通过代码评审和测试验收后可提交发布计划。'}
        </p>
      )}
      {r && (
        <>
          {r.state === 'closed' && <EvidenceBar item={item} available={data.hasEvidence} />}
          <div className="section-title">
            <h3>
              {r.state === 'promoted' ? '上次通过的计划' : '发布计划'} {item.releases.length}
            </h3>
            <span
              className={
                'badge ' +
                (['closed', 'observing', 'promoted'].includes(r.state)
                  ? 'good'
                  : ['failed', 'rollbackFailed'].includes(r.state)
                    ? 'bad'
                    : 'blue')
              }
            >
              {releaseText[r.state]}
            </span>
          </div>
          <Target
            release={r}
            rollback={[
              'rollbackRequested',
              'rollbackApproved',
              'rollingBack',
              'rolledBack',
              'rollbackFailed',
            ].includes(r.state)}
          />
          <Records item={item} release={r} />
          {observes && data.businessReview && (
            <BusinessApproval
              key={r.id + '-' + item.version}
              item={item}
              release={r}
              review={data.businessReview}
              frozen={frozen}
            />
          )}
          {r.state !== 'closed' && r.state !== 'promoted' && r.checks.length > 0 && (
            <h3>上线观察项</h3>
          )}
          {observes &&
            (blocks.length ? (
              <div className="note">
                <strong className="warn">{promotion ? '验证前还需处理' : '交付前还需处理'}</strong>
                {blocks.map((block, i) => (
                  <p key={i}>{block}</p>
                ))}
              </div>
            ) : (
              <p className="note">
                <strong className="good">当前观察项通过，未发现关联的未解决事件。</strong>
              </p>
            ))}
          {r.state !== 'closed' &&
            r.state !== 'promoted' &&
            observedChecks(r).map((id) => {
              const resource = ws.resources.find((r) => r.id === id)
              return resource ? (
                <ResourceRow key={id} resource={resource} compact />
              ) : (
                <p key={id}>资源 {id} 已下线</p>
              )
            })}
        </>
      )}
      {item.releases.length > 1 && (
        <details className="foldout">
          <summary>之前的发布记录 · {item.releases.length - 1}</summary>
          {item.releases
            .slice(0, -1)
            .reverse()
            .map((previous) => (
              <section className="record" key={previous.id}>
                <strong>{releaseText[previous.state]}</strong>
                <Target release={previous} />
                <Records item={item} release={previous} />
              </section>
            ))}
        </details>
      )}
      <div className="separator" />
      <div className="section-title">
        <h3>
          关联事件 <small>{incidents.length}</small>
        </h3>
        {item.status !== 'withdrawn' &&
          allowed(ws.member, 'operator', 'reviewer', 'developer', 'product') && (
            <button
              className="outline small"
              onClick={() => open(<Report close={close} requirement={item.id} />)}
            >
              <Plus size={14} />
              上报事件
            </button>
          )}
      </div>
      {incidents.map((i) => (
        <IncidentRow
          key={i.id}
          incident={i}
          compact
          inspect={() => open(<IncidentDialog id={i.id} close={close} />)}
        />
      ))}
      {!incidents.length && <p className="muted">该需求没有直接关联的事件。</p>}
      <button className="link" onClick={() => go('incidents')}>
        查看环境与其他事件
        <ChevronRight size={14} />
      </button>
      {modal}
    </article>
  )
}
