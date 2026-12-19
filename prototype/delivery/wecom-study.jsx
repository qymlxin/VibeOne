import './wecom-study.css'
import { useState } from 'react'
import { Moon, Sun, MessageSquare, CircleDot } from 'lucide-react'
import { ConnectionView } from '../../apps/web/src/connection-view.tsx'
import { draft } from '../../packages/contracts/connections.ts'
import { wecomTemplate } from '../../packages/contracts/wecom-template.ts'
import { WecomProof, WecomNotice } from '../../apps/web/src/wecom-view.tsx'
import { details } from '../../apps/web/src/readiness-copy.ts'

const complete = {
  messageId: 'CAIQ16HMjQYY/NGagIOAgAMgq4KM0AI=',
  chat: 'group',
  policy: 'b419a02f0b40',
  sentAt: '2026-12-18T08:32:00Z',
  corporate: true,
}
const messages = [
  {
    author: 'chen',
    origin: '群聊 · #95bf0136',
    content: '门店需要在退款报表中按品类筛选订单。',
    evidence: complete,
  },
  {
    author: 'luo',
    origin: '私聊',
    content: '想同时看到退款申请时间和实际完成时间。',
    evidence: {
      messageId: 'CAIQ1' + 'long'.repeat(55) + '=',
      chat: 'single',
      policy: 'b419a02f0b40',
      corporate: false,
    },
  },
]
export function WecomStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [mode, set] = useState('accepted')
  const [detail, select] = useState()
  const [channel, pick] = useState('')
  const guidance = details({
    id: 'chat',
    status: mode === 'failed' ? 'blocked' : 'unused',
    count: 0,
    total: mode === 'failed' ? 1 : 0,
  })
  return (
    <main style={{ width: 'min(960px,94vw)', margin: '24px auto' }}>
      <div className="ti-tools">
        <button
          className="outline"
          onClick={() => {
            theme(!dark)
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}切换主题
        </button>
        <select aria-label="模拟状态" onChange={(event) => set(event.target.value)}>
          {Object.entries({
            accepted: '已接收',
            limited: '兼容接收',
            ready: '已连接',
            missingCorp: '缺少企业 ID',
            missingTime: '缺少时间',
            missingBoth: '同时缺项',
            expired: '历史消息',
            identity: '未授权',
            invalid: '格式不符',
            duplicate: '重复投递',
            failed: '连接异常',
            pending: '读取中',
            empty: '无收件',
          }).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <section id="wc-sample" className="integration">
        <h2>需求入口与整理</h2>
        <div className="wide-row">
          <MessageSquare size={18} />
          <div className="grow">
            <strong>企业微信</strong>
            <div className="muted">官方智能机器人 · 只读文本</div>
            {mode !== 'empty' && mode !== 'pending' && <WecomNotice check={mode} />}
          </div>
          <span
            className={
              'badge ' +
              (mode === 'failed' ? 'bad' : mode === 'empty' || mode === 'pending' ? '' : 'good')
            }
          >
            <CircleDot size={13} />
            {mode === 'failed'
              ? '异常'
              : mode === 'empty'
                ? '未启用'
                : mode === 'pending'
                  ? '连接中'
                  : '已连接'}
          </span>
        </div>
        {(mode === 'failed' || mode === 'empty') && (
          <section className="readiness readiness-group">
            <h2>交付自检</h2>
            <div className="readiness-row" data-level={mode === 'failed' ? 'blocked' : 'unused'}>
              <span className="readiness-status">{mode === 'failed' ? '阻塞' : '未启用'}</span>
              <h3>消息连接</h3>
              <div className="readiness-fact">
                {guidance.fact}
                <p>{guidance.next}</p>
              </div>
              <button
                className="link"
                onClick={() => document.querySelector('[aria-label=添加企业微信]')?.focus()}
              >
                配置接入
              </button>
            </div>
          </section>
        )}
        <h2>收件箱</h2>
        <select
          aria-label="收件来源"
          value={channel}
          onChange={(e) => pick(e.target.value)}
          className={'source-select' + (channel ? ' active' : '')}
        >
          <option value="">全部来源</option>
          <option value="wecom">企业微信</option>
        </select>
        {mode === 'empty' ? (
          <p role="status">待整理收件已清空。</p>
        ) : mode === 'pending' ? (
          <p role="status">正在读取消息…</p>
        ) : (
          messages.map((row, index) => (
            <section key={index} className="intake record">
              <div className="grow">
                <div className="clusters">
                  <span className="badge channel wecom">企业微信</span>
                  <strong>{row.author}</strong>
                  <small>{row.origin}</small>
                </div>
                <WecomProof evidence={row.evidence} />
                <button className="message" onClick={() => select(row)}>
                  {row.content}
                </button>
              </div>
            </section>
          ))
        )}
      </section>
      <ConnectionView
        Modal={Modal}
        templates={[{ ...wecomTemplate, icon: MessageSquare }]}
        installed={[]}
        project="SHOP"
        commands="请由部署管理员核对方案。"
        prepare={draft}
        restore={() => []}
        save={() => {}}
        review={async () => ({
          issues: [],
          credentials: [{ name: 'SHOP_WECOM_APP', source: 'operator', purpose: '企业微信' }],
        })}
      />
      {detail && (
        <Modal title="原始消息" close={() => select(undefined)}>
          <section className="record wc-source">
            <div className="clusters">
              <strong>企业微信 · {detail.origin}</strong>
              <small>{detail.author}</small>
            </div>
            <WecomProof evidence={detail.evidence} details />
            <p className="text">{detail.content}</p>
          </section>
        </Modal>
      )}
    </main>
  )
}
