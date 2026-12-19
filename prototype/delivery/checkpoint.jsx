import { useState } from 'react'
import { Copy, GitCommitHorizontal, Moon, Sun } from 'lucide-react'
import '../../apps/web/src/checkpoint.css'
import { ReviewTicket } from '../../apps/web/src/review-ticket.tsx'
export function CheckpointStudy() {
  const [mode, set] = useState('present'),
    [dark, theme] = useState(false),
    [info, notify] = useState('')
  const base = '471dc72a85'.repeat(4),
    tree = 'bd57d69c1a'.repeat(4)
  const command =
    'npm run runner:export -- --requirement VO-128 --base ' +
    base +
    ' --tree ' +
    tree +
    ' --to .vibeone/review/VO-128-' +
    tree.slice(0, 10)
  return (
    <main className="group-study">
      <header className="section-title">
        <h1>检出中的改动</h1>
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
      <div className="filters">
        {[
          ['present', '有改动'],
          ['empty', '空差异'],
          ['gitlab', 'GitLab'],
          ['disabled', '无合并核验'],
          ['drift', '不一致'],
        ].map(([id, name]) => (
          <button
            key={id}
            onClick={() => {
              set(id)
              notify('')
            }}
            className={mode === id ? 'selected' : ''}
          >
            {name}
          </button>
        ))}
      </div>
      {mode === 'drift' ? (
        <p className="error" role="alert">
          检出已变化，协作已停止。请在执行器核对文件，再决定是否重新发起。
        </p>
      ) : (
        <section className="checkpoint" aria-label="代码交接">
          <div>
            <GitCommitHorizontal size={16} />
            <strong>VO-128 · 需求累计改动</strong>
          </div>
          <dl>
            <dt>初始提交</dt>
            <dd>
              <code>{base}</code>
            </dd>
            <dt>目录树</dt>
            <dd>
              <code>{tree}</code>
            </dd>
          </dl>
          {mode === 'empty' ? (
            <p>当前可交接的文件没有改动。</p>
          ) : (
            <>
              <p>共 225 个文件，列出前 200 个。请人工复核后再合并。</p>
              <details>
                <summary>在执行器导出补丁</summary>
                <p>在执行器的 VibeOne 根目录运行。检出需与此记录一致，导出不会提交或推送。</p>
                <code className="export">{command}</code>
                <div>
                  <button className="outline small" onClick={() => notify('请手动选择上方命令')}>
                    <Copy size={14} />
                    复制命令
                  </button>
                  <span role="status">{info}</span>
                </div>
              </details>
              {mode !== 'disabled' && (
                <ReviewTicket
                  key={mode}
                  requirement="VO-128"
                  record={{ base, tree, files: 225 }}
                  target={
                    mode === 'gitlab'
                      ? {
                          provider: 'gitlab',
                          projectId: 421,
                          projectUrl: 'https://git.example/business/platform/region/europe/orders',
                          branch: 'release/2026.12',
                        }
                      : {
                          provider: 'github',
                          projectId: 88,
                          projectUrl: 'https://github.com/Example/orders',
                          branch: 'main',
                        }
                  }
                />
              )}
            </>
          )}
        </section>
      )}
    </main>
  )
}
