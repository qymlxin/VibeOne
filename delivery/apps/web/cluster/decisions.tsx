import {
  allowed,
  acceptanceProgress,
  reviewConflict,
  type AcceptanceCheck,
  type Decision,
  type Requirement,
} from '../../../packages/contracts/model.ts'
import { useApp } from '../src/api.ts'
import { value } from '../src/ui.tsx'
import { stagesText, when, releaseText, type Tab } from '../src/labels.ts'
import { useEdit, line, note, revision } from './forms.tsx'

interface Props {
  item: Requirement
  visit: (tab: Tab) => void
}
const verdicts = { passed: '通过', blocked: '阻塞', failed: '失败' }

function Decisions({ list }: { list: Decision[] }) {
  if (!list.length) return <p>暂无评审记录。</p>
  return [...list].reverse().map((d, i) => (
    <div key={i} className="cluster-entry">
      <strong>
        {d.stage === 'rollback' ? '回滚' : stagesText[d.stage]} ·{' '}
        {d.outcome === 'approve' ? '已通过' : '已退回'}
      </strong>
      <small>
        　{d.actor.name} · {when(d.at)} · 修订 {d.revision}
      </small>
      <p className="cluster-prose">{d.reason}</p>
      {d.evidence && <p>变更证据 · {d.evidence}</p>}
      {d.reopened?.length ? <p>重新打开 · {d.reopened.join('、')}</p> : null}
      {d.acceptance && (
        <details>
          <summary>验收记录</summary>
          {d.acceptance.checks.map((c, j) => (
            <p key={j}>
              {d.acceptance!.criteria[c.criterion]} · {verdicts[c.verdict]} · {c.actor.name} ·{' '}
              {c.evidence}
            </p>
          ))}
        </details>
      )}
    </div>
  ))
}

