import { ShieldCheck, ShieldAlert } from 'lucide-react'
import './wecom-view.css'

export interface WecomEvidence {
  messageId: string
  corporate: boolean
  sentAt?: string
  policy: string
  chat: 'single' | 'group'
}
export const wecomChecks = {
  ready: '已认证，等待授权文本。',
  accepted: '最近一条授权文本已收件。',
  duplicate: '消息已收过，保留首次收件。',
  limited: '已按兼容设置收件，缺项见原消息。',
  missingCorp: '最近一条授权文本缺少企业 ID，已跳过。',
  missingTime: '最近一条授权文本缺少发送时间，已跳过。',
  missingBoth: '最近一条授权文本缺少企业 ID 和发送时间，已跳过。',
  identity: '消息身份或会话不在授权范围内，已跳过。',
  expired: '发送时间不在接收时段内，已跳过。',
  invalid: '消息格式不符合要求，已跳过。',
  failed: '收件中断，请核对连接与主机状态。',
}

export function WecomNotice({ check }: { check: keyof typeof wecomChecks }) {
  return <div className="wc-notice">{wecomChecks[check]}</div>
}
export function WecomProof({
  evidence,
  details = false,
}: {
  evidence: WecomEvidence
  details?: boolean
}) {
  const complete = evidence.corporate && !!evidence.sentAt
  const Icon = complete ? ShieldCheck : ShieldAlert
  return (
    <div className={'wc-proof' + (complete ? '' : ' limited')}>
      <div>
        <Icon size={14} aria-hidden />
        <span>
          {evidence.corporate ? '企业已核对' : '未附企业 ID'} ·{' '}
          {evidence.sentAt ? (
            <time dateTime={evidence.sentAt}>
              {new Date(evidence.sentAt).toLocaleString('zh-CN', { hour12: false })} 发出
            </time>
          ) : (
            '未附发送时间'
          )}
        </span>
      </div>
      {details && (
        <>
          <div>
            消息 ID <code>{evidence.messageId}</code>
          </div>
          <div>接收策略 #{evidence.policy.slice(0, 8)}</div>
        </>
      )}
    </div>
  )
}
