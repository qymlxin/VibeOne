import type { OpenDraft } from '../../../packages/contracts/intake-drafts.ts'
import { DraftEvidence } from './draft-dialogs.tsx'
import { useRef, useState } from 'react'
import {
  acceptanceProgress,
  reviewConflict,
  taskRoles,
  type Brief,
  type Build,
  type Definition,
  type DesignInput,
  type Requirement,
  type Task,
  type TaskRole,
} from '../../../packages/contracts/model.ts'
import { Form, MemberSelect, lines, value, type Close } from './ui.tsx'
import { ReplyEvidence } from './replies-view.tsx'
import type { ReplyRow } from '../../../packages/contracts/reply-page.ts'
import { OriginField } from './follow-view.tsx'
import { QuestionField } from './clarify-view.tsx'
import { clarifyingMax } from '../../../packages/contracts/clarifications.ts'
import { ScreenEditor, screenValues } from './wire-review.tsx'
import { TaskOwner, candidates } from './assignment.tsx'
import { CriteriaPanel, CriterionPicker, RemovalWarning } from './criteria-view.tsx'
import { ReworkPreview } from './rework-view.tsx'
import { ReviewWarning } from './review-threads-view.tsx'
import { Reviewers } from './reviewers.tsx'
import { reviewerOptions } from '../../../packages/contracts/reviewer-options.ts'
import { pendingFindings } from '../../../packages/contracts/review-threads.ts'
import { BuildPanel } from './build.tsx'
import { useApp } from './api.ts'
import { priorityText, roleText, stagesText } from './labels.ts'

export type Draft = Partial<Brief> & { questions?: string[] }
export const revision = ({ id, version }: { id: string; version: number }) => ({ id, version })
type Edit = Close & { item: Requirement }

export function DefinitionForm({
  item,
  origin,
  sourceReply,
  initial,
  fromDraft,
  items = fromDraft?.entries.map((e) => e.id) ?? [],
  close,
}: Close & {
  item?: Requirement
  origin?: Pick<Requirement, 'id' | 'version' | 'title'>
  sourceReply?: ReplyRow
  initial?: Draft
  fromDraft?: OpenDraft
  items?: string[]
}) {
  const { apply, go } = useApp()
  const draft = fromDraft?.draft ?? initial ?? item
  return (
    <Form
      wide
      close={close}
      title={
        item ? '编辑需求' : origin ? '新建跟进需求' : items.length ? '从收件创建需求' : '新建需求'
      }
      submit={item ? '保存修改' : origin ? '创建跟进需求' : '创建需求'}
      success={item ? '已保存需求' : '需求已创建'}
      send={async (form, _, key) => {
        const data: Definition = {
          title: value(form, 'title'),
          description: value(form, 'description'),
          criteria: lines(form, 'criteria'),
          priority: Number(value(form, 'priority')) as Definition['priority'],
          owner: value(form, 'owner'),
          due: value(form, 'due') || undefined,
        }
        if (
          !data.criteria.length ||
          data.criteria.length > 30 ||
          data.criteria.some((c) => c.length > 2400)
        )
          throw Error('请填写 1–30 条验收标准，每条最多 2400 字')
        const questions = lines(form, 'questions')
        if (
          questions.length + (item?.clarifications?.length ?? 0) > clarifyingMax ||
          questions.some((q) => q.length > 480)
        )
          throw Error('最多保留 15 条问题，每条不超过 480 个字符')
        const additions = questions.length ? { questions } : {}
        if (item)
          return apply(
            { type: 'requirement.update', ...revision(item), value: data, ...additions },
            key,
          )
        const follows = origin
          ? {
              ...revision(origin),
              reason: value(form, 'followReason'),
              reply: sourceReply && revision(sourceReply),
            }
          : undefined
        if (follows && !follows.reason) throw Error('请填写跟进原因')
        const result = await apply(
          {
            type: 'requirement.create',
            value: data,
            items,
            follows,
            draft: fromDraft?.draft.receipt.request,
            ...additions,
          },
          key,
        )
        go('work', result.id)
      }}
    >
      {!!items.length && (
        <div className="note info">创建后保留 {items.length} 条原始消息，便于回查。</div>
      )}
      {fromDraft && <DraftEvidence record={fromDraft} />}
      {sourceReply && <ReplyEvidence row={sourceReply} />}
      {origin && <OriginField item={origin} />}
      <label>
        需求标题
        <input
          name="title"
          placeholder="用一句话描述期望的变化"
          defaultValue={draft?.title}
          required
          maxLength={180}
        />
      </label>
      <label>
        需求说明
        <textarea
          name="description"
          rows={5}
          placeholder="谁在什么场景下遇到了什么问题？这次要解决哪些问题？"
          defaultValue={draft?.description}
          required
          maxLength={12000}
        />
      </label>
      <label>
        验收标准
        <textarea
          name="criteria"
          rows={3}
          placeholder="每行一个可验证的结果"
          defaultValue={draft?.criteria?.join('\n')}
          required
        />
      </label>
      <QuestionField
        initial={fromDraft?.draft.questions ?? initial?.questions}
        kept={item?.clarifications?.length}
      />
      <div className="field-grid">
        <MemberSelect selected={item?.owner} />
        <label>
          优先级
          <select name="priority" defaultValue={item?.priority ?? 2}>
            {priorityText.map((p, i) => (
              <option value={i} key={i}>
                P{i} · {p}
              </option>
            ))}
          </select>
        </label>
        <label>
          目标日期（可选）
          <input name="due" type="date" defaultValue={item?.due} />
        </label>
      </div>
    </Form>
  )
}

