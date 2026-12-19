import { useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, CircleAlert, UsersRound } from 'lucide-react'
import { stagesText } from '../../apps/web/src/labels.ts'
import type { ReviewerOptions } from '../../packages/contracts/reviewer-options.ts'
import './reviewers.css'

const reasons = { submitter: '送审人', author: '方案作者', finisher: '任务完成人' }
const size = 8
function Roster({ options }: { options: ReviewerOptions }) {
  const [query, search] = useState('')
  const [offset, turn] = useState(0)
  const q = query.trim().toLowerCase()
  const people = [...options.eligible, ...options.excluded].filter(
    (member) => !q || (member.id + ' ' + member.name).toLowerCase().includes(q),
  )
  const canSearch = options.eligible.length + options.excluded.length > size
  const start = offset < people.length ? offset : 0
  return (
    <div className="rv-roster">
      <p className="rv-rule">
        {options.separate
          ? options.stage === 'review'
            ? '独立评审排除送审人和本版方案作者。'
            : '独立评审排除送审人和本轮任务完成人。'
          : '当前项目未启用独立评审。'}
        仅核对人员资格，仍须满足当前阶段的全部通过条件。
      </p>
      {canSearch && (
        <input
          type="search"
          value={query}
          maxLength={180}
          placeholder="按姓名或成员编号搜索"
          aria-label="搜索评审人"
          onChange={(e) => {
            search(e.target.value)
            turn(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
          }}
        />
      )}
      {!people.length && <p role="status">{q ? '没有匹配的评审人。' : '当前项目没有评审人员。'}</p>}
      {people.slice(start, start + size).map((member) => (
        <div className="rv-person" key={member.id}>
          <div>
            <strong>{member.name}</strong>
            <code>{member.id}</code>
          </div>
          <span className={member.conflict ? 'rv-conflict' : 'rv-eligible'}>
            {member.conflict ? reasons[member.conflict] + ' · 回避' : '有资格签署'}
          </span>
        </div>
      ))}
      {people.length > size && (
        <div className="rv-pages">
          <button
            type="button"
            className="icon"
            aria-label="上一页评审人"
            aria-disabled={start === 0}
            onClick={() => turn(Math.max(0, start - size))}
          >
            <ChevronLeft size={15} aria-hidden />
          </button>
          <span role="status">
            {Math.floor(start / size) + 1} / {Math.ceil(people.length / size)}
          </span>
          <button
            type="button"
            className="icon"
            aria-label="下一页评审人"
            aria-disabled={start + size >= people.length}
            onClick={() => {
              if (start + size < people.length) turn(start + size)
            }}
          >
            <ChevronRight size={15} aria-hidden />
          </button>
        </div>
      )}
    </div>
  )
}

function Guidance({
  options,
  manage,
  admin,
}: {
  options: ReviewerOptions
  manage?: () => void
  admin: boolean
}) {
  const { alternate, administrator, preview } = options
  return (
    <div className="rv-guide">
      {alternate && (
        <p>
          可请 {alternate.submitter.name}（{alternate.submitter.id}）送审，届时{' '}
          {alternate.signer.name}（{alternate.signer.id}）有资格签署。
        </p>
      )}
      <p>
        {admin
          ? '请在「成员与权限」中'
          : '请联系项目管理员' +
            (administrator ? ' ' + administrator.name + '（' + administrator.id + '）' : '')}
        {admin ? '' : '，'}为未参与本轮的同事配置评审权限。
        {preview && '你仍可送审。'}
      </p>
      {admin && !preview && manage && (
        <button type="button" className="link" onClick={manage}>
          查看成员与权限
        </button>
      )}
    </div>
  )
}

export function ReviewerView({
  options,
  admin,
  manage,
  problem,
  retry,
}: {
  options: ReviewerOptions
  admin: boolean
  manage?: () => void
  problem?: 'unavailable' | 'changed'
  retry?: () => void
}) {
  const { eligible, stage, preview } = options
  if (problem)
    return (
      <div className="rv-panel rv-warning" role="status">
        {problem === 'changed'
          ? '需求已更新，请关闭窗口并重新核对送审信息。'
          : '评审名单暂不可用，请重新读取。'}
        {problem === 'unavailable' && retry && (
          <button className="link" type="button" onClick={retry}>
            重新读取名单
          </button>
        )}
      </div>
    )
  const count = eligible.length
  const all = [...eligible, ...options.excluded]
  const names = eligible
    .slice(0, 3)
    .map(({ name, id }) =>
      all.some((m) => m.id !== id && m.name === name) ? name + '（' + id + '）' : name,
    )
  const Icon = count ? UsersRound : CircleAlert
  return (
    <section aria-label="签署资格" className={'rv-panel' + (count ? '' : ' rv-warning')}>
      <details>
        <summary>
          <Icon size={16} aria-hidden />
          <span className="rv-copy">
            <strong>
              {stagesText[stage]} · {preview ? '预计' : ''}
              {count ? '可签署 ' + count + ' 人' : '无人可签署'}
            </strong>
            {count > 0 && (
              <span>
                {names.join('、')}
                {count > 3 ? ' 等' : ''}
              </span>
            )}
          </span>
          <ChevronDown size={16} aria-hidden />
        </summary>
        <Roster options={options} />
      </details>
      {count === 0 && <Guidance options={options} admin={admin} manage={manage} />}
    </section>
  )
}
