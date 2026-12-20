import { useState } from 'react'
import { allowed, type Requirement, type Release } from '../../../packages/contracts/model.ts'
import type { BusinessReview } from '../../../packages/contracts/views.ts'
import { businessLabel } from '../../../packages/contracts/resource-labels.ts'
import { useApp } from './api.ts'
import { Form, value } from './ui.tsx'
import { revision } from './forms.tsx'

interface Props {
  item: Requirement
  release: Release
  review: BusinessReview
  frozen: boolean
}
export function BusinessApproval({ item, release, review, frozen }: Props) {
  const { ws, go, apply } = useApp()
  const [open, show] = useState(false)
  const [fingerprint, select] = useState('')
  const [verified, verify] = useState(false)
  const choice = review.choices.find((c) => c.resourceRevision === fingerprint)
  const target = ws.environments.find((e) => e.id === release.environment)
  const attempt = release.attempts.at(-1)!
  function close() {
    show(false)
    select('')
    verify(false)
  }
  return (
    <section className="note">
      <strong>补充业务验收</strong>
      <p>本计划在升级前已上线。补充验收仅对本次部署生效，保留原观察项和回滚目标。</p>
      {!review.configured ? (
        <>
          <p className="warn">
            请管理员在接入配置中新增同环境的 HTTP 检查，选择 JSON 字段或纯文本匹配，使用新资源编号。
          </p>
          {allowed(ws.member, 'admin') && (
            <button className="link" onClick={() => go('connections', 'http')}>
              配置 HTTP 检查
            </button>
          )}
        </>
      ) : !review.canApprove ? (
        <p className="warn">请由原申请人和下发人之外的评审员核对并批准。</p>
      ) : (
        <button className="outline" disabled={frozen} onClick={() => show(true)}>
          审批补充检查
        </button>
      )}
      {open && review.canApprove && (
        <Form
          title={'审批补充检查 · ' + item.id}
          submit="确认批准"
          close={close}
          disabled={frozen || !choice || !verified}
          send={(form, _, key) => {
            if (!choice || !verified) throw Error('请先选择并核对业务检查。')
            return apply(
              {
                type: 'release.supplement',
                ...revision(item),
                attempt: attempt.id,
                resource: choice.resource,
                resourceRevision: choice.resourceRevision,
                reason: value(form, 'reason'),
              },
              key,
            )
          }}
        >
          <div className="note">
            <strong>
              {target?.name} · {release.environment}
            </strong>
            <p>部署尝试</p>
            <code>{attempt.id}</code>
            <p>仅可批准一次。原发布和回滚目标保留。</p>
          </div>
          <label>
            补充检查
            <select
              name="resourceRevision"
              aria-label="补充检查"
              required
              value={choice?.resourceRevision ?? ''}
              onChange={(e) => {
                select(e.target.value)
                verify(false)
              }}
            >
              <option value="">请选择业务检查</option>
              {review.choices.map((c) => (
                <option key={c.resource} value={c.resourceRevision}>
                  {ws.resources.find((r) => r.id === c.resource)?.name} · {c.resource}
                </option>
              ))}
            </select>
          </label>
          {choice && (
            <div className="note">
              <strong>
                {businessLabel(choice.kind)} · {choice.resource}
              </strong>
              <p>资源指纹</p>
              <code>{choice.resourceRevision}</code>
            </div>
          )}
          <label>
            审批依据
            <textarea
              name="reason"
              required
              rows={3}
              maxLength={2400}
              placeholder="说明该检查如何验证本次业务变更"
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              required
              disabled={!choice}
              checked={!!choice && verified}
              onChange={(e) => verify(e.target.checked)}
            />
            已与主机核对检查地址、规则和完整资源指纹
          </label>
        </Form>
      )}
    </section>
  )
}
