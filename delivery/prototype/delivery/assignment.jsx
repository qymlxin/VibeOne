import { Sun, Moon } from 'lucide-react'
import { useState } from 'react'
import { OwnerChoice } from '../../apps/web/src/owner-choice.tsx'
import '../../apps/web/src/assignment.css'
import './owner-grid-lab.css'
const tasks = [
  ['实现异步导出', '后端开发', ['陈舟', '许言']],
  ['验证权限边界', '测试 · 前置 1', ['苏楠', '陈舟', '许言']],
  ['新增队列监控', '运维 · 前置 1', ['周衡', '陈舟', '许言']],
]
const longId = 'support-' + 'n'.repeat(56)
const members = [
  { id: 'pm', name: '许言' },
  { id: 'dev-a', name: '张伟' },
  { id: 'dev-b', name: '张伟' },
  { id: longId, name: '张伟' },
  { id: 'alias', name: '张伟（dev-a）' },
]
function OwnerLab({ Modal, close, done }) {
  const [owner, change] = useState('pm')
  const [task, assign] = useState('dev-b')
  const [removed, remove] = useState(false)
  return (
    <Modal title="核对同名成员" close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          done('需求 ' + data.get('owner') + ' · 任务 ' + data.get('owners'))
        }}
      >
        <div className="owner-lab field-grid">
          <label>
            优先级
            <select>
              <option>普通</option>
            </select>
          </label>
          <label>
            需求负责人
            <OwnerChoice
              members={members}
              choices={members}
              label="需求负责人"
              name="owner"
              selected={owner}
              choose={change}
              missing="原负责人已不可用，请重新选择"
            />
          </label>
        </div>
        <div className="owner-grid">
          <div className="owner-row">
            <div>
              1. 核对导出范围<small>后端开发</small>
            </div>
            <OwnerChoice
              members={members}
              choices={members.slice(1).filter((m) => !removed || m.id !== 'dev-b')}
              label="任务 1 负责人"
              name="owners"
              selected={task}
              choose={assign}
              missing="请重新选择负责人"
            />
          </div>
        </div>
        <div className="tools-study">
          <button type="button" className="outline" onClick={() => remove(!removed)}>
            {removed ? '恢复资格' : '移除 dev-b 资格'}
          </button>
          <button className="primary">保存分工</button>
        </div>
      </form>
    </Modal>
  )
}

export function AssignmentStudy({ Modal }) {
  const [lab, open] = useState(false)
  const [dark, toggle] = useState(false),
    [none, empty] = useState(false),
    [owners, save] = useState(),
    [index, edit] = useState(null),
    [reason, log] = useState('')
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>{owners ? '开发任务' : '核对方案和任务'}</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      <p>
        {owners
          ? '方案 v1 已通过 · 变更负责人需记录原因'
          : '请为每项任务选择负责人，保存后可继续修改，送审时冻结分工。'}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save(new FormData(e.currentTarget).getAll('owners'))
        }}
      >
        <div className="owner-grid">
          {tasks.map(([title, role, people], i) => (
            <div className="owner-row" key={title}>
              <div>
                {i + 1}. {title}
                <small>
                  {role}
                  {owners ? ' · ' + owners[i] : ''}
                </small>
              </div>
              {owners ? (
                <button
                  type="button"
                  className="link"
                  aria-label={'改派 T-' + (i + 1)}
                  onClick={() => edit(i)}
                >
                  改派
                </button>
              ) : none && i === 0 ? (
                <span className="owner-error">暂无可执行成员，请补充开发人员。</span>
              ) : (
                <select name="owners" required aria-label={'任务 ' + (i + 1) + ' 负责人'}>
                  {people.map((person) => (
                    <option key={person}>{person}</option>
                  ))}
                </select>
              )}
            </div>
          ))}
        </div>
        {!owners && (
          <>
            <button className="primary" disabled={none}>
              保存并模拟通过评审
            </button>{' '}
            <button className="outline" type="button" onClick={() => empty(!none)}>
              {none ? '恢复成员' : '模拟人员不足'}
            </button>
          </>
        )}
      </form>
      <div className="tools-study">
        <button className="outline" type="button" onClick={() => open(true)}>
          核对同名成员
        </button>
      </div>
      {lab && (
        <OwnerLab
          Modal={Modal}
          close={() => open(false)}
          done={(text) => {
            log(text)
            open(false)
          }}
        />
      )}
      {reason && (
        <p role="status" style={{ overflowWrap: 'anywhere' }}>
          {reason}
        </p>
      )}
      {index !== null && (
        <Modal title={'改派任务 T-' + (index + 1)} close={() => edit(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget),
                next = data.get('owner'),
                note = data.get('reason').trim()
              if (!note) return
              log(owners[index] + ' → ' + next + ' · ' + note)
              save(owners.map((o, i) => (i === index ? next : o)))
              edit(null)
            }}
          >
            <p>
              {tasks[index][0]} · 当前由{owners[index]}负责
            </p>
            <label>
              新负责人
              <select name="owner">
                {tasks[index][2]
                  .filter((x) => x !== owners[index])
                  .map((person) => (
                    <option key={person}>{person}</option>
                  ))}
              </select>
            </label>
            <label>
              交接说明
              <textarea
                name="reason"
                rows={4}
                required
                placeholder="说明改派原因、当前进展和剩余事项"
              />
            </label>
            <button className="primary">确认改派</button>
          </form>
        </Modal>
      )}
    </main>
  )
}
