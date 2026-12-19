import { useState } from 'react'
import { Workflow, Check, ChevronRight, Sun, Moon, CircleStop } from 'lucide-react'
import './sequence.css'

const tracks = [
  [
    '方案共创',
    ['交互设计', '架构设计', '任务拆解'],
    ['梳理关键页面和边界状态', '检查接口、数据和风险', '输出可核对的任务依赖'],
  ],
  [
    '开发与自检',
    ['前端开发', '评审工程师', '测试工程师'],
    ['修改选定任务的工作区', '复核实现风险', '提出缺失的测试用例'],
  ],
  ['交叉复核', ['评审工程师', '测试工程师'], ['列出风险与证据', '复核验收条件覆盖']],
]
export function TeamStudy({ Modal }) {
  const [kind, choose] = useState(0),
    [phase, stage] = useState(-1),
    [error, fail] = useState(''),
    [modal, show] = useState(''),
    [engine, pick] = useState('Codex'),
    [dark, theme] = useState(false)
  const [name, roles, details] = tracks[kind]
  const ready = phase === roles.length
  function sequence(at) {
    return (
      <ol className="sequence">
        {roles.map((role, i) => (
          <li key={role} className={at > i ? 'completed' : at === i && !error ? 'now' : ''}>
            <i>{at > i ? <Check size={14} /> : i + 1}</i>
            <div>
              <strong>{role}</strong>
              <small>{details[i]}</small>
            </div>
            <span>{i === 0 && kind === 1 ? '可编辑' : '只读'}</span>
          </li>
        ))}
      </ol>
    )
  }
  return (
    <main className="group-study">
      <div className="section-title">
        <div>
          <small>VibeOne · 交互原型</small>
          <h1>AI 协作</h1>
        </div>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </div>
      <p>VO-128 · 订单中心支持批量导出</p>
      <div className="separator" />
      {phase === -1 ? (
        <>
          <h3>选择演示场景</h3>
          <div className="filters">
            {tracks.map(([n], i) => (
              <button key={n} className={kind === i ? 'selected' : ''} onClick={() => choose(i)}>
                {n}
              </button>
            ))}
          </div>
          <p>此处仅演示角色交接，所有记录均为样例。</p>
          <button className="primary" onClick={() => show('start')}>
            <Workflow size={16} />
            发起协作
          </button>
        </>
      ) : (
        <>
          <div className="section-title">
            <h3>
              {name} · {engine}
            </h3>
            <small>
              {phase} / {roles.length} 完成
            </small>
          </div>
          {sequence(phase)}
          {error ? (
            <p role="alert">
              {error}
              {!ready && ' · 已保留此前证据，未启动后续步骤。'}
            </p>
          ) : ready ? (
            <p>{phase > roles.length ? '已采纳' : '等待成员核对结果。'}</p>
          ) : (
            <p>{roles[phase]} 正在执行</p>
          )}
          <div className="tools-study">
            {!ready && !error && (
              <>
                <button className="primary" onClick={() => stage(phase + 1)}>
                  模拟成功
                  <ChevronRight size={14} />
                </button>
                <button className="outline" onClick={() => fail('执行失败')}>
                  模拟失败
                </button>
                <button className="outline" onClick={() => fail('已取消')}>
                  <CircleStop size={14} />
                  取消流程
                </button>
              </>
            )}
            {ready && kind === 0 && !error && (
              <button className="primary" onClick={() => show('adopt')}>
                核对方案和任务
              </button>
            )}
            {(error || ready) && (
              <button
                className="outline"
                onClick={() => {
                  stage(-1)
                  fail('')
                }}
              >
                返回
              </button>
            )}
          </div>
        </>
      )}
      {modal === 'start' && (
        <Modal title="发起 AI 协作" close={() => show('')}>
          <div className="sequence-note">
            VO-128 · {name} · 共 {roles.length} 次 SDK 执行
          </div>
          {sequence(-1)}
          <label>
            执行引擎
            <select value={engine} onChange={(e) => pick(e.target.value)}>
              <option>Codex</option>
              <option>Claude Code</option>
            </select>
          </label>
          <div className="sequence-note">
            使用同一引擎依次处理，结果交给下一角色。调用可能产生费用，中断即停止。任务完成和审批由成员确认。
          </div>
          <div className="tools-study">
            <button className="outline" onClick={() => show('')}>
              取消
            </button>
            <button
              className="primary"
              onClick={() => {
                stage(0)
                show('')
              }}
            >
              开始 {roles.length} 步协作
            </button>
          </div>
        </Modal>
      )}
      {modal === 'adopt' && (
        <Modal title="核对方案和任务" close={() => show('')}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              show('')
              fail('已保存方案和 2 项任务，等待送审')
            }}
          >
            <label>
              设计方案
              <textarea defaultValue="异步导出，校验任务权限" required />
            </label>
            <label>
              实际验证记录
              <textarea required placeholder="填写已完成的验证，建议不算验证结果" />
            </label>
            <label>
              风险与应对
              <textarea defaultValue="下载地址绑定发起人" required />
            </label>
            <ol className="sequence">
              <li>
                <i>1</i>
                <div>
                  添加异步接口<small>后端开发</small>
                </div>
              </li>
              <li>
                <i>2</i>
                <div>
                  展示处理进度<small>前端开发 · 前置 1</small>
                </div>
              </li>
            </ol>
            <button className="primary">保存方案与任务</button>
          </form>
        </Modal>
      )}
    </main>
  )
}
