import { ArrowUpRight, ChevronRight, UsersRound } from 'lucide-react'
import { stagesText, roleText } from '../../apps/web/src/labels.ts'
import {
  excess,
  type WorkloadSummary,
  type WorkloadMember,
  type WorkloadRow,
  type WorkloadCounts,
  type WorkState,
} from '../../packages/contracts/workload.ts'
import './workload.css'

export const stateText: Record<WorkState, string> = {
  ready: '可开始',
  doing: '进行中',
  waiting: '等前置',
  held: '暂不可开始',
  planned: '待开发',
}

function Signals({ summary: s }: { summary: WorkloadSummary }) {
  return (
    <>
      <span>未完成任务 {s.open}</span>
      <span>可开始 {s.ready}</span>
      {!!s.doing && <span>进行中 {s.doing}</span>}
      {!!s.over && <strong className="wl-danger">{s.over} 人超出上限</strong>}
      {!!s.handover && <strong className="wl-danger">{s.handover} 项需交接</strong>}
      {!!s.unsplit && <span>未拆需求 {s.unsplit}</span>}
    </>
  )
}
export function TeamStrip({
  summary,
  show,
  closed,
}: {
  summary?: WorkloadSummary
  show: () => void
  closed: boolean
}) {
  if (!summary) return closed ? <p className="it-muted">本期结项时未记录团队分工。</p> : null
  return (
    <section className="wl-strip" aria-label="团队分工">
      <h3>
        <UsersRound size={16} aria-hidden />
        {closed ? '结项时的分工' : '团队分工'}
      </h3>
      <div className="wl-signals">
        <Signals summary={summary} />
      </div>
      <button className="link" type="button" onClick={show}>
        查看分工
        <ChevronRight size={15} aria-hidden />
      </button>
    </section>
  )
}
export function WorkloadAtClose({ summary }: { summary?: WorkloadSummary }) {
  return summary ? (
    <div className="wl-close">
      <div className="wl-signals">
        <Signals summary={summary} />
      </div>
      <p>结项时保留当前分工。转入其他迭代后按目标迭代的上限核对。</p>
    </div>
  ) : null
}
export function AssignmentNote({
  owner,
  open,
  ready,
  doing,
  development,
}: {
  owner: boolean
  open: number
  ready: number
  doing?: number
  development: boolean
}) {
  return (
    <span className="mine-note">
      {owner ? '需求负责人' : ''}
      {open > 0 && (
        <>
          {owner ? ' · ' : ''}任务 {open} 项 · {development ? '就绪 ' + ready + ' 项' : '待开工'}
          {!!doing && ' · 进行中 ' + doing + ' 项'}
        </>
      )}
    </span>
  )
}

function CountBreakdown({ row }: { row: WorkloadCounts }) {
  return (
    <span className="wl-breakdown">
      {(['doing', 'ready', 'waiting', 'planned', 'held'] as const).map(
        (kind) =>
          row[kind] > 0 && (
            <span key={kind}>
              {stateText[kind]} {row[kind]}
            </span>
          ),
      )}
      {row.handover > 0 && <strong className="wl-danger">需交接 {row.handover}</strong>}
      {!row.open && <span>暂无未完成任务</span>}
    </span>
  )
}
export function MemberLine({
  row,
  select,
  edit,
}: {
  row: WorkloadMember
  select: () => void
  edit?: () => void
}) {
  const over = excess(row)
  const label = row.limit === undefined ? '设置上限' : '调整上限'
  return (
    <div className="wl-member">
      <button
        className="wl-view"
        data-member={'view/' + row.id}
        type="button"
        onClick={select}
        disabled={!row.open}
      >
        <span className="wl-copy">
          <span className="wl-id">
            <strong>{row.name}</strong>
            <code>{row.id}</code>
            {!row.eligible && <span className="wl-danger">无任务权限</span>}
          </span>
          <CountBreakdown row={row} />
        </span>
        <span className="wl-load">
          <strong>
            未完 {row.open}
            {row.limit !== undefined && ' / ' + row.limit}
          </strong>
          <span className={over ? 'wl-danger' : ''}>
            {over ? '超出 ' + over + ' 项' : row.limit === undefined ? '未设上限' : '上限内'}
          </span>
        </span>
        {!!row.open && <ChevronRight size={15} aria-hidden />}
      </button>
      {edit && (
        <button
          className="link wl-edit"
          type="button"
          aria-label={label + ' ' + row.name + ' ' + row.id}
          data-member={'edit/' + row.id}
          onClick={edit}
        >
          {label}
        </button>
      )}
    </div>
  )
}
export function TaskLine({ row, visit }: { row: WorkloadRow; visit: () => void }) {
  const { task } = row
  return (
    <button className="wl-work wl-view" type="button" onClick={visit}>
      <span className="wl-copy">
        <span className="wl-id">
          <code>
            {row.requirement}
            {task ? ' · ' + task.id : ''}
          </code>
          <strong>{task ? stateText[task.state] : '未拆需求'}</strong>
          <span>{task ? task.ownerName + ' · ' + roleText[task.role] : stagesText[row.stage]}</span>
        </span>
        <strong>{task?.title ?? row.title}</strong>
        {task && (
          <span className="wl-breakdown">
            <span>{row.title}</span>
            {task.firstPending && <span>等待 {task.firstPending}</span>}
            {task.locked && <span>AI 执行中</span>}
            {task.handover && <strong className="wl-danger">需交接</strong>}
          </span>
        )}
      </span>
      <ArrowUpRight size={15} aria-hidden />
    </button>
  )
}
