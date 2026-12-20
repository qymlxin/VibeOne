import { useState } from 'react'
import { ProjectMode, ExistingAccounts } from '../../apps/web/src/project-options.tsx'
import { downloadJson } from '../../apps/web/src/download.ts'
export function ProjectStudy({ Modal }) {
  const [open, set] = useState(false),
    [review, go] = useState(false),
    [extend, choose] = useState(false),
    [reuse, select] = useState([])
  const plan = {
    project: 'SHOP',
    members: [
      { id: 'owner', name: '项目管理员', role: 'admin' },
      { id: 'review', name: '王琳', role: 'reviewer' },
      { id: 'dev', name: '新成员', role: 'developer' },
    ],
  }
  return (
    <main className="group-study">
      <button className="outline" onClick={() => set(true)}>
        新实例向导
      </button>
      <button className="outline" onClick={() => (document.documentElement.dataset.theme = 'dark')}>
        切换主题
      </button>
      {open && (
        <Modal title="新实例向导" close={() => set(false)}>
          <form
            className="setup-wizard"
            onSubmit={(e) => {
              e.preventDefault()
              if (!review) go(true)
              else
                downloadJson(
                  new TextEncoder().encode(JSON.stringify({ template: plan, reuse })),
                  'vibeone-SHOP.project.json',
                )
            }}
          >
            <div className="setup-pane">
              <h3>{review ? '核对新增项目' : '设置试点项目'}</h3>
              {!review ? (
                <>
                  <ProjectMode
                    extend={extend}
                    choose={(next) => {
                      choose(next)
                      select([])
                    }}
                  />
                  <p>
                    {extend
                      ? '向已有企业实例添加项目，最终核对时可选择沿用的账号。'
                      : '为另一家公司准备独立实例。'}
                  </p>
                  <label>
                    项目编号
                    <input value="SHOP" readOnly />
                  </label>
                </>
              ) : (
                <div className="setup-recap">
                  <ExistingAccounts
                    plan={plan}
                    reuse={reuse}
                    select={select}
                    roles={{ admin: '管理员', reviewer: '评审', developer: '开发' }}
                  />
                  <p>在部署机核对项目编号、账号来源和授权。确认前不更改已有实例。</p>
                  <pre aria-label="部署命令">
                    npm run projects -- plan --dir .vibeone/company --from
                    ./vibeone-SHOP.project.json
                  </pre>
                </div>
              )}
            </div>
            <div className="setup-footer">
              <div>
                {review && (
                  <button type="button" className="outline" onClick={() => go(false)}>
                    上一步
                  </button>
                )}
                <button type="submit" className="primary">
                  {review ? '下载项目模板' : '下一步'}
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </main>
  )
}
