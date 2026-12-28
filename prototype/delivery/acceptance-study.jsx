import { useState } from 'react'
import { Sun, Moon } from 'lucide-react'
import { Checklist, CheckFields } from '../../apps/web/src/checklist.tsx'
const criteria = [
  '仅导出已选渠道当周的数据',
  '没有导出权限的成员无法发起任务',
  '空结果显示提示，允许返回修改筛选条件',
]
const actor = { name: '许念' }
const cases = [
  {
    criterion: 1,
    title: '无权限成员尝试导出',
    steps: ['以只读账号进入订单列表', '选中一个渠道，尝试发起任务'],
    expected: '页面提示权限不足，任务列表没有新增条目',
  },
]
export function AcceptanceStudy({ Modal }) {
  const [dark, theme] = useState(false),
    [index, edit] = useState(),
    [results, record] = useState([
      {
        criterion: 0,
        verdict: 'passed',
        actor,
        at: '今天 10:20',
        evidence: '周报与明细核对一致。',
      },
      { criterion: 1, verdict: 'blocked', actor, at: '今天 10:28', evidence: '测试账号尚未开通。' },
    ])
  const ready = criteria.every(
    (_, i) => results.filter((r) => r.criterion === i).at(-1)?.verdict === 'passed',
  )
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>按渠道导出订单</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      <p>VO-123 · 测试验收 · 变更 #42</p>
      <Checklist criteria={criteria} results={results} date={(d) => d} open={edit} />
      <button className="outline" onClick={() => record([])}>
        退回后重新送审
      </button>
      <button className="primary" disabled={!ready} onClick={() => edit(-1)}>
        确认通过
      </button>
      {index !== undefined && (
        <Modal
          title={index === -1 ? '本轮验收通过' : '实测记录 · 标准 ' + (index + 1)}
          close={() => edit(undefined)}
        >
          {index < 0 ? (
            <p>已归档本轮记录。</p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const form = new FormData(e.currentTarget)
                if (!form.get('evidence').trim()) return
                record([
                  ...results,
                  {
                    verdict: form.get('verdict'),
                    evidence: form.get('evidence'),
                    criterion: index,
                    at: '刚刚',
                    actor,
                  },
                ])
                edit(undefined)
              }}
            >
              <CheckFields
                criterion={criteria[index]}
                cases={cases.filter((c) => c.criterion === index)}
              />
              <button type="submit" className="primary">
                保存结果
              </button>
            </form>
          )}
        </Modal>
      )}
    </main>
  )
}
