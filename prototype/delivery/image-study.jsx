import '../../apps/web/src/form-frame.css'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { ImageDestination, FallbackInput, fallbackIssue } from '../../apps/web/src/image-target.tsx'
const target = {
  namespace: 'shop',
  uid: '348811a6-b9cf-4ca4-8699-731652a8cbfb',
  deployment: 'orders',
  container: 'api',
  repository: 'registry.example/shop/orders',
  package: 'orders',
}
const artifact = 'pkg:oci/orders@sha256%3A' + 'e'.repeat(64)
const fallback = 'sha256:' + 'a'.repeat(64)
export function ImageStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [open, toggle] = useState(false)
  const [error, fail] = useState('')
  const [ready, inspect] = useState(true)
  const [entry, change] = useState('')
  const [pending, submit] = useState(false)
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
      <p>SHOP-45 · 订单批量导出</p>
      <ImageDestination target={target} artifact={artifact} />
      <p role="status">
        {!ready
          ? '尚未检查当前镜像'
          : pending
            ? 'Ready 2/2 · 镜像与已批准版本不符，暂不能交付。'
            : 'Ready 2/2 · 当前镜像 sha256:aaaaaaaaaaaa…'}
      </p>
      <div className="tools-study">
        <button
          className="primary"
          onClick={() => {
            fail('')
            change('')
            toggle(true)
          }}
        >
          创建发布计划
        </button>
        <button
          className="outline"
          onClick={() => {
            inspect(!ready)
            submit(false)
          }}
        >
          {ready ? '模拟缺少检查' : '模拟检查成功'}
        </button>
      </div>
      {open && (
        <Modal title="创建发布计划 · SHOP-45" close={() => toggle(false)}>
          <Frame
            error={error}
            fail={fail}
            disabled={!!fallbackIssue(target, artifact, entry)}
            save={() => {
              submit(true)
              toggle(false)
            }}
          >
            <label>
              目标环境
              <select disabled>
                <option>线上集群 · 生产</option>
              </select>
            </label>
            <ImageDestination target={target} artifact={artifact} />
            <FallbackInput
              target={target}
              artifact={artifact}
              entry={entry}
              change={change}
              recent={ready ? fallback : undefined}
            />
            <label>
              策略与回滚条件
              <textarea rows={3} defaultValue="滚动发布，连续 5 分钟错误率超过 1% 申请回滚。" />
            </label>
          </Frame>
        </Modal>
      )}
    </main>
  )
}

function Frame({ children, error, fail, disabled, save }) {
  const ref = useFormFocus(error)
  return (
    <form
      className="form-frame"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      onChange={() => fail('')}
    >
      <div className="form-fields" ref={ref}>
        <fieldset>{children}</fieldset>
        {error && (
          <p data-submit-error role="alert" tabIndex={-1}>
            {error}
          </p>
        )}
      </div>
      <footer className="actions">
        <button type="button" onClick={() => fail('版本已更新，请刷新后重试')}>
          模拟失败
        </button>
        <span className="grow" />
        <button className="primary" type="submit" disabled={disabled}>
          模拟提交
        </button>
      </footer>
    </form>
  )
}
