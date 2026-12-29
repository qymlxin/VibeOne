import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { ReleasePath, NextEnvironment } from '../../apps/web/src/promotion-view.tsx'
export function PromotionStudy({ Modal }) {
  const [phase, set] = useState('blocked')
  const [modal, open] = useState(false)
  const [changed, drift] = useState(false)
  const [long, extend] = useState(false)
  const [dark, theme] = useState(false)
  const names = long
    ? [
        '集成环境',
        '预发演练',
        '移动端回归环境',
        '华南联合验证',
        '华东联合验证',
        '生产环境 · ' + 'maincluster'.repeat(6),
      ]
    : ['预发演练', '生产环境']
  const index = phase === 'done' ? names.length - 1 : phase === 'plan' ? 1 : 0
  const plan = phase === 'plan'
  return (
    <main className="group-study">
      <header className="section-title">
        <h1>发布与运维</h1>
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
      </header>
      <p>VO-132 · 订单中心支持批量导出</p>
      <ReleasePath names={names} index={index} done={phase === 'done'} changed={changed} />
      <div className="tools-study">
        {phase === 'blocked' && (
          <button className="outline" onClick={() => set('clear')}>
            重新检查
          </button>
        )}
        {phase !== 'done' && (
          <button
            className="primary"
            disabled={changed || phase === 'blocked'}
            onClick={() => open(true)}
          >
            {plan ? '创建发布计划' : '通过本环境'}
          </button>
        )}
      </div>
      {phase === 'blocked' && <p className="warn">订单 API 需要在部署后重新检查。</p>}
      {phase === 'clear' && <p className="good">本次部署的观察项已通过。</p>}
      {phase === 'plan' && <p role="status">上一个环境验证通过，等待新计划。</p>}
      {phase === 'done' && <p>全部环境已通过 · 查看交付档案</p>}
      <div className="separator" />
      <div className="tools-study">
        <button className="link" onClick={() => drift(!changed)}>
          {changed ? '恢复原配置' : '模拟配置变化'}
        </button>
        <button className="link" onClick={() => extend(!long)}>
          模拟长路径
        </button>
        <button className="link" onClick={() => set('done')}>
          模拟最终交付
        </button>
      </div>
      {modal && (
        <Modal title={plan ? '创建发布计划' : '通过本环境'} close={() => open(false)}>
          {plan ? (
            <>
              <label>
                目标环境
                <select disabled>
                  <option>{names[index]}</option>
                </select>
              </label>
              <label>
                发布制品
                <textarea
                  readOnly
                  name="artifact"
                  value={'pkg:oci/orders@sha256%3A' + 'a'.repeat(64)}
                />
              </label>
              <button className="outline" onClick={() => open(false)}>
                返回
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                set('plan')
                open(false)
              }}
            >
              <NextEnvironment name={names[index + 1]} />
              <label>
                本环境验证结论
                <textarea name="evidence" required rows={4} />
              </label>
              <button className="primary" type="submit">
                保存验证记录
              </button>
            </form>
          )}
        </Modal>
      )}
    </main>
  )
}
