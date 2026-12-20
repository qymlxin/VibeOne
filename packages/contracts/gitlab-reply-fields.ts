import type { Field } from './catalog.ts'

const when: NonNullable<Field['when']> = ['receiveReplies', 'yes']
export const gitlabReplyFields: Field[] = [
  {
    id: 'receiveReplies',
    title: '接收业务回复',
    type: 'check',
    // Omit the disabled default to keep previous connection plan fingerprints stable.
    optional: true,
    hint: '仅核对新收工单的评论。每条候选回复会向同一 GitLab 站点查询一次状态，由产品人员决定是否采纳。',
  },
  {
    id: 'replyReader',
    title: '只读账号 ID',
    type: 'number',
    format: 'integer',
    when,
    hint: '填写 GitLab 数字 ID。请在主机单独提供该账号的 read_api 令牌。',
  },
  {
    id: 'replyAuthors',
    title: '允许回复的用户 ID',
    type: 'memo',
    format: 'ids',
    limit: 2000,
    when,
    hint: '每行一个 GitLab 数字 ID，最多 100 人。仅限人工账号。',
  },
  {
    id: 'replyService',
    title: '回告服务账号 ID',
    type: 'number',
    format: 'integer',
    when,
    alsoWhen: ['feedback', 'yes'],
    hint: '读取、回复和回告须使用不同账号。',
  },
  {
    id: 'replyAudience',
    title: '已确认项目全体成员均有权阅读来源评论',
    type: 'check',
    initial: 'no',
    when,
    confirmation: true,
    hint: '只接收非保密工单的普通评论。后续改权或删除不会同步撤销已收件。',
  },
]
