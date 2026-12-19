import { useState } from 'react'
import { Box, CircleCheckBig, CircleDashed, CircleX, Moon, Sun } from 'lucide-react'
import './build.css'
import { MergeCheck } from '../../apps/web/src/merge-check.tsx'
import { TreeCheck } from '../../apps/web/src/tree-check.tsx'
const artifact = 'pkg:oci/order@sha256%3A' + '4ba3c801'.repeat(8)
export function BuildStudy() {
  const [state, set] = useState('empty')
  const [dark, theme] = useState(false)
  const [check, select] = useState('matched')
  const ready = ['passed', 'frozen'].includes(state)
  const [merge, inspect] = useState('matched')
  const target = {
    provider: 'github',
    projectUrl: 'https://github.com/example/orders',
    projectId: 312,
    branch: 'release/orders-next',
  }
  const good = ready && check === 'matched' && merge === 'matched'
  const loaded = state !== 'empty'
  const tree = '95e3dfa8'.repeat(8)
  return (
    <div className="group-study">
      <div className="section-title">
        <h1>开发任务</h1>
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
      <p>VO-128 · 订单中心支持批量导出</p>
      {state !== 'frozen' && (
        <div className="filters">
          {[
            ['empty', '等待'],
            ['failed', '检查失败'],
            ['passed', '检查通过'],
          ].map(([k, n]) => (
            <button key={k} className={state === k ? 'selected' : ''} onClick={() => set(k)}>
              {n}
            </button>
          ))}
        </div>
      )}
      {loaded && state !== 'frozen' && (
        <label>
          源码状态　
          <select className="source-select" value={check} onChange={(e) => select(e.target.value)}>
            <option value="matched">与执行器一致</option>
            <option value="different">另一个提交树</option>
            <option value="missing">未上报根树</option>
            <option value="noCheckpoint">没有编码检查点</option>
          </select>
        </label>
      )}
      {loaded && state !== 'frozen' && (
        <label style={{ display: 'block', marginTop: 8 }}>
          合并状态　
          <select className="source-select" value={merge} onChange={(e) => inspect(e.target.value)}>
            <option value="matched">一致</option>
            <option value="missing">未上报</option>
            <option value="checking">查询中</option>
            <option value="skipped">暂未核对</option>
            <option value="unavailable">读取失败</option>
            <option value="mismatch">提交不符</option>
          </select>
        </label>
      )}
      <section className="build-panel">
        <div className="build-legend">
          <Box size={16} />
          <strong>构建证据</strong>
          <span>{state === 'frozen' ? '已冻结' : 'VO-128 · 版本 16'}</span>
        </div>
        {state === 'empty' ? (
          <p>任务完成后，请 CI 上报此版本的最终构建。</p>
        ) : (
          <>
            <p>
              构建 #91 · <code>1949e0cd6a9f</code>
            </p>
            <code>{artifact}</code>
          </>
        )}
        <div className="build-flags">
          {['unit', 'security', 'integration'].map((name, i) => {
            const ok = ready || (state === 'failed' && i === 0),
              bad = state === 'failed' && i === 1
            const Tag = ok ? CircleCheckBig : bad ? CircleX : CircleDashed
            return (
              <span key={name} className={ok ? 'passed' : bad ? 'failed' : ''}>
                <Tag size={14} />
                {name} · {ok ? '通过' : bad ? '失败' : '缺失'}
              </span>
            )
          })}
        </div>
        <TreeCheck
          status={loaded ? check : 'pending'}
          run={
            loaded && check !== 'noCheckpoint' ? '9d4e4e46-7f6c-4c6f-954a-35c4bcbb25db' : undefined
          }
          expected={loaded && check !== 'noCheckpoint' ? tree : undefined}
          tree={
            loaded && check !== 'missing'
              ? check === 'different'
                ? 'af4c928e'.repeat(8)
                : tree
              : undefined
          }
        />
        <MergeCheck
          policy={target}
          requirement="VO-128"
          evidence={
            loaded
              ? {
                  ...target,
                  state: merge,
                  number: merge === 'missing' ? undefined : 126,
                  commit: '95e3dfa8'.repeat(5),
                  url: 'https://github.com/example/orders/pull/126',
                }
              : undefined
          }
        />
      </section>
      {state === 'frozen' ? (
        <>
          <p>已固定发布制品，退回后需要新的构建。</p>
          <button className="outline" onClick={() => set('empty')}>
            退回开发
          </button>
        </>
      ) : (
        <button className="primary" disabled={!good} onClick={() => set('frozen')}>
          提交代码评审
        </button>
      )}
    </div>
  )
}
