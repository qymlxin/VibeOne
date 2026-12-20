import type { ReactNode } from 'react'
import { Circle, CircleCheckBig, Ban, CircleX } from 'lucide-react'
import './checklist.css'
import type {
  AcceptanceCheck as Check,
  TestSuggestion as Suggestion,
} from '../../../packages/contracts/model.ts'
const labels = { passed: '通过', failed: '未通过', blocked: '阻塞', empty: '待测' }
const symbols = { passed: CircleCheckBig, failed: CircleX, blocked: Ban, empty: Circle }
export function TestCases({ cases }: { cases: Suggestion[] }) {
  return (
    <div className="qa-suggestions">
      {cases.map((c, i) => (
        <details key={i}>
          <summary>
            用例建议 {c.criterion + 1} · {c.title}
          </summary>
          <ol>
            {c.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
          <div>预期结果 · {c.expected}</div>
        </details>
      ))}
    </div>
  )
}
export function Checklist({
  criteria,
  results,
  date,
  open,
  related,
}: {
  criteria: string[]
  results: Check[]
  date: (s: string) => string
  open?: (i: number) => void
  related?: (i: number) => ReactNode
}) {
  const groups = criteria.map((_, criterion) => results.filter((r) => r.criterion === criterion))
  const count = groups.filter((g) => g.at(-1)?.verdict === 'passed').length
  return (
    <div className="qa-list">
      <div className="qa-head">
        <strong>逐条验收</strong>
        <span role="status">
          {count} / {criteria.length} 已通过
        </span>
      </div>
      {criteria.map((value, i) => {
        const history = groups[i]!,
          last = history.at(-1),
          state = last?.verdict ?? 'empty',
          Icon = symbols[state]
        return (
          <section className="qa-row" key={i}>
            <div className="qa-head">
              <span className={'qa-' + state}>
                <Icon size={15} aria-hidden />
                {labels[state]}
              </span>
              <small>标准 {i + 1}</small>
              {open && (
                <button
                  className="link"
                  aria-label={(last ? '复测' : '记录') + '标准 ' + (i + 1)}
                  onClick={() => open(i)}
                >
                  {last ? '复测' : '记录'}
                </button>
              )}
            </div>
            <div className="qa-criterion">{value}</div>
            {related?.(i)}
            {last && (
              <details className="qa-attempts">
                <summary>
                  {last.actor.name} · {date(last.at)} · {history.length} 次记录
                </summary>
                {history
                  .slice()
                  .reverse()
                  .map((r, n) => (
                    <div key={n}>
                      <small>
                        {labels[r.verdict]} · {r.actor.name} · {date(r.at)}
                      </small>
                      <div className="qa-criterion">{r.evidence}</div>
                    </div>
                  ))}
              </details>
            )}
          </section>
        )
      })}
    </div>
  )
}
export function CheckFields({ criterion, cases }: { criterion: string; cases: Suggestion[] }) {
  return (
    <>
      <div className="qa-criterion">{criterion}</div>
      {cases.length > 0 && <TestCases cases={cases} />}
      <label>
        实测结论
        <select name="verdict" required defaultValue="">
          <option value="" disabled>
            请选择结论
          </option>
          <option value="passed">通过</option>
          <option value="failed">未通过</option>
          <option value="blocked">阻塞</option>
        </select>
      </label>
      <label>
        实测证据
        <textarea
          name="evidence"
          required
          maxLength={2400}
          rows={4}
          placeholder="记录实际结果、测试环境或报告编号，隐去敏感信息"
        />
      </label>
    </>
  )
}
