import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { DesignComparison } from '../../apps/web/src/design-comparison.tsx'
import type { Difference, DifferenceSet, RevisionOption } from '../../apps/web/src/compare-types.ts'
import { Brand } from '../../apps/web/src/brand.tsx'
const versions: RevisionOption[] = [
  { revision: 3, submitted: true, author: '陈一然', at: '12/19 16:33' },
  { revision: 2, submitted: false, author: '陈一然', at: '12/19 15:21' },
  {
    revision: 1,
    submitted: true,
    author: '许然',
    at: '12/18 11:08',
    returned: '修改地址后要保留优惠与支付方式。请补充配送范围变化时的提示。',
  },
]
const same: Difference = {
  key: 'risk',
  group: 'text',
  label: '风险与回退',
  state: 'same',
  fields: [
    {
      label: '',
      before: ['配送信息延迟时停用地址校验。', '', ''],
      after: ['配送信息延迟时停用地址校验。', '', ''],
    },
  ],
}
const rows: Difference[] = [
  {
    key: 'solution',
    group: 'text',
    label: '方案说明',
    state: 'changed',
    fields: [
      {
        label: '',
        before: ['更新地址后', '重新结算', '，确认配送范围。'],
        after: ['更新地址后', '保留优惠和支付选择', '，确认配送范围。'],
      },
    ],
  },
  same,
  {
    key: 'p1',
    group: 'screens',
    label: '原型 · 第 1 页',
    state: 'changed',
    fields: [
      {
        label: '错误提示',
        before: ['', '地址不完整', ''],
        after: ['', '请补充门牌号后重试，已选优惠将保留。', ''],
      },
    ],
  },
  {
    key: 'T-2',
    group: 'plan',
    label: '任务 T-2',
    state: 'changed',
    fields: [
      {
        label: '标题',
        before: ['', '重新结算订单', ''],
        after: ['', '调整已选地址，保留用户选择', ''],
      },
      { label: '验收标准', before: ['1', '', ''], after: ['1', '、2', ''] },
    ],
  },
  {
    key: 'T-3',
    group: 'plan',
    label: '任务 T-3',
    state: 'removed',
    fields: [{ label: '标题', before: ['', '跳转到重新结算页', ''] }],
  },
  {
    key: 'T-4',
    group: 'plan',
    label: '任务 T-4',
    state: 'added',
    fields: [{ label: '标题', after: ['', '覆盖跨配送区域修改地址与重复提交', ''] }],
  },
]
const compare = (base: number): DifferenceSet =>
  base === 1 ? { plan: true, rows } : { plan: false, rows: [same] }
export function CompareStudy() {
  const [dark, theme] = useState(false)
  const [version, select] = useState(3)
  const now = versions.find((v) => v.revision === version)!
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
            theme(!dark)
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
      </header>
      <main className="subpage" style={{ maxWidth: '826px', margin: '0 auto' }}>
        <div className="section-title">
          <h2>方案与评审</h2>
          <select
            className="picker"
            aria-label="选择方案版本"
            value={version}
            onChange={(e) => select(Number(e.target.value))}
          >
            {versions.map((v) => (
              <option value={v.revision} key={v.revision}>
                v{v.revision}
                {v.revision === 3 ? ' · 最新' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="clusters">
          <span>{now.author}</span>
          <time>{now.at}</time>
          <span className="badge">{now.submitted ? '已送审' : '草稿'}</span>
        </div>
        <DesignComparison
          key={version}
          current={now}
          earlier={versions.filter((v) => v.revision < version)}
          compare={(base) =>
            version === 3
              ? compare(base)
              : { plan: false, rows: rows.filter((r) => r.group === 'text') }
          }
          visit={(rev) => {
            select(rev)
            document.querySelector('main select')?.focus()
          }}
        />
      </main>
    </div>
  )
}
