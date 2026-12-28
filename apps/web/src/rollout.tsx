import { useState } from 'react'
import type { Release, Requirement } from '../../../packages/contracts/model.ts'
import { useApp } from './api.ts'
import { Form, value, type Close } from './ui.tsx'
import { revision } from './forms.tsx'
import { asArtifact, toDigest } from '../../../packages/contracts/images.ts'
import { FallbackInput, ImageDestination, fallbackIssue } from './image-target.tsx'
import { RuntimeDestination } from './runtime-target.tsx'
import { useRuntimePreview } from './runtime-preview.ts'
import { NextEnvironment } from './promotion-view.tsx'

type Item = Close & { item: Requirement }
type Change = Item & { release: Release }
export function ReworkForm({ item, close }: Item) {
  const { apply, go } = useApp()
  return (
    <Form
      title={'退回开发 · ' + item.id}
      close={close}
      danger
      submit="确认退回"
      send={async (form, _, key) => {
        await apply(
          { type: 'release.rework', ...revision(item), reason: value(form, 'reason') },
          key,
        )
        go('work', item.id, 'tasks')
      }}
    >
      <p className="note">
        将取消未下发的计划，重开全部 {item.tasks.length} 项任务。
        {item.build ? '再次送审需要新的构建。' : ''}历史审批和证据可回查。
      </p>
      <label>
        退回原因
        <textarea
          required
          name="reason"
          rows={4}
          maxLength={2400}
          placeholder="请说明要修复的问题和再次送审的条件"
        />
      </label>
    </Form>
  )
}
export function PlanForm({ item, close, fixedTarget }: Item & { fixedTarget?: string }) {
  const { ws, apply } = useApp()
  const [id, choose] = useState(
    fixedTarget ?? (ws.environments.find((env) => !env.occupiedBy) ?? ws.environments[0]!).id,
  )
  const env = ws.environments.find((e) => e.id === id)
  const [entry, change] = useState('')
  const image = env?.image
  const selected = item.build?.artifact ?? ''
  const checked = useRuntimePreview(item, env, selected)
  const digest = image ? toDigest(entry, image) : undefined
  const inspected =
    image &&
    ws.resources.find((r) => r.environment === id && r.latest?.image?.uid === image.uid)?.latest
  const age = inspected ? Date.now() - Date.parse(inspected.startedAt) : Infinity
  const recent =
    inspected?.status === 'healthy' && age >= 0 && age <= 600000
      ? inspected.image?.digest
      : undefined
  return (
    <Form
      title={'创建发布计划 · ' + item.id}
      close={close}
      submit="提交审批"
      disabled={
        !env ||
        !!env.businessIssue ||
        !!(image && fallbackIssue(image, selected, entry)) ||
        !!(env.runtime && !checked.preview)
      }
      send={(form, _, key) =>
        apply(
          {
            type: 'release.plan',
            ...revision(item),
            environment: id,
            artifact: selected || value(form, 'artifact'),
            preview: checked.preview,
            fallback:
              checked.fallback ??
              (image && digest ? asArtifact(digest, image) : value(form, 'fallback')),
            strategy: value(form, 'strategy'),
          },
          key,
        )
      }
    >
      <label>
        目标环境
        <select
          name="environment"
          value={id}
          disabled={!!fixedTarget}
          onChange={(e) => {
            choose(e.target.value)
            change('')
          }}
        >
          {ws.environments.map((e) => (
            <option value={e.id} key={e.id}>
              {e.name} · {e.production ? '生产' : '非生产'}
            </option>
          ))}
        </select>
      </label>
      {env && (
        <div className="note">
          {env.businessIssue && <p className="warn">{env.businessIssue}</p>}
          {env.occupiedBy && env.occupiedBy !== item.id && (
            <p className="warn">环境正由 {env.occupiedBy} 占用。可先拟定计划，释放后再批准。</p>
          )}
          <p>
            {env.delivery === 'manual'
              ? '手动演练 · 由运维人员录入结果'
              : '签名流水线 · 仅接受已鉴权回执'}
          </p>
          <p>
            观察项 ·{' '}
            {env.checks.map((id) => ws.resources.find((r) => r.id === id)?.name ?? id).join('、') ||
              '未配置'}
          </p>
          <p>
            {env.production || ws.separateReviews
              ? '需由申请人之外的评审成员批准。'
              : '需由有评审权限的成员批准。'}
          </p>
        </div>
      )}
      {env?.runtime ? (
        <RuntimeDestination target={env.runtime} {...checked.props} />
      ) : image ? (
        <>
          <ImageDestination target={image} artifact={selected} />
          <FallbackInput
            target={image}
            artifact={selected}
            entry={entry}
            change={change}
            recent={recent}
          />
        </>
      ) : (
        <>
          <label>
            发布制品
            {item.build ? (
              <textarea name="artifact" readOnly rows={3} defaultValue={item.build.artifact} />
            ) : (
              <input
                name="artifact"
                required
                maxLength={180}
                placeholder="版本号、镜像摘要或制品标识"
              />
            )}
          </label>
          <label>
            回退制品
            <input
              key={id}
              name="fallback"
              required
              maxLength={180}
              placeholder="上一个可用的稳定版本"
            />
          </label>
        </>
      )}
      <label>
        策略与回滚条件
        <textarea
          name="strategy"
          rows={4}
          maxLength={2400}
          placeholder="发布步骤、观察窗口、停止阈值与回退条件"
          required
        />
      </label>
    </Form>
  )
}
export function Target({ release: r, rollback = false }: { release: Release; rollback?: boolean }) {
  const { ws } = useApp()
  const env = ws.environments.find((e) => e.id === r.environment)
  return (
    <div className="note">
      <div className="clusters">
        <strong>{env?.name ?? r.environment}</strong>
        <span className={r.production ? 'bad' : 'muted'}>
          {r.production ? '生产环境' : '非生产环境'}
        </span>
        <span className="grow" />
        <small>{r.delivery === 'manual' ? '人工记录' : '签名流水线'}</small>
      </div>
      {!rollback && env?.businessIssue && ['approved', 'requested', 'failed'].includes(r.state) && (
        <p className="warn">
          {env.businessIssue}
          {r.state === 'failed'
            ? '请核对流水线结果，必要时申请回滚。'
            : '请评审员退回开发，调整检查项后重新申请。'}
        </p>
      )}
      {r.runtime && r.change && (
        <RuntimeDestination target={r.runtime} change={r.change} rollback={rollback} />
      )}
      {r.image && (
        <ImageDestination target={r.image} artifact={rollback ? r.fallback : r.artifact} />
      )}
      <p>
        <strong>{rollback ? '回滚目标' : '发布制品'} · </strong>
        <code>{rollback ? r.fallback : r.artifact}</code>
      </p>
      <p>
        <strong>{rollback ? '原发布制品' : '回退制品'} · </strong>
        <code>{rollback ? r.artifact : r.fallback}</code>
      </p>
      {r.build && (
        <p>
          构建提交 · <code>{r.build.commit.slice(0, 12)}</code>
        </p>
      )}
      <p className="text">{r.strategy}</p>
      {r.rollbackReason && <p className="text">回滚原因 · {r.rollbackReason}</p>}
    </div>
  )
}
export function DecideForm({ item, release: r, close, changed }: Change & { changed: boolean }) {
  const { ws, apply } = useApp()
  const rollback = r.state === 'rollbackRequested'
  const applicant = rollback ? r.rollbackBy : r.createdBy
  const own = (r.production || ws.separateReviews) && applicant?.id === ws.member.id
  const target = ws.environments.find((env) => env.id === r.environment)
  const occupied = target?.occupiedBy
  const busy = !!occupied && occupied !== item.id
  const mustReturn = own || busy || changed || (!rollback && !!target?.businessIssue)
  const [outcome, choose] = useState<'approve' | 'return'>(mustReturn ? 'return' : 'approve')
  return (
    <Form
      title={rollback ? '审批回滚' : '审批发布'}
      disabled={outcome === 'approve' && mustReturn}
      close={close}
      submit={outcome === 'approve' ? '批准计划' : '退回计划'}
      danger={outcome === 'return'}
      send={(form, _, key) =>
        apply(
          { type: 'release.decide', ...revision(item), outcome, reason: value(form, 'reason') },
          key,
        )
      }
    >
      <Target release={r} rollback={rollback} />
      <p>申请人 · {applicant?.name}</p>
      {busy && <p className="warn">环境由 {occupied} 占用，释放后才能批准。</p>}
      {changed && <p className="warn">发布配置已变化，请先核对路径，或退回重新制定计划。</p>}
      {own && <p className="warn">当前计划需其他评审成员批准，申请人可退回修改。</p>}
      <label>
        审批决定
        <select
          value={outcome}
          name="outcome"
          onChange={(e) => choose(e.target.value as typeof outcome)}
        >
          <option value="approve" disabled={mustReturn}>
            批准
          </option>
          <option value="return">退回</option>
        </select>
      </label>
      <label>
        审批意见
        <textarea required rows={4} name="reason" maxLength={2400} />
      </label>
    </Form>
  )
}
export function DispatchForm({ item, release: r, close }: Change) {
  const { apply, ws } = useApp()
  const rollback = r.state === 'rollbackApproved'
  const verb = rollback ? '回滚' : '部署'
  return (
    <Form
      title={'核对' + verb + '目标 · ' + item.id}
      close={close}
      danger={r.production || rollback}
      disabled={!rollback && !!ws.environments.find((e) => e.id === r.environment)?.businessIssue}
      submit={'确认下发' + verb}
      send={(_, __, key) => apply({ type: 'release.dispatch', ...revision(item) }, key)}
    >
      <Target release={r} rollback={rollback} />
      <p>
        {r.delivery === 'manual'
          ? '这是非生产演练。确认后进入等待人工回执状态，不会向外部系统发送指令。'
          : '确认后将向环境绑定的流水线发送一次签名指令。下发结果不确定时请核对流水线，系统不会自动重复部署。'}
      </p>
    </Form>
  )
}
export function ReceiptForm({ item, release: r, close }: Change) {
  const { apply } = useApp()
  const attempt = r.attempts.at(-1)!
  return (
    <Form
      title="记录非生产回执"
      close={close}
      submit="保存回执"
      send={(form, _, key) =>
        apply(
          {
            type: 'release.receipt',
            ...revision(item),
            attempt: attempt.id,
            success: value(form, 'result') === 'success',
            evidence: value(form, 'evidence'),
          },
          key,
        )
      }
    >
      <Target release={r} rollback={attempt.action === 'rollback'} />
      <label>
        执行结果
        <select required name="result" defaultValue="">
          <option value="" disabled>
            请选择实际结果
          </option>
          <option value="success">成功</option>
          <option value="failed">失败</option>
        </select>
      </label>
      <label>
        执行证据
        <textarea
          required
          name="evidence"
          rows={4}
          maxLength={2400}
          placeholder="演练记录、流水线地址或失败详情"
        />
      </label>
    </Form>
  )
}
export function RollbackForm({ item, release: r, close }: Change) {
  const { apply } = useApp()
  return (
    <Form
      title="申请回滚"
      submit="提交回滚审批"
      danger
      close={close}
      send={(form, _, key) =>
        apply({ type: 'release.rollback', ...revision(item), reason: value(form, 'reason') }, key)
      }
    >
      <Target release={r} rollback />
      <p>回滚需要重新审批。收到成功回执后，需求会返回开发阶段并重开全部任务。</p>
      <label>
        回滚原因
        <textarea required name="reason" rows={4} maxLength={2400} />
      </label>
    </Form>
  )
}
export function CloseForm({ item, release: r, close }: Change) {
  const { apply, ws } = useApp()
  const next = r.promotion?.path[r.promotion.index + 1]
  return (
    <Form
      title={(next ? '通过本环境 · ' : '确认交付 · ') + item.id}
      submit={next ? '保存验证记录' : '完成交付'}
      close={close}
      send={(form, _, key) => {
        const ref = { ...revision(item), evidence: value(form, 'evidence') }
        return apply(
          next
            ? { type: 'release.promote', ...ref, nextEnvironment: next }
            : { type: 'release.close', ...ref },
          key,
        )
      }}
    >
      <Target release={r} />
      {next ? (
        <NextEnvironment name={ws.environments.find((t) => t.id === next)?.name ?? next} />
      ) : (
        <p>确认时会重新检查观察项和未解决事件。通过后保存交付档案，项目成员可下载。</p>
      )}
      <label>
        {next ? '本环境验证结论' : '上线观察结论'}
        <textarea
          required
          name="evidence"
          rows={4}
          maxLength={2400}
          placeholder="实际观察时长、关键指标和业务验证结果"
        />
      </label>
    </Form>
  )
}
