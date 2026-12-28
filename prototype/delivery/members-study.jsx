import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { DirectoryView, Redeem } from '../../apps/web/src/members.tsx'
export function MembersStudy({ Modal }) {
  const [mode, set] = useState(''),
    [dark, toggle] = useState(false),
    [bad, fail] = useState(false)
  const [list, write] = useState([
    { id: 'lin', name: '林知夏', roles: ['admin'], source: 'config', state: 'active' },
    {
      id: 'chen',
      name: '陈舟',
      roles: ['developer', 'reviewer'],
      source: 'enterprise',
      state: 'active',
    },
    {
      id: 'tm-72609046-cca1-4327-82ad-0ba7fda44533',
      name: '苏楠',
      roles: ['reviewer'],
      source: 'local',
      state: 'active',
    },
    { id: 'tm-yg8m2v', name: '顾星辰', roles: ['operator'], source: 'local', state: 'pending' },
    { id: 'tm-old', name: '李然', roles: ['viewer'], source: 'local', state: 'disabled' },
  ])
  if (mode === 'login')
    return (
      <main className="access">
        <Redeem
          back={() => set('')}
          claim={async (code) => {
            if (code !== 'example') throw Error('邀请码无效或已过期')
            return 'offline-personal-key-demo-only'
          }}
          enter={async () => set('')}
        />
      </main>
    )
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>成员与权限</h1>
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
      <DirectoryView
        Modal={Modal}
        items={list}
        enabled
        submit={async ({ member, name, action, roles }) => {
          if (bad) {
            fail(false)
            throw Error('保存失败，请重试')
          }
          const created = {
            ...member,
            name,
            id: member?.id ?? 'tm-' + list.length,
            roles,
            source: 'local',
            state: action === 'disable' ? 'disabled' : action === 'roles' ? 'active' : 'pending',
          }
          write(member ? list.map((x) => (x.id === member.id ? created : x)) : [...list, created])
          return created.state === 'pending' ? { code: 'example' } : {}
        }}
      />
      <button className="outline" onClick={() => set('login')}>
        演示领取
      </button>{' '}
      <button className="outline" onClick={() => fail(true)}>
        下次提交失败
      </button>
    </main>
  )
}