export function Review({ item, visit }: Props) {
  const {
    ws: { member },
  } = useApp()
  const edit = useEdit()
  const stage = item.stage
  const signing = stage === 'review' || stage === 'codeReview' || stage === 'acceptance'
  const conflict = reviewConflict(item, member.id)
  const reviewer = allowed(member, 'reviewer') && !conflict
  const checks = new Map(
    item.checks?.filter((c) => c.revision === item.submittedRevision).map((c) => [c.criterion, c]),
  )
  const canApprove = stage !== 'acceptance' || acceptanceProgress(item).complete
  const rev = revision(item)
  function decide(outcome: 'approve' | 'return') {
    const reject = outcome === 'return'
    const reopen = reject && stage !== 'review'
    edit({
      title: (reject ? '退回' : '通过') + stagesText[stage],
      submit: reject ? '确认退回' : '确认通过',
      danger: reject,
      fields: (
        <>
          <p>
            {item.id} · {item.title} · 送审修订 {item.submittedRevision}
          </p>
          {note('评审意见')}
          {reopen && (
            <fieldset className="cluster-checks">
              <legend>重开任务（依赖它的下游任务也会重开）</legend>
              {item.tasks.map((t) => (
                <label key={t.id}>
                  <input type="checkbox" name="reopened" value={t.id} />
                  {t.title}
                </label>
              ))}
            </fieldset>
          )}
        </>
      ),
      command: (f) => {
        const reopened = f.getAll('reopened').map(String)
        if (reopen && !reopened.length) throw Error('请选择至少一项需重做的任务')
        return {
          type: 'review.decide',
          ...rev,
          outcome,
          reason: value(f, 'reason'),
          ...(reopen && { reopened }),
        }
      },
      after: () =>
        visit(
          reject || stage === 'review' ? 'design' : stage === 'acceptance' ? 'delivery' : 'tasks',
        ),
    })
  }
  return (
    <section className="cluster-sheet">
      {signing && (
        <>
          <div className="cluster-title">
            <h3>
              {stagesText[stage]} · 修订 {item.submittedRevision}
            </h3>
            <button className="outline" onClick={() => visit('design')}>
              查看方案与任务
            </button>
          </div>
          <small>提交人 · {item.submittedBy?.name}</small>
          {item.evidence && <p>变更证据 · {item.evidence}</p>}
          {stage === 'acceptance' && (
            <>
              <h3>逐项验收</h3>
              {item.criteria.map((criterion, i) => {
                const check = checks.get(i)
                return (
                  <div key={i} className="cluster-entry">
                    <div className="cluster-title">
                      <strong>
                        {i + 1}. {criterion}
                      </strong>
                      {reviewer && (
                        <button
                          className="outline small"
                          onClick={() =>
                            edit({
                              title: '记录验收',
                              submit: '保存结论',
                              fields: (
                                <>
                                  <p>{criterion}</p>
                                  <label>
                                    结论
                                    <select name="verdict" required defaultValue="">
                                      <option disabled value="">
                                        请选择结论
                                      </option>
                                      {Object.entries(verdicts).map(([v, label]) => (
                                        <option key={v} value={v}>
                                          {label}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  {note('实测证据', 'evidence')}
                                </>
                              ),
                              command: (f) => ({
                                type: 'review.check',
                                ...rev,
                                criterion: i,
                                verdict: value(f, 'verdict') as AcceptanceCheck['verdict'],
                                evidence: value(f, 'evidence'),
                              }),
                            })
                          }
                        >
                          {check ? '重新验收' : '记录验收'}
                        </button>
                      )}
                    </div>
                    {check ? (
                      <p>
                        {verdicts[check.verdict]} · {check.actor.name} · {check.evidence}
                      </p>
                    ) : (
                      <small>待验收</small>
                    )}
                  </div>
                )
              })}
            </>
          )}
          {reviewer ? (
            <div className="cluster-actions">
              <button className="primary" disabled={!canApprove} onClick={() => decide('approve')}>
                通过{stagesText[stage]}
              </button>
              <button className="outline" onClick={() => decide('return')}>
                退回
              </button>
              {!canApprove && <small>全部验收标准通过后可签署。</small>}
            </div>
          ) : (
            <p>
              {conflict ? '本轮参与人不能自审，等待其他评审人签署。' : '等待评审人员独立签署。'}
            </p>
          )}
          <div className="separator" />
        </>
      )}
      <h3>评审记录</h3>
      <Decisions list={item.decisions} />
    </section>
  )
}

export function Delivery({ item, visit }: Props) {
  const {
    ws: { member },
  } = useApp()
  const edit = useEdit()
  const rev = revision(item)
  const release = item.releases.at(-1)
  const state = release?.state
  const onDuty = allowed(member, 'operator')
  const rollback = state === 'rollbackRequested'
  const applicant = rollback ? release?.rollbackBy : release?.createdBy
  const attempt = release?.attempts.at(-1)
  const mayPlan =
    item.stage === 'release' && (!state || state === 'rejected' || state === 'rolledBack')
  const dispatch = state === 'approved' || state === 'rollbackApproved'
  const receipt = state === 'deploying' || state === 'rollingBack'
  const sign = state === 'requested' || rollback
  const recovery = state === 'observing' || state === 'failed' || state === 'rollbackFailed'
  function decide(outcome: 'approve' | 'return') {
    const label = (outcome === 'approve' ? '批准' : '退回') + (rollback ? '回滚' : '发布')
    edit({
      title: label,
      submit: '确认' + label,
      fields: (
        <>
          <p>
            {item.id} · {rollback ? release?.fallback : release?.artifact} · 手工验证
          </p>
          {note('审批意见')}
        </>
      ),
      command: (f) => ({ type: 'release.decide', ...rev, outcome, reason: value(f, 'reason') }),
    })
  }
  return (
    <section className="cluster-sheet">
      <h3>手工验证 · 非生产环境</h3>
      <p>下发后由运维人员在外部执行操作，返回此处记录结果。平台不会直接变更环境。</p>
      {!['release', 'observation', 'done'].includes(item.stage) && (
        <p>通过验收后可提交发布计划。</p>
      )}
      {release && (
        <div className="cluster-entry">
          <strong>
            {releaseText[release.state]} · {release.createdBy.name}
          </strong>{' '}
          <time>{when(release.at)}</time>
          <p>制品 · {release.artifact}</p>
          <p>回退 · {release.fallback}</p>
          <p>验证策略 · {release.strategy}</p>
          {release.rollbackReason && <p>回滚原因 · {release.rollbackReason}</p>}
          {release.attempts.map((a) => (
            <p key={a.id}>
              {a.action === 'deploy' ? '发布' : '回滚'} · {a.actor.name} ·{' '}
              {a.state === 'waiting' ? '待回执' : a.state === 'succeeded' ? '成功' : '失败'}{' '}
              {a.evidence}
            </p>
          ))}
          {release.observed && <p>观察记录 · {release.observed}</p>}
        </div>
      )}
      <div className="cluster-actions">
        {mayPlan &&
          (allowed(member, 'developer', 'operator') ? (
            <button
              className="primary"
              onClick={() =>
                edit({
                  title: '提交发布计划',
                  submit: '申请发布',
                  fields: (
                    <>
                      {line('发布制品', 'artifact')}
                      {line('回退制品', 'fallback')}
                      {note('验证策略', 'strategy')}
                    </>
                  ),
                  command: (f) => ({
                    type: 'release.plan',
                    ...rev,
                    environment: 'manual',
                    artifact: value(f, 'artifact'),
                    fallback: value(f, 'fallback'),
                    strategy: value(f, 'strategy'),
                  }),
                })
              }
            >
              提交发布计划
            </button>
          ) : (
            <p>等待开发或运维人员提出计划。</p>
          ))}
        {sign &&
          (allowed(member, 'reviewer') && member.id !== applicant?.id ? (
            <>
              <button className="primary" onClick={() => decide('approve')}>
                批准{rollback ? '回滚' : '发布'}
              </button>
              <button className="outline" onClick={() => decide('return')}>
                退回申请
              </button>
            </>
          ) : (
            <p>等待申请人之外的评审人员审批。</p>
          ))}
        {(dispatch || receipt || recovery) && !onDuty && <p>等待运维人员继续处理。</p>}
        {dispatch && onDuty && (
          <button
            className="primary"
            onClick={() =>
              edit({
                title: state === 'approved' ? '下发发布' : '下发回滚',
                submit: '确认下发',
                fields: (
                  <p>
                    手工验证 · {state === 'approved' ? release?.artifact : release?.fallback}
                    。下发后请人工执行并回填结果。
                  </p>
                ),
                command: () => ({ type: 'release.dispatch', ...rev }),
              })
            }
          >
            下发{state === 'approved' ? '发布' : '回滚'}
          </button>
        )}
        {receipt && attempt && onDuty && (
          <button
            className="primary"
            onClick={() =>
              edit({
                title: '记录回执',
                submit: '确认回执',
                fields: (
                  <>
                    <p>
                      {attempt.action === 'deploy' ? '发布' : '回滚'} · {attempt.id}
                    </p>
                    <label>
                      执行结果
                      <select required name="result" defaultValue="">
                        <option disabled value="">
                          请选择结果
                        </option>
                        <option value="success">成功</option>
                        <option value="failure">失败</option>
                      </select>
                    </label>
                    {note('执行证据', 'evidence')}
                  </>
                ),
                command: (f) => ({
                  type: 'release.receipt',
                  ...rev,
                  attempt: attempt.id,
                  success: value(f, 'result') === 'success',
                  evidence: value(f, 'evidence'),
                }),
              })
            }
          >
            记录回执
          </button>
        )}
        {state === 'observing' && onDuty && (
          <button
            className="primary"
            onClick={() =>
              edit({
                title: '完成交付',
                submit: '确认交付',
                fields: note('观察证据', 'evidence'),
                command: (f) => ({ type: 'release.close', ...rev, evidence: value(f, 'evidence') }),
              })
            }
          >
            完成交付
          </button>
        )}
        {recovery && onDuty && (
          <button
            className="outline"
            onClick={() =>
              edit({
                title: '申请回滚',
                submit: '确认申请',
                fields: (
                  <>
                    <p>回滚至 {release?.fallback}，成功后全部任务将重新打开。</p>
                    {note('回滚原因')}
                  </>
                ),
                command: (f) => ({ type: 'release.rollback', ...rev, reason: value(f, 'reason') }),
              })
            }
          >
            申请回滚
          </button>
        )}
        {item.stage === 'release' &&
          (mayPlan || state === 'approved' || state === 'requested') &&
          allowed(member, 'reviewer') && (
            <button
              className="outline"
              onClick={() =>
                edit({
                  title: '退回开发',
                  submit: '确认退回',
                  danger: true,
                  fields: (
                    <>
                      <p>当前计划将结束，全部任务将重新打开。</p>
                      {note('退回原因')}
                    </>
                  ),
                  command: (f) => ({ type: 'release.rework', ...rev, reason: value(f, 'reason') }),
                  after: () => visit('design'),
                })
              }
            >
              退回开发
            </button>
          )}
      </div>
      <Decisions
        list={item.decisions.filter((d) => d.stage === 'release' || d.stage === 'rollback')}
      />
    </section>
  )
}
