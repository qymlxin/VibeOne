import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { RelatedPanel, LinkRows, OriginField } from '../../apps/web/src/follow-view.tsx'
const item = { id: 'VO-121', version: 17, title: '商品详情页图片加载优化' }
const initial = [
  {
    id: 'VO-110',
    direction: 'origin',
    via: 'scope',
    originVersion: 12,
    reason: '增加低带宽模式',
    subject: 'VO-121',
    title: '商品详情页支持多图',
    stage: 'done',
  },
  {
    id: 'VO-151',
    direction: 'followUp',
    via: 'incident',
    reason: '弱网下首图加载超时',
    subject: 'e1',
    title: '加载失败时切换到缩略图',
    stage: 'definition',
  },
  {
    id: 'VO-128',
    direction: 'followUp',
    via: 'scope',
    originVersion: 16,
    reason: '运营需要自定义排序',
    subject: 'VO-128',
    title: '支持更多图片排序策略',
    stage: 'review',
  },
]
export function FollowStudy({ Modal }) {
  const [links, set] = useState(initial),
    [mode, show] = useState(''),
    [current, move] = useState(''),
    [dark, toggle] = useState(false)
  function visit(id) {
    move(id)
    show('')
  }
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>需求概览</h1>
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
      <button type="button" className="outline" onClick={() => set(links.length ? [] : initial)}>
        {links.length ? '模拟暂无关联' : '恢复关联'}
      </button>
      <p>{item.title}</p>
      <div style={{ maxWidth: '220px' }}>
        <RelatedPanel
          items={links.slice(0, 2)}
          total={links.length}
          create={() => show('new')}
          all={() => show('list')}
          visit={visit}
        />
      </div>
      {current && <p role="status">已定位到 {current}</p>}
      {mode === 'new' && (
        <Modal title="新建跟进需求" close={() => show('')}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              set([
                {
                  id: 'VO-200',
                  direction: 'followUp',
                  via: 'scope',
                  reason: f.get('followReason'),
                  subject: 'VO-200',
                  title: f.get('title'),
                  stage: 'definition',
                  originVersion: item.version,
                },
                ...links,
              ])
              show('')
            }}
          >
            <OriginField item={item} />
            <label>
              需求标题
              <input name="title" required />
            </label>
            <button type="submit" className="primary">
              模拟创建跟进
            </button>
          </form>
        </Modal>
      )}
      {mode === 'list' && (
        <Modal title="关联需求" close={() => show('')}>
          <LinkRows items={links} visit={visit} />
        </Modal>
      )}
    </main>
  )
}
