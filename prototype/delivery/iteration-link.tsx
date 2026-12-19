import { CalendarDays, ChevronRight } from 'lucide-react'
import './iteration-link.css'
export function IterationLink({
  plan,
  visit,
}: {
  plan: { id: string; name: string; end: string }
  visit: (id: string) => void
}) {
  return (
    <>
      <div className="separator" />
      <h4>所在迭代</h4>
      <button type="button" className="iteration-link" onClick={() => visit(plan.id)}>
        <CalendarDays size={16} aria-hidden />
        <span>
          {plan.name}
          <small>{plan.end} 截止 · UTC</small>
        </span>
        <ChevronRight size={14} aria-hidden />
      </button>
    </>
  )
}
