import { LoaderCircle, TriangleAlert } from 'lucide-react'
export function RouteState({ failed, reload }: { failed: boolean; reload: () => void }) {
  return (
    <div
      className="empty route-state"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
        margin: '10vh auto 0',
        maxWidth: 480,
      }}
      role={failed ? 'alert' : 'status'}
    >
      {failed ? (
        <>
          <TriangleAlert size={20} aria-hidden />
          <strong style={{ color: 'var(--ink)', fontSize: 15 }}>页面暂时无法加载</strong>
          <span style={{ maxWidth: 400, lineHeight: 1.7 }}>
            请检查网络，或重新加载以获取最新版本。刷新会清除未保存的草稿。
          </span>
          <button className="outline small" onClick={reload}>
            重新加载页面
          </button>
        </>
      ) : (
        <>
          <LoaderCircle className="spin" size={18} aria-hidden />
          正在加载页面…
        </>
      )}
    </div>
  )
}