export function DesignForm({ item, initial, close }: Edit & { initial?: DesignInput }) {
  const { apply, go } = useApp()
  const draft = initial ?? item.designs.at(-1),
    next = item.designs.length + 1
  return (
    <Form
      title={'编写方案 v' + next}
      submit={'保存为 v' + next}
      wide
      close={close}
      send={async (form, _, key) => {
        await apply(
          {
            type: 'design.save',
            ...revision(item),
            value: {
              screens: screenValues(form),
              solution: value(form, 'solution'),
              risks: value(form, 'risks'),
              validation: value(form, 'validation'),
            },
          },
          key,
        )
        go('work', item.id, 'design')
      }}
    >
      <div className="note">
        {initial ? '请核对 AI 建议与实际验证记录。' : ''}
        保存后创建独立版本，保留以前的方案和评审结论。
      </div>
      <label>
        设计方案
        <textarea
          name="solution"
          rows={6}
          required
          maxLength={12000}
          defaultValue={draft?.solution}
          placeholder="范围、用户流程、接口、数据与关键技术选择"
        />
      </label>
      <ScreenEditor
        name={item.title}
        initial={draft?.screens?.length ? draft.screens : item.designs.at(-1)?.screens}
      />
      {initial && (
        <details className="foldout">
          <summary>查看建议验证步骤</summary>
          <p className="text">{initial.validation}</p>
        </details>
      )}
      <label>
        原型与验证记录
        <textarea
          name="validation"
          rows={4}
          required
          maxLength={12000}
          defaultValue={initial ? undefined : draft?.validation}
          placeholder="附上原型地址，记录页面状态走查和技术验证结果"
        />
      </label>
      <label>
        风险与应对
        <textarea
          name="risks"
          rows={3}
          required
          maxLength={12000}
          defaultValue={draft?.risks}
          placeholder="列出风险、检测方法与回退措施"
        />
      </label>
    </Form>
  )
}
export function TaskForm({ item, task, close }: Edit & { task?: Task }) {
  const { apply, go, ws } = useApp()
  const [role, selectRole] = useState<TaskRole>(task?.role ?? 'developer')
  const choices = item.tasks.filter((t) => t.id !== task?.id)
  return (
    <Form
      title={task ? '编辑任务 ' + task.id : '新建任务'}
      submit={task ? '保存任务' : '添加任务'}
      disabled={!candidates(ws.members, role).length}
      close={close}
      send={async (form, _, key) => {
        await apply(
          {
            type: 'task.save',
            ...revision(item),
            taskId: task?.id,
            value: {
              title: value(form, 'title'),
              owner: value(form, 'owner'),
              role: value(form, 'role') as TaskRole,
              dependencies: form.getAll('after').map(String),
              criterionIndices: form.getAll('criterionIndices').map(Number),
            },
          },
          key,
        )
        go('work', item.id, 'tasks')
      }}
    >
      <label>
        任务名称
        <input
          name="title"
          required
          maxLength={180}
          defaultValue={task?.title}
          placeholder="说明这项任务的交付结果"
        />
      </label>
      <div className="field-grid">
        <label>
          开发角色
          <select name="role" value={role} onChange={(e) => selectRole(e.target.value as TaskRole)}>
            {taskRoles.map((r) => (
              <option value={r} key={r}>
                {roleText[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          负责人
          <TaskOwner role={role} selected={task?.owner} />
        </label>
      </div>
      <CriterionPicker criteria={item.criteria} tasks={item.tasks} task={task} />
      {choices.length > 0 && (
        <div>
          <h3>前置任务</h3>
          <p className="muted">勾选的任务全部完成后，才能开始这项工作。</p>
          {choices.map((t) => (
            <label className="check" key={t.id}>
              <input
                type="checkbox"
                name="after"
                value={t.id}
                defaultChecked={task?.dependencies.includes(t.id)}
              />
              <code>{t.id}</code>
              {t.title}
            </label>
          ))}
        </div>
      )}
    </Form>
  )
}
export type TaskOperation = 'remove' | 'todo' | 'doing' | 'done'
export function MoveTaskForm({
  item,
  task,
  action,
  close,
}: Edit & { task: Task; action: TaskOperation }) {
  const { apply, ws } = useApp()
  const verb = { remove: '移除任务', todo: '重开任务', doing: '开始任务', done: '完成任务' }[action]
  return (
    <Form
      title={verb + ' · ' + task.id}
      submit={verb}
      close={close}
      danger={action === 'remove' || action === 'todo'}
      send={(form, _, key) =>
        apply(
          action === 'remove'
            ? { type: 'task.remove', ...revision(item), taskId: task.id }
            : {
                type: 'task.move',
                ...revision(item),
                taskId: task.id,
                status: action,
                evidence: value(form, 'evidence') || undefined,
              },
          key,
        )
      }
    >
      <div className="note">{task.title}</div>
      {action === 'remove' && (
        <>
          <p>该任务将从当前计划中移除，已送审的历史版本会保留。</p>
          <RemovalWarning criteria={item.criteria} tasks={item.tasks} id={task.id} />
        </>
      )}
      {action === 'todo' && (
        <ReworkPreview tasks={item.tasks} members={ws.members} manual={task.id} />
      )}
      {action === 'done' && (
        <label>
          完成证据
          <textarea
            required
            name="evidence"
            rows={4}
            maxLength={2400}
            placeholder="提交编号、测试报告或其他可核查的结果"
          />
        </label>
      )}
    </Form>
  )
}
export function SubmitForm({
  item,
  close,
  build,
  stale,
  changed,
}: Edit & { build?: Build; stale?: boolean; changed?: boolean }) {
  const { apply, go, ws } = useApp()
  const first = item.stage === 'definition',
    design = item.stage === 'design'
  const title = first ? '确认需求' : design ? '提交方案评审' : '提交代码评审'
  return (
    <Form
      title={title}
      close={close}
      submit={title}
      send={async (form, _, key) => {
        const id = revision(item)
        await apply(
          first
            ? { type: 'requirement.confirm', ...id }
            : {
                type: 'review.submit',
                ...id,
                build: build?.id,
                evidence: value(form, 'evidence') || undefined,
              },
          key,
        )
        go('work', item.id, 'design')
      }}
    >
      <div className="note">
        <strong>
          {item.id} · {item.title}
        </strong>
        <p>
          {first
            ? '确认后锁定本次范围、澄清结论和验收标准，进入方案设计。'
            : design
              ? '提交后冻结方案 v' +
                item.designs.length +
                ' 和 ' +
                item.tasks.length +
                ' 项任务，等待人工评审。'
              : '全部任务已完成，请提供本次送审的变更证据。'}
        </p>
      </div>
      {!first && <Reviewers item={item} preview stale={stale} changed={changed} />}
      {!first && <CriteriaPanel criteria={item.criteria} tasks={item.tasks} members={ws.members} />}
      {first && (
        <ul className="criteria">
          {item.criteria.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      )}
      {design &&
        item.tasks.map((t) => (
          <p key={t.id}>
            {t.id} · {t.title}
          </p>
        ))}
      {build && <BuildPanel item={item} build={build} />}
      {!first && !design && (
        <label>
          变更证据
          <textarea
            required
            name="evidence"
            maxLength={2400}
            rows={4}
            placeholder="准确的版本、提交或合并请求链接"
          />
        </label>
      )}
    </Form>
  )
}
export function ReviewForm({ item, close, viewFindings }: Edit & { viewFindings: () => void }) {
  const { apply, go, ws, workspaceStale } = useApp()
  const conflict = ws.separateReviews ? reviewConflict(item, ws.member.id) : undefined
  const progress = item.stage === 'acceptance' ? acceptanceProgress(item) : undefined
  const toFindings = useRef(false)
  const pending = pendingFindings(item).length
  const incomplete = !!(progress && !progress.complete) || pending > 0
  const own = !!conflict
  const eligible = own
    ? (reviewerOptions(item, ws.members, ws.separateReviews)?.eligible ?? [])
    : []
  const explanation = {
    submitter: '你是本次送审人',
    author: '你是本版方案作者',
    finisher: '你完成了本轮任务',
  }
  const [outcome, set] = useState<'approve' | 'return'>(own || incomplete ? 'return' : 'approve')
  const change = outcome === 'return' && item.stage !== 'review'
  return (
    <Form
      focusAfterClose={() =>
        toFindings.current ? document.querySelector<HTMLElement>('.finding-board') : undefined
      }
      title={stagesText[item.stage] + ' · ' + item.id}
      submit={outcome === 'approve' ? '确认通过' : '确认退回'}
      danger={outcome === 'return'}
      close={close}
      send={async (form, _, key) => {
        const reopened = change ? form.getAll('reopened').map(String) : undefined
        if (change && !reopened?.length) throw Error('请至少选择一项需要返工的任务')
        await apply(
          {
            type: 'review.decide',
            ...revision(item),
            reason: value(form, 'reason'),
            outcome,
            reopened,
          },
          key,
        )
        go(
          'work',
          item.id,
          outcome === 'return'
            ? change
              ? 'tasks'
              : 'design'
            : item.stage === 'review'
              ? 'tasks'
              : item.stage === 'codeReview'
                ? 'overview'
                : 'delivery',
        )
      }}
    >
      <div className="note">
        <strong>{item.title}</strong>
        <p>
          方案 v{item.designs.length} · {item.tasks.length} 项任务 · {item.submittedBy?.name} 送审
        </p>
        {item.evidence && <p className="text">{item.evidence}</p>}
      </div>
      {item.build && <BuildPanel item={item} build={item.build} />}
      <CriteriaPanel
        criteria={item.criteria}
        tasks={item.tasks}
        members={ws.members}
        frozen={item.stage === 'review'}
      />
      {pending > 0 && (
        <ReviewWarning
          count={pending}
          view={() => {
            toFindings.current = true
            close()
            viewFindings()
          }}
        />
      )}
      {progress && (
        <div className={incomplete ? 'warn' : 'note'} role="status">
          已通过 {progress.passed} / {progress.total} 条验收标准。
          {incomplete ? '请完成逐条验收或退回修改。' : ''}
          <button
            type="button"
            className="link"
            onClick={() => {
              close()
              go('work', item.id, 'overview')
            }}
          >
            查看验收标准
          </button>
        </div>
      )}
      {conflict && (
        <p className="warn text" role="status">
          {explanation[conflict]}，可以退回修改。
          {workspaceStale
            ? '评审名单暂不可用，请刷新后核对。'
            : eligible.length
              ? '可由' +
                eligible
                  .slice(0, 3)
                  .map((m) => m.name)
                  .join('、') +
                (eligible.length > 3 ? '等成员' : '') +
                '通过。'
              : '暂无可审批成员，请联系管理员增配独立评审人。'}
        </p>
      )}
      <label>
        评审结论
        <select
          name="outcome"
          value={outcome}
          onChange={(e) => set(e.target.value as typeof outcome)}
        >
          <option value="approve" disabled={own || incomplete}>
            通过
          </option>
          <option value="return">退回修改</option>
        </select>
      </label>
      {change && (
        <ReworkPreview
          tasks={item.tasks}
          members={ws.members}
          acceptance={
            item.stage === 'acceptance'
              ? {
                  criteria: item.criteria,
                  checks: item.checks ?? [],
                  revision: item.submittedRevision,
                }
              : undefined
          }
        />
      )}
      <label>
        评审意见
        <textarea
          name="reason"
          rows={4}
          required
          maxLength={2400}
          placeholder="依据验收标准说明结论，列出必要的改动"
        />
      </label>
    </Form>
  )
}
