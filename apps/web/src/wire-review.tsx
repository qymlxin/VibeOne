import { useState } from 'react'
import { PanelTop, Play } from 'lucide-react'
import { allowed, type Requirement, type Design } from '../../../packages/contracts/model.ts'
import {
  completeWalkthrough,
  type ScreenSpec,
  type LayoutReport,
} from '../../../packages/contracts/screens.ts'
import { useApp } from './api.ts'
import { when } from './labels.ts'
import { Form, Modal, value, type Close } from './ui.tsx'
import { FlowEditor, FlowPreview } from './wireflow.tsx'
import './wire-review.css'

export function ScreenEditor({ initial, name }: { initial?: ScreenSpec[]; name: string }) {
  const [pages, set] = useState<ScreenSpec[]>(initial ?? [])
  const { ws } = useApp()
  return (
    <>
      <FlowEditor screens={pages} onChange={set} name={name} required={ws.requirePrototype} />
      {pages.length > 0 && (
        <details className="foldout">
          <summary>预览页面流程</summary>
          <FlowPreview key={pages.length} screens={pages} />
        </details>
      )}
    </>
  )
}

export function screenValues(form: FormData): ScreenSpec[] | undefined {
  const pages: ScreenSpec[] = JSON.parse(value(form, 'wirePages') || '[]')
  pages.forEach((page, i) => {
    const fields = [
      page.title,
      page.caption,
      page.action,
      page.empty,
      page.error,
      ...page.fields.flatMap((x) => [x.label, x.value]),
    ]
    if (fields.some((s) => !s.trim())) throw Error('请补齐原型第 ' + (i + 1) + ' 页的字段')
  })
  return pages.length ? pages : undefined
}

export function VerifyScreens({ item, close }: { item: Requirement } & Close) {
  const { apply, go } = useApp()
  const design = item.designs.at(-1)!
  const screens = design.screens!
  const [report, set] = useState<LayoutReport>()
  const [verdict, decide] = useState<'pass' | 'changes'>('pass')
  const ready = completeWalkthrough(screens.length, report)
  return (
    <Form
      wide
      title={'原型走查 · v' + design.revision}
      close={close}
      submit={verdict === 'pass' ? '记录通过' : '记录需修改'}
      disabled={!report || (verdict === 'pass' && !ready)}
      send={async (f, _, key) => {
        if (!report) return
        await apply(
          {
            type: 'design.verify',
            id: item.id,
            version: item.version,
            designRevision: design.revision,
            report,
            notes: value(f, 'notes'),
            verdict,
          },
          key,
        )
        go('work', item.id, 'design')
      }}
    >
      <FlowPreview screens={screens} report={set} />
      <div className="wire-verdict">
        <label>
          走查结论
          <select
            name="verdict"
            value={verdict}
            onChange={(e) => decide(e.target.value as typeof verdict)}
          >
            <option value="pass">通过</option>
            <option value="changes">需修改</option>
          </select>
        </label>
        <p>本次记录仅适用于方案 v{design.revision}。需要修改时，请保存修订版后再走查。</p>
      </div>
      <label>
        实测记录
        <textarea
          name="notes"
          maxLength={2400}
          rows={3}
          required
          placeholder="说明已核对的交互、发现的问题与仍需验证的部分"
        />
      </label>
      <input type="hidden" name="layout" value={JSON.stringify(report) ?? ''} />
    </Form>
  )
}

export function ScreenCard({
  item,
  design,
  blocked,
}: {
  item: Requirement
  design: Design
  blocked: boolean
}) {
  const { ws } = useApp()
  const [open, show] = useState<'view' | 'verify'>()
  const close = () => show(undefined)
  const { screens, verification } = design
  if (!screens?.length) return null
  const signed = verification?.verdict
  const canCheck =
    !blocked &&
    !signed &&
    item.stage === 'design' &&
    !design.submittedPlan &&
    item.designs.at(-1)?.revision === design.revision &&
    allowed(ws.member, 'product', 'developer', 'reviewer')
  return (
    <section className="wire-card">
      <div className="clusters">
        <PanelTop size={16} />
        <strong>交互原型 · {screens.length} 页</strong>
        <span className={'badge ' + (signed === 'pass' ? 'good' : signed ? 'warn' : 'blue')}>
          {signed === 'pass' ? '走查通过' : signed ? '需修改' : '待走查'}
        </span>
        <span className="grow" />
        <button className="outline small" onClick={() => show(canCheck ? 'verify' : 'view')}>
          <Play size={13} />
          {canCheck ? '打开走查' : '预览原型'}
        </button>
      </div>
      <p>{screens.map((s) => s.title).join(' → ')}</p>
      {verification && (
        <>
          <div className="clusters muted">
            <span>{verification.actor.name}</span>
            <time>{when(verification.at)}</time>
            <span>
              布局 {verification.report.checked - verification.report.issues.length}/
              {verification.report.checked}
            </span>
            <span>{verification.report.navigated ? '已走完主流程' : '主流程未完成'}</span>
            <span>{verification.report.retried ? '已验证错误重试' : '未重试'}</span>
          </div>
          <p className="text">{verification.notes}</p>
        </>
      )}
      {open === 'view' && (
        <Modal wide title={'原型预览 · v' + design.revision} close={close}>
          <FlowPreview screens={screens} />
        </Modal>
      )}
      {open === 'verify' && <VerifyScreens item={item} close={close} />}
    </section>
  )
}
