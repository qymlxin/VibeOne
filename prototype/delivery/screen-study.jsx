import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { FlowEditor, FlowPreview } from '../../apps/web/src/wireflow.tsx'

const demo = [
  {
    kind: 'list',
    title: '选择导出范围',
    caption: '请选择本次导出的订单。文件按当前账号权限生成。',
    fields: [
      { label: '当前筛选结果', value: '3,280 笔' },
      { label: '已选订单', value: '42 笔' },
    ],
    action: '下一步',
    empty: '当前筛选范围没有订单。',
    error: '订单列表加载失败，请重试。',
  },
  {
    kind: 'form',
    title: '确认导出信息',
    caption: '导出文件默认隐藏客户手机号。',
    fields: [
      { label: '文件名', value: '华南区订单' },
      { label: '接收人', value: '运营组' },
    ],
    action: '生成导出任务',
    empty: '没有可导出的记录。',
    error: '导出服务暂不可用。',
  },
  {
    kind: 'summary',
    title: '已开始后台导出',
    caption: '可在导出记录中查看文件。',
    fields: [
      { label: '预计耗时', value: '1 分钟' },
      { label: '文件格式', value: 'CSV' },
      { label: '保存时间', value: '24 小时' },
    ],
    action: '完成',
    empty: '暂无导出记录。',
    error: '未找到导出任务。',
  },
]
export function ScreenStudy() {
  const [screens, update] = useState(demo),
    [mode, set] = useState('review'),
    [dark, theme] = useState(false),
    [report, measure] = useState()
  return (
    <main style={{ maxWidth: 870, margin: '3vh auto', padding: '16px' }}>
      <div className="section-title">
        <h1>原型走查 · v1</h1>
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
      {mode === 'edit' ? (
        <>
          <FlowEditor screens={screens} onChange={update} name="订单导出" />
          <button disabled={!screens.length} className="primary" onClick={() => set('review')}>
            预览方案
          </button>
        </>
      ) : (
        <>
          <FlowPreview screens={screens} report={measure} />
          <div className="wire-line" style={{ marginTop: 20 }}>
            <button
              className="outline"
              onClick={() => {
                measure(undefined)
                set('edit')
              }}
            >
              编辑页面
            </button>
            <span className="wire-grow" />
            <button
              className="primary"
              onClick={() => set('checked')}
              disabled={!report?.retried || !report.navigated || !!report.issues.length}
            >
              记录通过
            </button>
          </div>
          {mode === 'checked' && <p>验证记录已绑定本版方案。</p>}
        </>
      )}
    </main>
  )
}
