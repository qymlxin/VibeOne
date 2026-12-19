import { Building2, FolderPlus } from 'lucide-react'
import type { SetupTemplate } from '../../../packages/contracts/setup.ts'
import './project-options.css'

export function ProjectMode({
  extend,
  choose,
}: {
  extend: boolean
  choose: (value: boolean) => void
}) {
  return (
    <div className="setup-destination" role="group" aria-label="安装位置">
      <button type="button" aria-pressed={!extend} onClick={() => choose(false)}>
        <Building2 size={16} />
        独立实例
      </button>
      <button type="button" aria-pressed={extend} onClick={() => choose(true)}>
        <FolderPlus size={16} />
        已有实例增设项目
      </button>
    </div>
  )
}
type Props = {
  plan: SetupTemplate
  reuse: string[]
  select: (ids: string[]) => void
  roles: Record<string, string>
}
export function ExistingAccounts({ plan, reuse, select, roles }: Props) {
  const count = plan.members.length - reuse.length
  return (
    <div className="project-reuse">
      <h4>沿用实例账号</h4>
      <p>
        仅勾选身份已核实的账号。沿用现有登录方式，只授予本项目所列角色。未勾选的账号将新建，重名时由主机阻止。
      </p>
      {plan.members.map(({ id, name, role }) => (
        <label className="setup-option" key={id}>
          <input
            type="checkbox"
            checked={reuse.includes(id)}
            aria-label={'沿用 ' + id + ' ' + name + ' ' + roles[role]}
            onChange={(e) =>
              select(e.target.checked ? [...reuse, id] : reuse.filter((i) => i !== id))
            }
          />
          <span>
            <b>{id}</b>
            <small>
              {name} · {roles[role]}
            </small>
          </span>
        </label>
      ))}
      <p role="status">
        沿用 {reuse.length} 个账号 · 新建 {count} 个账号
      </p>
    </div>
  )
}
