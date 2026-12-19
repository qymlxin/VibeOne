import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  example,
  template,
  parseCsv,
  readCsv,
  infer,
  mapTickets,
} from '../apps/web/src/ticket-csv.ts'
import {
  ticketInput,
  ticketRows,
  ticketText,
  ticketKey,
  ticketPreview,
  compareTickets,
  fileLimit,
  type TicketRow,
} from '../packages/contracts/ticket-imports.ts'

function parse(text: string) {
  return parseCsv(new TextEncoder().encode(text).buffer)
}
function mapped(text: string) {
  const file = parse(text)
  return mapTickets(file, infer(file), '迁移系统')
}

test('fixed downloads have BOM and CRLF, and the example is directly importable', async () => {
  assert.equal(template, '\ufeff来源系统,工单编号,标题,正文,提交人,原创建时间\r\n')
  assert.ok(example.startsWith(template))
  assert.throws(() => parse(template), /仅有表头/)
  const file = await readCsv(new File([example], '工单.CSV', { type: 'text/csv' }))
  assert.deepEqual(file, parse(example.slice(1).replaceAll('\r\n', '\n')))
  const { rows, errors, ignored } = mapped(example)
  assert.equal(ignored, 0)
  assert.deepEqual(errors, [])
  assert.equal(rows[0]?.ticket, '00071')
  assert.equal(rows[0]?.body, '增加日期筛选, 按"门店"汇总。')
  assert.equal(rows[1]?.opened, '2025-04-04T11:15:00+08:00')
  assert.equal(ticketText(rows[1]!), '退款对账\n保留原单编号。\n支持整月下载。')
  assert.ok(file.records.every((r) => r.values.every((v) => !/^[=+\-@\t\r\n]/.test(v))))
})
test('quoted delimiters, escapes and blank lines retain physical start positions', () => {
  const data = mapped(
    '\n"Issue Key","Description",created_at,Reporter\n\n" 007 ","x,\n\n""x"" ","2024-02-29",  张三 \n\n001,A😀B,,',
  )
  assert.deepEqual(data.rows, [
    {
      line: 4,
      system: '迁移系统',
      ticket: '007',
      body: 'x,\n\n"x" ',
      opened: '2024-02-29',
      author: '张三',
    },
    { line: 8, system: '迁移系统', ticket: '001', body: 'A😀B' },
  ])
  const errors = mapped(
    '编号,内容,创建时间\n1,"跨\n行",2025-02-29\n,行\n,"空编号",2025-02-20\n3,消息,2026-03-02T16:30:00\n',
  )
  assert.deepEqual(
    errors.errors.map((e) => e.line),
    [2, 4, 5, 6],
  )
  assert.match(errors.errors[1]!.message, /应有 3 列，实际 2 列/)
  assert.throws(() => parse('A,B\n1,"x\ny"\n\n2,"oops'), /第 5 行/)
})
test('reject malformed structures, invalid encoding, ambiguous headers and unsupported files', async () => {
  for (const [text, reason] of [
    ['', /文件为空/],
    ['A;B\nx;y', /英文逗号/],
    ['A,\nx,2', /表头/],
    ['ID, id \n1,2', /重复/],
    ['A,B\n1,"ok"oops', /结束引号/],
    ['A,B\n1,this"is', /成对转义/],
    ['A,B\n1,\0', /空字符/],
    ['A,B\r1,2', /CRLF/],
    ['A,"b\nc"\n1,2', /表头/],
    ['A,b\u202e\n1,2', /表头/],
  ] as const)
    assert.throws(() => parse(text), reason)
  assert.throws(() => parseCsv(Uint8Array.of(0xfe, 0xff, 65).buffer), /UTF-8/)
  await assert.rejects(readCsv(new File([example], 'x.xlsx')), /\.csv/)
  await assert.rejects(readCsv(new File(['x'.repeat(fileLimit + 1)], 'x.csv')), /256 KiB/)
  const unavailable = new File(['x'], 'x.csv')
  unavailable.arrayBuffer = async () => {
    throw Error('device name')
  }
  await assert.rejects(readCsv(unavailable), /读取失败/)
})
test('unmapped fields are never copied and formula-shaped source text stays opaque', () => {
  const parsed = parse(
    'ID,source,description,conversation,url,origin,submitter,token\n=1+1,chat,"=IMPORTDATA(""https://example.invalid/"")",c,secret,external,operator,cookie',
  )
  const mapping = infer(parsed)
  assert.equal(mapping.system, -1)
  assert.equal(mapping.author, -1)
  const result = mapTickets(parsed, mapping, ' 工单子项目 ')
  assert.deepEqual(result, {
    rows: [
      {
        line: 2,
        system: '工单子项目',
        ticket: '=1+1',
        body: '=IMPORTDATA("https://example.invalid/")',
      },
    ],
    errors: [],
    ignored: 6,
  })
  for (const invalid of [{ body: 0 }, { ticket: -1 }, { body: -1 }, { ticket: 99 }, { body: -2 }])
    assert.equal(mapTickets(parsed, { ...mapping, ...invalid }, '旧系统').errors[0]?.line, 0)
  assert.match(mapTickets(parsed, mapping, '').errors[0]!.message, /统一来源/)
  assert.deepEqual(
    mapped('工单号,摘要,详情\n001,,仅正文\n002,仅标题,\n003,,').errors.map((e) => e.line),
    [4],
  )
})
test('byte, row, column and mapped JSON limits are enforced independently', () => {
  const header = 'id,text\n'
  assert.doesNotThrow(() => parse(header + '1,' + 'x'.repeat(fileLimit - header.length - 2)))
  assert.throws(() => parse('文'.repeat(Math.ceil(fileLimit / 3))), /256 KiB/)
  assert.equal(mapped(header + '1,x\n'.repeat(200)).rows.length, 200)
  assert.throws(() => parse(header + '1,x\n'.repeat(201)), /第 202 行/)
  const header40 = Array.from({ length: 40 }, (_, i) => String(i)).join(',')
  assert.equal(parse(header40 + '\n' + header40).headers.length, 40)
  assert.throws(() => parse(header40 + ',40\n' + header40), /40 列/)
  assert.throws(() => parse(header40 + '\n' + header40 + ',40'), /第 2 行/)
  assert.match(
    mapped(header + ('1,' + '\t'.repeat(23000) + 'x\n').repeat(11)).errors[0]!.message,
    /448 KiB/,
  )
})
const first = { line: 2, system: '原系统', ticket: 'X:1', title: '订单' }
test('server shape rejects extra metadata, invalid identities, malformed dates and invalid line order', () => {
  const valid = { ...first, body: 'x'.repeat(23997) }
  assert.equal(ticketText(ticketRows.parse([valid])[0]!).length, 24000)
  for (const input of [
    [],
    [first, first],
    [{ ...first, line: 3 }, first],
    Array.from({ length: 201 }, (_, i) => ({ ...first, line: i + 2 })),
    Array.from({ length: 8 }, (_, i) => ({ ...first, line: i + 2, body: '中'.repeat(23990) })),
  ])
    assert.equal(ticketRows.safeParse(input).success, false)
  for (const override of [
    { line: 1 },
    { line: 2.1 },
    { line: fileLimit + 1 },
    { title: undefined },
    { title: '  ' },
    { title: '\n标题' },
    { body: '  ' },
    { body: 'x'.repeat(23998) },
    { author: 'a\nb' },
    { ticket: ' \u202a' },
    { ticket: ' ' },
    { ticket: '\ud800' },
    { ticket: 'x'.repeat(97) },
    { system: 'x'.repeat(65) },
    { system: '\0' },
    { opened: '2026-03-05 13:22' },
    { opened: '2026-03-05T13:22:41+32:00' },
    { url: 'https://example.org' },
    { conversation: 'chat' },
    { source: 'jira' },
    { id: 'override' },
    { requirement: 'ONE-1' },
    { state: 'linked' },
    { __unknown: true },
  ])
    assert.equal(ticketRows.safeParse([{ ...first, ...override }]).success, false)
})
test('review groups once per case-sensitive source / key and reports every conflicting line', () => {
  const rows: TicketRow[] = [
    first,
    { ...first, line: 3 },
    { ...first, line: 4, title: '修复' },
    { ...first, line: 6, system: '原系统:X', ticket: '1' },
    { ...first, line: 7, ticket: 'x:1' },
    { ...first, line: 8, ticket: 'x:1' },
  ]
  assert.notEqual(ticketKey(rows[0]!), ticketKey(rows[3]!))
  const lookups: string[] = []
  const proposal = ticketPreview.parse(
    compareTickets(rows, (row) => {
      lookups.push(ticketKey(row))
      return undefined
    }),
  )
  assert.equal(lookups.length, 3)
  assert.deepEqual(proposal, {
    added: 2,
    skipped: 1,
    conflicts: 3,
    items: [
      { line: 2, status: 'conflict', otherLine: 4, changes: ['title'] },
      { line: 3, status: 'conflict', otherLine: 4, changes: ['title'] },
      { line: 4, status: 'conflict', otherLine: 2, changes: ['title'] },
      { line: 6, status: 'add' },
      { line: 7, status: 'add' },
      { line: 8, status: 'skip', otherLine: 7 },
    ],
  })
})
test('matching prior content keeps triage state and exposes only changed field names', () => {
  const existing = { state: 'linked' as const, version: 4, requirement: 'ABC-3' }
  const rows = [
    first,
    { ...first, line: 7, title: '新标题', body: '新内容', author: '张三', opened: '2025-03-01' },
  ]
  const review = compareTickets(rows, () => ({ row: first, ...existing }))
  assert.deepEqual(review, {
    added: 0,
    skipped: 1,
    conflicts: 1,
    items: [
      { line: 2, status: 'skip', existing },
      { line: 7, status: 'conflict', existing, changes: ['title', 'body', 'author', 'opened'] },
    ],
  })
})

test('both operator guides preserve the downloadable sample and the matching API input', () => {
  const expected = mapped(example)
  for (const language of ['', '.zh-CN']) {
    const guide = readFileSync(
      new URL('../docs/guides/ticket-imports' + language + '.md', import.meta.url),
      'utf8',
    ).replaceAll('\r\n', '\n')
    const sample = guide.split('```csv\n')[1]!.split('\n```')[0]!
    assert.equal(sample, example.slice(1).replaceAll('\r\n', '\n').trimEnd())
    assert.deepEqual(mapped(sample), expected)
    const json = guide.split('```json\n')[1]!.split('\n```')[0]!
    assert.deepEqual(ticketInput.parse(JSON.parse(json)), { rows: expected.rows.slice(0, 1) })
  }
})
