import { useState, useRef } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Brand } from '../../apps/web/src/brand.tsx'
import { ClaimEntry, ClaimPlanner } from '../../apps/web/src/claim-view.tsx'
import type { ClaimInput } from '../../packages/contracts/claim-values.ts'
import './install-shell.css'

const initial: ClaimInput = {
  action: 'backup',
  source: 'orders-data',
  archive: '',
  target: '',
  keySecret: '',
  image: '',
  namespace: 'orders',
  snapshot: '',
  pullSecret: '',
  sha256: '',
}
function preview(draft: ClaimInput) {
  const field = (['snapshot', 'image', 'archive', 'keySecret', 'sha256'] as const).find(
    (k) => (k !== 'sha256' || draft.action !== 'backup') && !draft[k],
  )
  if (field) return { field, error: '请补齐此项。' }
  if (draft.action === 'restore' && (!draft.target || draft.source === draft.target))
    return { field: 'target' as const, error: '请换用新的空卷。' }
  const file = draft.snapshot + '.' + draft.action + '.values.json'
  return {
    file,
    content: JSON.stringify(draft, null, 2),
    check:
      'helm template ' +
      draft.action +
      '-' +
      draft.snapshot +
      ' deploy/helm/vibeone-recovery --namespace ' +
      draft.namespace +
      ' --values ' +
      file,
  }
}
export function ClaimStudy() {
  const [visible, show] = useState(false)
  const [dark, toggle] = useState(false)
  const entry = useRef<HTMLDivElement>(null)
  function close() {
    show(false)
    requestAnimationFrame(() =>
      entry.current?.querySelector<HTMLButtonElement>('.claim-entry button')?.focus(),
    )
  }
  return (
    <div className="install-shell">
      <header>
        <Brand />
        <button
          type="button"
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </header>
      <main>
        <h1>安装 VibeOne</h1>
        <p className="install-desc">准备企业私有部署参数。团队与身份设置请使用新实例向导。</p>
        {visible ? (
          <ClaimPlanner
            initial={initial}
            prepare={preview}
            download={() => {
              throw Error('Preview only')
            }}
            close={close}
          />
        ) : (
          <section className="install-plan">
            <div className="install-layout">
              <div ref={entry}>
                <h2>选择部署方式</h2>
                <div className="install-method">
                  <button type="button">Docker Compose</button>
                  <button type="button" aria-pressed>
                    Kubernetes / Helm
                  </button>
                </div>
                <ClaimEntry open={() => show(true)} />
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
