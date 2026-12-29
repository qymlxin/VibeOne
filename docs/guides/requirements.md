# From a requirement to delivery

[简体中文](requirements.zh-CN.md) · [Mac quickstart](personal-desktop.md) · [Interaction and prototype](../design/chat/requirements.md) · [Storage contract](../adr/0006-one-workspace.md)

## Record project requirements

Open 需求空间 under the project name on the left. On a narrow screen, open the top-left menu first. Turn on 显示需求空间 in settings if hidden. This works on desktop and web without enabling an agent or deploying a delivery service.

![Example requirement showing its source, acceptance criteria, design, review, tasks and handoff](../images/requirements.png)

1. Select 新建需求. Enter a title and goal. Add a source ticket, priority, phase, acceptance criteria, design, review notes and tasks as needed. Click 保存需求. Alternatively, choose 引用新建 in a conversation, trim the quotation and select 将核对后的引用转为需求. Check the audience before saving.
2. Search by ticket or task, mark tasks complete and update the phase. Restore archived items from 已归档. Closing or hiding the panel preserves saved records. If another window saved first, keep a copy of your changes and review the latest record before updating it.
3. Use 起草对话 to clarify requirements, design a solution, split tasks, implement, review, check acceptance or plan a release. Review the text, choose participants and confirm the new conversation. Edit the new draft before explicitly sending it. The prompt describes the task. [Local access controls](../design/chat/personal-write.md) enforce permissions. Keep access read-only when that is required.

**Visibility** — Authorized members of the project on this Host can read its requirements. Viewers cannot change or hand off items. Temporary paired devices and execution nodes have no access to records. The local Rust Host stores them in SQLite, the connected Go Host in PostgreSQL. Each project's record collections share a limit of 512 records and 4 MiB, up to 24 KiB per serialized record. Archived records still count. Different Hosts and independent delivery databases do not sync automatically.

## Open the full delivery workspace

Every user can opt into the [delivery tools](../../delivery/README.md). Back up each existing database and configuration independently. Keep the local chat directory separate from delivery data.

- Download the [delivery kit](https://github.com/qymlxin/VibeOne/releases/download/v0.5.0/VibeOne-delivery-kit.zip) and [checksum](https://github.com/qymlxin/VibeOne/releases/download/v0.5.0/VibeOne-delivery-kit.zip.sha256) together. Run `shasum -a 256 -c VibeOne-delivery-kit.zip.sha256`. After verification, unzip and open `install.html` for the offline guide. To run the service, unpack `VibeOne.tar.gz`, enter `VibeOne/` and follow the included installation instructions. The internal `0.3.1` preserves the original deployment format.
- To try the full demo from a source checkout, use Node.js 22.18+ and npm 10 in the repository root. This demo retains the original Node.js and SQLite service. Open the [local workspace](http://127.0.0.1:4317/). It signs in automatically. Use fictional data only. Follow the [workflow guide](../../delivery/docs/guides/workflow.md) for intake, reviews, dependencies, acceptance, release and operations.

```sh
npm run delivery:prepare
npm run delivery:demo
```

For concurrent service, set up [Go and PostgreSQL](../../delivery/docs/guides/cluster-demo.md) and run `npm run delivery:cluster`. This service supports its own intake, breakdown, review and verification flow. The compatibility service retains the full set of earlier channel and operations adapters. The desktop starts neither service.

## Hand off one requirement

Open a saved requirement and click 交接到收件箱. Choose a format, review the text, remove sensitive information and click 生成交接文件. Download in a browser or copy the generated text on desktop and save it as plain UTF-8. The preview sends nothing. Only hand off to a project allowed to receive this text.

- **Ticket CSV** — Open 收件箱 → 导入工单 in the full workspace. Verify the project, column mapping and duplicates before confirming. Follow [triage steps](../../delivery/docs/guides/ticket-imports.md) to group tickets into a requirement.
- **CloudEvents JSON** — CloudEvents is an event envelope format. Run the separate [chat-intake tool](../design/chat/intake-bridge.md) in preview mode. Check the source project, destination and confirmation digest, then confirm with dedicated receiver permissions. Reuse the exact same file for retries.

Review notes here document discussions. The delivery service separately authorizes formal approvals, release credentials, gateway changes and production actions.
