# VibeOne · Requirement delivery

[简体中文](README.zh-CN.md) · [Product design](docs/design/delivery/product.md) · [Decision record](docs/adr/0002-delivery-platform.md) · [Project memory](MEMORY.md)

Bring chat messages and issues into a shared requirement. Review the design, split implementation work, verify a release and connect production incidents back to the original request. Companies host their own instance and use their own credentials. Coding runs are limited to the official Codex SDK and Claude Agent SDK.

## Moving from the desktop

This branch replaces the conversation-first desktop, its local execution bridges and native packaging with a web workspace, service and isolated runner. The last desktop source remains at [2820a8a](https://github.com/qymlxin/VibeOne/tree/2820a8a). Historical documentation under `docs/archive` describes that version. Keep desktop data separate. There is no automatic import, shared token store or downgrade migration. Existing plugin executables cannot be loaded into the delivery service.
