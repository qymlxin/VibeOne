import {
  columnLimit,
  fileLimit,
  recordLimit,
  ticketRow,
  ticketRows,
  type TicketRow,
} from '../../../packages/contracts/ticket-imports.ts'

export const fields = {
  system: '来源系统',
  ticket: '工单编号',
  title: '标题',
  body: '正文',
  author: '提交人',
  opened: '原创建时间',
}
export type Field = keyof typeof fields
export const order = Object.keys(fields) as Field[]
const aliases: Record<Field, string[]> = {
  system: ['system', 'source', 'origin', '来源', '原系统'],
  ticket: ['ticket', 'ticket id', 'id', 'issue id', 'issue key', 'key', '编号', '工单号', '工单id'],
  title: ['title', 'subject', 'summary', '摘要', '主题'],
  body: ['body', 'text', 'description', 'content', '内容', '描述', '详情', '工单内容'],
  author: ['author', 'reporter', 'requester', 'sender', '发件人', '创建人', '提单人'],
  opened: ['opened', 'created', 'created at', '创建时间', '提单时间'],
}
export const template = '\ufeff' + Object.values(fields).join(',') + '\r\n'
export const example =
  template +
  '旧客服,00071,订单导出,"增加日期筛选, 按""门店""汇总。",周雯,2025-04-03\r\n' +
  '旧客服,00072,退款对账,"保留原单编号。\r\n支持整月下载。",胡宇,2025-04-04T11:15:00+08:00\r\n'
type RecordLine = { line: number; values: string[] }
export type TicketFile = { headers: string[]; records: RecordLine[] }
export type Mapping = Record<Field, number>
export type Errors = { line: number; message: string }
export type Parsed = { rows: TicketRow[]; errors: Errors[]; ignored: number }

export function parseCsv(bytes: ArrayBuffer): TicketFile {
  if (bytes.byteLength > fileLimit) throw Error('文件超过 256 KiB，请拆分后导入。')
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error('无法读取 UTF-8，请转换编码后再选择。')
  }
  const records: RecordLine[] = []
  let line = 1,
    start = 1,
    cell = '',
    values: string[] = [],
    quoted = false,
    closed = false
  const problem = (reason: string) => Error('第 ' + start + ' 行 · ' + reason)
  function field() {
    if (values.length >= columnLimit) throw problem('最多支持 40 列。')
    values.push(cell)
    cell = ''
    closed = false
  }
  function record() {
    if (cell || closed || values.length) {
      field()
      if (records.length > recordLimit) throw problem('数据超过 200 条，请拆分后导入。')
      records.push({ line: start, values })
      values = []
    }
  }
  for (let i = 0; i < content.length; i++) {
    let c = content[i]!
    if (c === '\r') {
      if (content[i + 1] !== '\n') throw problem('回车后需要换行，请改用 CRLF 或 LF。')
      c = '\n'
      i++
    }
    if (c === '\u0000') throw problem('包含无效的空字符。')
    if (quoted) {
      if (c === '"') {
        if (content[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else {
        cell += c
        if (c === '\n') line++
      }
    } else if (c === ',') field()
    else if (c === '\n') {
      record()
      start = ++line
    } else if (closed) throw problem('结束引号后只能是逗号或换行。')
    else if (c === '"') {
      if (cell) throw problem('字段内的引号需成对转义。')
      quoted = true
    } else cell += c
  }
  if (quoted) throw problem('引号未闭合。')
  record()
  const first = records.shift()
  if (!first) throw Error('文件为空，请使用带表头的 CSV。')
  start = first.line
  const headers = first.values.map((name) => name.trim())
  if (headers.length < 2) throw problem('请使用英文逗号分隔工单编号与内容。')
  if (
    headers.some(
      (h) => !h || h.length > 120 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(h),
    )
  )
    throw problem('表头应为 1–120 字的单行名称。')
  if (new Set(headers.map((h) => h.toLowerCase())).size !== headers.length)
    throw problem('表头名称重复，请改为不同名称。')
  if (!records.length) throw Error('仅有表头，请填写数据行后重新选择。')
  return { headers, records }
}
export async function readCsv(file: File) {
  if (!/\.csv$/i.test(file.name)) throw Error('请选择扩展名为 .csv 的纯文本文件。')
  if (file.size > fileLimit) throw Error('文件超过 256 KiB，请拆分后导入。')
  const bytes = await file.arrayBuffer().catch(() => {
    throw Error('读取失败，请重新选择文件。')
  })
  return parseCsv(bytes)
}
export function infer({ headers }: TicketFile): Mapping {
  return Object.fromEntries(
    order.map((key) => {
      const candidates = headers
        .map((name, i) => ({ name: name.toLowerCase().replace(/[_-]+/g, ' '), i }))
        .filter(({ name }) => [fields[key], ...aliases[key]].includes(name))
      return [key, candidates.length === 1 ? candidates[0]!.i : -1]
    }),
  ) as Mapping
}
const guidance: Record<Field, string> = {
  system: '来源系统需为 1–64 字的单行文本',
  ticket: '工单编号需为 1–96 字的单行文本',
  title: '标题需为 1–180 字的单行文本，标题和正文至少填写一项',
  body: '标题与正文合计最多 24,000 字，不可含无效控制字符',
  author: '提交人最多 180 字且不可换行',
  opened: '原创建时间需为有效日期或带时区的时间戳，如 2025-04-04T11:15:00+08:00',
}
export function mapTickets(file: TicketFile, map: Mapping, system: string): Parsed {
  const assigned = order.map((field) => map[field]).filter((col) => col >= 0)
  const ignored = file.headers.length - new Set(assigned).size
  const fail = (message: string) => ({ rows: [], errors: [{ line: 0, message }], ignored })
  if (order.some((k) => !Number.isInteger(map[k]) || map[k] < -1 || map[k] >= file.headers.length))
    return fail('映射列不存在，请重新选择。')
  if (new Set(assigned).size !== assigned.length) return fail('每列只能使用一次，请调整重复映射。')
  if (map.system < 0 && !system.trim()) return fail('请填写统一来源或选择来源系统列。')
  if (map.ticket < 0) return fail('请选择稳定的工单编号列。')
  if (map.title < 0 && map.body < 0) return fail('请选择标题或正文列。')
  const rows: TicketRow[] = [],
    errors: Errors[] = []
  for (const { line, values } of file.records) {
    if (values.length !== file.headers.length) {
      errors.push({
        line,
        message: '应有 ' + file.headers.length + ' 列，实际 ' + values.length + ' 列。',
      })
      continue
    }
    const input: Record<string, string | number> = { line }
    if (map.system < 0) input.system = system
    for (const field of order) {
      const value = values[map[field]]
      if (value?.trim()) input[field] = value
    }
    const parsed = ticketRow.safeParse(input)
    if (parsed.success) rows.push(parsed.data)
    else
      errors.push({
        line,
        message: [
          ...new Set(
            parsed.error.issues.map((i) => guidance[i.path[0] as Field] ?? '字段格式错误'),
          ),
        ].join('。'),
      })
  }
  if (!errors.length && !ticketRows.safeParse(rows).success)
    return fail('映射内容超过 448 KiB，请拆分后导入。')
  return { rows, errors, ignored }
}
