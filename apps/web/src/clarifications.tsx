import { useState, type ReactNode } from 'react'
import { unresolved, type Clarification } from '../../../packages/contracts/clarifications.ts'
import { allowed, isActive, type Requirement } from '../../../packages/contracts/model.ts'
import type { Detail } from '../../../packages/contracts/views.ts'
import { Clarifications, AnswerInput, QuestionInput, QuestionHistory } from './clarify-view.tsx'
import { Form, Modal, value, type Close } from './ui.tsx'
import { useApp } from './api.ts'

type Edit = Close & { item: Requirement }

function Ask({ item, close }: Edit) {
  const { apply } = useApp()
  return (
    <Form
      title="补充问题"
      close={close}
      submit="添加问题"
      success="问题已添加"
      send={(f, _, key) =>
        apply(
          {
            type: 'requirement.ask',
            id: item.id,
            version: item.version,
            question: value(f, 'question'),
          },
          key,
        )
      }
    >
      <p>保存后由产品人员答复或说明本期排除原因。所有问题处理后才能确认需求。</p>
      <QuestionInput />
    </Form>
  )
}

export function Answer({ item, close, q }: Edit & { q: Clarification }) {
  const { apply } = useApp()
  const open = unresolved(q)
  return (
    <Form
      title={'业务澄清 · ' + q.id}
      submit={open ? '记录结论' : '重新打开'}
      close={close}
      success={open ? '已记录结论' : '问题已重新打开'}
      send={(f, _, key) => {
        const note = value(f, 'note')
        if (!note) throw Error('请写明业务答复或处理原因')
        const outcome = value(f, 'outcome')
        if (outcome !== 'answered' && outcome !== 'excluded' && outcome !== 'reopened')
          throw Error('请选择处理结论')
        return apply(
          {
            type: 'requirement.answer',
            id: item.id,
            version: item.version,
            questionId: q.id,
            outcome,
            note,
          },
          key,
        )
      }}
    >
      <AnswerInput q={q} />
    </Form>
  )
}

export function ScopeQuestions({ data }: { data: Detail }) {
  const { ws } = useApp(),
    { item } = data
  const [dialog, show] = useState<ReactNode>()
  const close = () => show(null)
  const editing =
    item.status !== 'withdrawn' && item.stage === 'definition' && !data.runs.some(isActive)
  const ask = editing && allowed(ws.member, 'product', 'developer', 'operator', 'reviewer')
  const answer = editing && allowed(ws.member, 'product')
  return (
    <>
      <Clarifications
        items={item.clarifications ?? []}
        onAdd={ask ? () => show(<Ask item={item} close={close} />) : undefined}
        onView={(q) =>
          show(
            answer ? (
              <Answer q={q} item={item} close={close} />
            ) : (
              <Modal title={'业务澄清 · ' + q.id} close={close}>
                <QuestionHistory q={q} />
              </Modal>
            ),
          )
        }
      />
      {dialog}
    </>
  )
}
