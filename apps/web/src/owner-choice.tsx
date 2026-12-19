import { useId } from 'react'
import type { Actor } from '../../../packages/contracts/model.ts'
import { ownerLabels } from './owner-labels.ts'
import './owner-choice.css'

type Props = {
  members: readonly Actor[]
  choices: readonly Actor[]
  label: string
  name: string
  selected?: string
  choose: (id: string) => void
  missing: string
}

export function OwnerChoice({ members, choices, label, name, selected, choose, missing }: Props) {
  const description = useId()
  const labels = ownerLabels(members)
  const current = choices.find((member) => member.id === selected)
  const shared = current && labels.get(current.id) !== current.name
  return (
    <span className="owner-choice" data-shared={shared || undefined}>
      <select
        required
        name={name}
        aria-label={label}
        aria-describedby={shared ? description : undefined}
        value={current?.id ?? ''}
        onChange={(event) => choose(event.target.value)}
      >
        {!current && (
          <option value="" disabled>
            {missing}
          </option>
        )}
        {choices.map((m) => (
          <option key={m.id} value={m.id}>
            {labels.get(m.id) ?? m.name}
          </option>
        ))}
      </select>
      {shared && <small id={description}>成员编号 · {current.id}</small>}
    </span>
  )
}
