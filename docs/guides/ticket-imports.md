# Bring historical tickets into the inbox

[简体中文](ticket-imports.zh-CN.md) · [Workflow](workflow.md) · [Live intake](integration.md) · [Design](../design/delivery/ticket-imports.md)

Use a project `product` or `admin` account. An **import batch** contains the new historical inbox items accepted in a single transaction. They are visible to all project members, including viewers. Use a private project with the right audience. Remove sensitive fields before sharing. In the [local demo inbox](http://127.0.0.1:4317/#/VO/inbox), use the fictional sample only.

## Try two tickets

1. Open **收件箱 → 导入工单**. Check the project name and ID. **下载模板** gives you the headers. **下载样例** gives you two complete tickets. Both downloads are fixed UTF-8 CSV files with a byte order mark (BOM).
2. Select the downloaded sample. Verify the source system, ticket IDs and mapped columns in the local preview. Check that `00071` kept its leading zeros. File selection and mapping happen in this browser.
3. Choose **预览导入**. Only mapped fields and source line numbers go to this project. The server checks duplicates without writing. Review the counts. Expand a row to see the original text and sender. On the first run in a clean project expect two additions.
4. Check the confirmation and select **确认导入 2 条**. Choose **查看本批收件** to see the new pending items. Select both and use **合并建单**. Verify the description, add acceptance criteria, confirm the owner and save. **需求来源** retains the original rows.
5. Reopen **导入工单 → 导入记录**. Choose the batch to see all its new items in file order, including dismissed and linked rows. Filter by triage state or search and use **移除批次筛选** to leave the batch. Repeat the sample preview. Both rows are skipped and their current state is retained.

```csv
来源系统,工单编号,标题,正文,提交人,原创建时间
旧客服,00071,订单导出,"增加日期筛选, 按""门店""汇总。",周雯,2025-04-03
旧客服,00072,退款对账,"保留原单编号。
支持整月下载。",胡宇,2025-04-04T11:15:00+08:00
```

## Prepare a file

Save a UTF-8 `.csv` with or without a BOM. Use commas and CRLF or LF newlines. Quote fields containing commas, line breaks or quotes. Double a quote inside a quoted cell. Leave empty optional cells between delimiters. Empty lines outside a record are skipped. Every record needs the same number of cells as the header. Error lines count from 1 and refer to the first physical line of the record, including line breaks inside earlier fields.

Use 2–40 unique, nonempty column headings of up to 120 characters. Map each column at most once. If two headings are plausible, choose manually. Unmapped columns and file names stay local. Treat identifiers as text in the source tool. Formula-like strings, HTML and URLs are displayed as text. Spreadsheet workbooks, attachments, links to files and macros are unsupported.

| Column | Rule |
| --- | --- |
| 来源系统 · `system` | Required, up to 64 characters. Select a column or enter a single **统一来源**. Use a stable label per upstream project, such as `support-east`. |
| 工单编号 · `ticket` | Required, up to 96 characters. Retain original case and zeros. |
| 标题 · `title` | Up to 180 characters. Each row needs a title or body. |
| 正文 · `body` | Multiline text. The title, one joining LF if both fields exist, and the body together fit 24,000 characters. |
| 提交人 · `author` | Optional, up to 180 characters. Missing values display as **未记录**. |
| 原创建时间 · `opened` | Optional date or timestamp with seconds and zone, for example `2025-04-03` or `2025-04-04T11:15:00+08:00`. This preserves the source date separately from import time. |

Text lengths use UTF-16 code units. Keep system, key, title and sender on one line. The browser normalizes CRLF to LF and trims the four single-line fields. Body whitespace is retained when the body contains text. Split large exports into files of at most 256 KiB and 200 records each, repeating the headers. Canonical mapped rows must fit 448 KiB of UTF-8 JSON.

## Review and recovery

- VibeOne identifies historical tickets by project, `csv` source, trimmed source system and trimmed ticket ID. Case matters. A different system is a different ticket. Use the same labels for every export. A verified live channel has its own namespace. Choose a cutover date to avoid overlapping a backfill with a live feed.
- Identical repeats in the file or in any inbox state are skipped. Differences in title, body, sender or original date block the entire batch. **冲突** shows the fields, another file line or the prior inbox state. Check the original data, use **调整映射** and preview again. Existing work stays unchanged. For a later update, add a new message and link it manually.
- If the browser loses the response, repeat the unchanged confirmation in the same dialog. After a reload check **导入记录**. If another member changed the data, permissions changed or the server restarted before commit, preview again. Each file is atomic. Completed imports remain in the inbox. Use **忽略** with a reason to set incorrect pending items aside.
- Import runs entirely in the project. A source label such as Feishu grants no verified conversation or reply address. It triggers no AI, customer reply or plugin delivery. Any later [draft request](intake-drafts.md) needs its own human review. Manual triage remains available without a service.

## Member API

Use the [project member API](integration.md) under `/api/projects/{project}/` and send JSON. POST to `ticket-imports/preview` with mapped rows in increasing physical line order. This example represents the first sample row.

```json
{
  "rows": [
    {
      "line": 2,
      "system": "旧客服",
      "ticket": "00071",
      "title": "订单导出",
      "body": "增加日期筛选, 按\"门店\"汇总。",
      "author": "周雯",
      "opened": "2025-04-03"
    }
  ]
}
```

Review `items`, `added`, `skipped` and `conflicts`. A `token` appears only for a conflict-free change. After human confirmation, POST the same `rows`, the returned `token` and `"type": "import.tickets"` to `commands` with a fresh `Idempotency-Key`. The returned `id` is the batch UUID. Reuse the same key only to retry the same request. On HTTP 409 review again. GET `ticket-imports?offset=0` lists 20 receipts per page. GET `queue?kind=intake&scope=all&source=csv&batch={id}` lists the added items. Local audit records `import.item` and `import.complete` identify the actor and affected records. The audit export omits customer text.
