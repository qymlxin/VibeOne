import { Check } from 'lucide-react'
import {
  allowed,
  canEditCode,
  isActive,
  type Member,
  type Requirement,
  type Role,
  type Run,
  type Track,
} from '../../../packages/contracts/model.ts'
import type { RunSummary } from '../../../packages/contracts/views.ts'
import { useApp, useEndpoint } from './api.ts'
import { Form, MemberSelect, Waiting, value, type Close } from './ui.tsx'
import { ScreenEditor, screenValues } from './wire-review.tsx'
import { revision } from './forms.tsx'
import { roleText } from './labels.ts'
import './sequence.css'

export const trackNames: Record<Track, string> = {
  proposal: '方案共创',
  implementation: '开发与自检',
  inspection: '交叉复核',
}
export const rolesInfo: Record<Role, string> = {
  analyst: '梳理业务边界，提出需求草稿和可测的验收标准。',
  architect: '提出系统设计、接口影响、验证步骤与回退建议。',
  designer: '梳理页面层级、交互状态与原型验证步骤。',
  planner: '依据方案提出带前置关系的开发任务清单。',
  frontend: '在需求专属检出中修改前端代码。',
  backend: '在需求专属检出中修改后端代码。',
  developer: '在需求专属检出中完成开发任务。',
  reviewer: '复核设计或变更，列出问题和依据，供人工评审。',
  qa: '核对验收证据，提出测试用例，指出尚未验证的场景。',
  sre: '复核发布、观察与回滚计划，提出运维建议。',
}
export function suggested(item: Requirement, me: Member): Track | undefined {
  if (item.stage === 'design' && allowed(me, 'product', 'developer')) return 'proposal'
  if (item.stage === 'development' && allowed(me, 'developer')) return 'implementation'
  if (
    ['review', 'codeReview', 'acceptance'].includes(item.stage) &&
    allowed(me, 'developer', 'reviewer')
  )
    return 'inspection'
}
export function sequenceRoles(track: Track, role?: Role): Role[] {
  if (track === 'proposal') return ['designer', 'architect', 'planner']
  if (track === 'inspection') return ['reviewer', 'qa']
  return [role && canEditCode(role) ? role : 'developer', 'reviewer', 'qa']
}
export function SequenceView({ roles, run }: { roles: Role[]; run?: RunSummary }) {
  const current = run?.sequence?.previous.length ?? -1
  const count = current + (run?.status === 'succeeded' ? 1 : 0)
  return (
    <ol className="sequence">
      {roles.map((role, i) => (
        <li
          key={i}
          className={count > i ? 'completed' : i === current && run && isActive(run) ? 'now' : ''}
        >
          <i>{count > i ? <Check size={14} /> : i + 1}</i>
          <div>
            <strong>{roleText[role]}</strong>
            <small>{rolesInfo[role]}</small>
          </div>
          <span>{canEditCode(role) ? '可编辑' : '只读'}</span>
        </li>
      ))}
    </ol>
  )
}
export function AdoptProposal({ item, run, close }: Close & { item: Requirement; run: Run }) {
  const { apply, go } = useApp()
  const design = useEndpoint<Run>('/runs/' + run.sequence!.previous[0])
  const architecture = useEndpoint<Run>('/runs/' + run.sequence!.previous[1])
  const ux = design.data?.result?.design,
    tech = architecture.data?.result?.design
  const plan = run.result!.plan!
  return (
    <Form
      wide
      title="核对方案和任务"
      submit="保存方案与任务"
      close={close}
      disabled={!ux || !tech}
      send={async (form, _, key) => {
        const solution = value(form, 'solution'),
          risks = value(form, 'risks')
        if (solution.length > 12000 || risks.length > 12000)
          throw Error('请将方案和风险分别精简到 12000 字以内')
        await apply(
          {
            type: 'proposal.adopt',
            ...revision(item),
            run: run.id,
            owner: value(form, 'owner'),
            value: {
              solution,
              risks,
              screens: screenValues(form),
              validation: value(form, 'validation'),
            },
          },
          key,
        )
        go('work', item.id, 'design')
      }}
    >
      {!ux || !tech ? (
        <Waiting
          error={design.error ?? architecture.error}
          retry={() => {
            void design.refetch()
            void architecture.refetch()
          }}
        />
      ) : (
        <>
          <p className="note">
            核对后会将修订方案和 {plan.length}{' '}
            项任务一起保存。原有任务会保留，送审前可修改分工与依赖。
          </p>
          <label>
            设计方案
            <textarea
              name="solution"
              required
              rows={7}
              defaultValue={ux.solution + '\n\n' + tech.solution}
            />
          </label>
          <ScreenEditor
            name={item.title}
            initial={ux.screens?.length ? ux.screens : item.designs.at(-1)?.screens}
          />
          <details className="foldout">
            <summary>查看建议验证步骤</summary>
            <p className="text">{ux.validation}</p>
            <p className="text">{tech.validation}</p>
          </details>
          <label>
            实际验证记录
            <textarea
              name="validation"
              required
              maxLength={12000}
              rows={4}
              placeholder="填写已完成的原型走查和验证结果，标明尚未验证的部分"
            />
          </label>
          <label>
            风险与应对
            <textarea
              name="risks"
              required
              rows={3}
              defaultValue={ux.risks + '\n\n' + tech.risks}
            />
          </label>
          <ol className="sequence">
            {plan.map((t, i) => (
              <li key={i}>
                <i>{i + 1}</i>
                <div>
                  {t.title}
                  <small>
                    {roleText[t.role]}
                    {t.after.length ? ' · 前置 ' + t.after.map((j) => j + 1).join('、') : ''}
                  </small>
                </div>
              </li>
            ))}
          </ol>
          <MemberSelect label="初始负责人" />
        </>
      )}
    </Form>
  )
}
