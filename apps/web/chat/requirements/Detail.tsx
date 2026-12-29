import { Archive, ArchiveRestore, ArrowUpRight, CheckCheck, Pencil } from 'lucide-react'
import { phases, priorities, type Requirement } from './model.ts'

export function Detail({
  card,
  writable,
  disabled,
  edit,
  share,
  save,
}: {
  card: Requirement
  writable: boolean
  disabled: boolean
  edit: () => void
  share: (target: 'draft' | 'export') => void
  save: (next: Requirement) => void
}) {
  const archive = card.archived
  const changeable = writable && !archive
  return (
    <>
      <div className="row wrap">
        <span className="req-chip">{phases[card.phase]}</span>
        <small className="grow">
          {priorities[card.priority]}优先级{card.source && ' · ' + card.source}
        </small>
        {changeable && (
          <button className="req-outline" disabled={disabled} onClick={edit}>
            <Pencil />
            编辑
          </button>
        )}
      </div>
      <div className="req-body">
        <section>
          <h3 className="req-head" tabIndex={-1}>
            {card.title}
          </h3>
          {card.goal && <p>{card.goal}</p>}
        </section>
        {card.acceptance && (
          <section>
            <h3>验收条件</h3>
            <p>{card.acceptance}</p>
          </section>
        )}
        {card.design && (
          <section>
            <h3>设计方案</h3>
            <p>{card.design}</p>
          </section>
        )}
        {card.review && (
          <section>
            <h3>评审记录</h3>
            <p>{card.review}</p>
          </section>
        )}
        <section>
          <h3 className="row">
            <CheckCheck />
            任务{' '}
            <small>
              {card.tasks.filter((t) => t.done).length} / {card.tasks.length}
            </small>
          </h3>
          {card.tasks.map((task, index) => (
            <label className="row" key={index}>
              <input
                type="checkbox"
                checked={task.done}
                disabled={!changeable || disabled}
                onChange={() =>
                  save({
                    ...card,
                    tasks: card.tasks.map((t, i) => (i === index ? { ...t, done: !t.done } : t)),
                  })
                }
              />
              <span>{task.text}</span>
            </label>
          ))}
          {!card.tasks.length && (
            <small>{changeable ? '编辑需求可添加任务，也可以先起草拆解提纲。' : '暂无任务'}</small>
          )}
        </section>
      </div>
      {writable && (
        <footer className="row wrap">
          <button
            disabled={disabled}
            title={archive ? '恢复需求' : '归档需求'}
            aria-label={archive ? '恢复需求' : '归档需求'}
            onClick={() => save({ ...card, archived: !archive })}
          >
            {archive ? <ArchiveRestore /> : <Archive />}
            <span>{archive ? '恢复需求' : '归档需求'}</span>
          </button>
          {changeable && (
            <>
              <span className="grow" />
              <button className="req-outline" disabled={disabled} onClick={() => share('export')}>
                交接到收件箱
              </button>
              <button className="primary" disabled={disabled} onClick={() => share('draft')}>
                起草对话
                <ArrowUpRight />
              </button>
            </>
          )}
        </footer>
      )}
    </>
  )
}

export function Delivery({ back }: { back: () => void }) {
  return (
    <div className="req-share">
      <button onClick={back}>← 返回需求空间</button>
      <h3 className="req-head" tabIndex={-1}>
        交付工具
      </h3>
      <p>工单收件、任务依赖、方案评审、部署和运维使用独立服务与权限。任何人都可以按需安装。</p>
      <section>
        <h3>在本机体验完整流程</h3>
        <p>
          在 VibeOne 源码根目录执行以下命令，再用浏览器打开
          http://127.0.0.1:4317。演示使用样例项目，不要录入真实业务数据。
        </p>
        <pre>npm run delivery:prepare{'\n'}npm run delivery:demo</pre>
        <p>
          也可以下载 VibeOne-delivery-kit.zip，解压并按 README.zh-CN.md 操作。工具包里的
          install.html 提供离线部署向导。
        </p>
      </section>
      <section>
        <h3>交接一条需求</h3>
        <p>
          选择「交接到收件箱」生成工单 CSV，在交付工作台预览并导入。对接 Go 交付服务时，导出
          CloudEvents JSON，按交付指南运行 chat-intake 预演，再单独确认。
        </p>
        <small>本页不连接其他服务、不传递登录信息，也不执行生产审批。</small>
      </section>
    </div>
  )
}
