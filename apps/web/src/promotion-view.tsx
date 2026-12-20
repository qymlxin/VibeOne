import { Check, LockKeyhole } from 'lucide-react'
import './promotion.css'

export interface PathView {
  names: string[]
  index: number
  done?: boolean
  changed?: boolean
}
export function ReleasePath({ names, index, done, changed }: PathView) {
  return (
    <section className="release-path" aria-label="发布路径">
      <header>
        <strong>发布路径</strong>
        <small>{done ? '已完成' : index + 1 + ' / ' + names.length} · 同一构建</small>
      </header>
      <ol>
        {names.map((name, i) => {
          const verified = done || i < index
          const current = !done && i === index
          return (
            <li
              key={i}
              className={verified ? 'verified' : undefined}
              aria-current={current ? 'step' : undefined}
            >
              <span aria-hidden>{verified ? <Check size={13} /> : i + 1}</span>
              <div>
                <strong>{name}</strong>
                <small>{verified ? '已通过' : current ? '当前环境' : '待验证'}</small>
              </div>
            </li>
          )
        })}
      </ol>
      {!done &&
        (changed ? (
          <p className="warn" role="alert">
            <LockKeyhole size={14} aria-hidden /> 发布配置发生变化。请联系管理员核对原路径与检查项。
          </p>
        ) : (
          <p>每个环境单独提交计划、审批并检查。最后一个环境通过后才能交付。</p>
        ))}
    </section>
  )
}
export function NextEnvironment({ name }: { name: string }) {
  return (
    <section className="next-environment">
      <strong>下一环境 · {name}</strong>
      <p>复核健康检查与未解决事件，保留本次验证记录并释放当前环境。下一环境需另行申请和审批。</p>
    </section>
  )
}
