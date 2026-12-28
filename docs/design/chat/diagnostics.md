# Reviewed diagnostics export

[简体中文](diagnostics.zh-CN.md) · [Interactive study](diagnostics.html) · [Trusted Apps](apps.md) · [Project summary](insights.md)

## Why a new report

The [original desktop settings](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/settings/SettingsCenter.tsx#L846) let the operator refresh and copy a report. The [kernel](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs#L2768) included a process ID, a private directory and 50 recent event payloads. Restore the review step in an optional App. Follow [OWASP's guidance on data to exclude](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude) and construct a compact allowlist from a single project. Counts can reveal operating scale. Review before distributing a file.

## Access and lifetime

Stage `examples/chat-plugins/diagnostics` as `dev.vibeone.diagnostics` only in a reviewed catalog. Same-origin Apps are trusted code. SDK permissions limit the provided services and do not isolate JavaScript. Keep this module self-contained. Grant only `insights.read`. In **项目插件**, choose **信任并启用 导出脱敏诊断** and then **预览脱敏诊断**. Activation does no work beyond registration. The explicit command requests `insights.current` through the existing [App API](../../../packages/plugin-sdk/src/app.ts) exactly once. The Host checks primary membership in the current project. An unavailable or invalid snapshot shows a retry instruction without provider error details or a previous report. Closing the dialog aborts the request. Reopen the command for fresh counts.

Rebuild the report field by field before passing it to the temporary panel. No background updates, extra endpoints, model calls, user files, logs, OS probes, clipboard calls, persistent report cache or outbound transfer. Closing the view drops its report. **停用 导出脱敏诊断** removes the command and prevents a late result or stale action. Files the user already downloaded remain under their control.

## JSON v1

| Field                                             | Meaning                                                                                                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formatVersion`, `appApiVersion`, `schemaVersion` | Fixed report format `1`, App SDK contract `"0.1"` and current Host database schema `1`. No Host or provider release is inferred.                           |
| `agents`, `sessions`, `archived`                  | Project Agent count, conversations including archives, and the archived subset.                                                                            |
| `node.online`, `node.engines`                     | Boolean and the supported live names `codex` and `claude` in fixed order. No live engines means offline.                                                   |
| `total`                                           | Only `turns`, `queued`, `running`, `cancelling`, `failed`, `interrupted` and `contextErrors` across retained turns. Error counts may overlap other states. |

Use nonnegative safe integers. Reject an oversized subset, invalid version, unknown or repeated engine, inconsistent node state or malformed number. Ignore all additional fields, including member counts, provider usage, daily totals, addresses, dates, IDs, sessions, titles and error messages. Serialize only this shape with two spaces, one trailing newline and UTF-8. Keep preview and download byte-identical.

## Review and browser checks

Show a read-only JSON field, count summary, explicit **选中全部** and **下载诊断 JSON**. Selection leaves copying to the user. A genuine download action creates a local `application/json` Blob named `vibeone-diagnostics.json` and [releases its temporary URL](https://developer.mozilla.org/en-US/docs/Web/API/URL/revokeObjectURL_static). The [download attribute](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAnchorElement/download) cannot guarantee a save. Preserve the [desktop restriction](../../../clients/desktop/policy.mjs) and offer manual selection if downloads are unavailable. No success notification implies a saved file.

Check the prototype at 320, 360, 760 and 1100 CSS pixels in both themes using synthetic data. Cover keyboard selection, download bytes, a failed attempt and retry, an offline node and narrow wrapping. Then verify both Hosts with the staged App, extra fields, malformed inputs, cancellation, disabled behavior and no automatic downloads.
