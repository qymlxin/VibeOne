# Remote Machine Maintenance & AI-Controlled Operations (Design Review Package)

简体中文版：[README.md](./README.md)

This directory contains the complete design specification and interactive prototype for VibeOne's **Remote Machine Maintenance (HexHub-style SSH/SFTP/Monitoring)**, **External Resource abstraction**, and **Five-Layer Security Sandbox & Permission Model** for AI-assisted operations and future release pipelines. This branch is **design-only** and introduces no production code changes.

## Interactive Prototype (Zero-Dependency, Browser-Ready)

- Prototype file: [../../design-demos/remote-ops.html](../../design-demos/remote-ops.html)
- How to preview: Open the HTML file directly in any modern browser (supports built-in Light/Dark theme switching), or run `python3 -m http.server 8080 -d docs/design-demos` and visit `http://127.0.0.1:8080/remote-ops.html`.
- What you can try: Environment-grouped host tree (`prod`/`staging`/`dev`), Add Host + TOFU fingerprint modal, interactive SSH terminal & snippets, SFTP path-whitelist boundaries, host metrics & container/service table, VibeOne `TurnTrajectory` inline approval card, real-time Shell Policy Dry-Run simulator, and emergency Kill Switch.

## Design Documents

| Document | English | 简体中文 |
| --- | --- | --- |
| **PRD, Overall Solution & Five-Layer Sandbox** | [prd-and-solution.en.md](./prd-and-solution.en.md) | [prd-and-solution.zh-CN.md](./prd-and-solution.zh-CN.md) |
| **Technical Architecture (`VibeOne` / `VibeOnePlugin` split, `russh`, Schema, Local MCP Bridge)** | [tech-architecture.en.md](./tech-architecture.en.md) | [tech-architecture.zh-CN.md](./tech-architecture.zh-CN.md) |
| **Technical Roadmap (M0–M4), WBS Task Breakdown & Test/Red-Team Plan** | [roadmap-and-tests.en.md](./roadmap-and-tests.en.md) | [roadmap-and-tests.zh-CN.md](./roadmap-and-tests.zh-CN.md) |

## Key Decisions for Review

1. **Two-Repo Boundary**: Keep the Trusted Computing Base (OS Keychain credential vault, `russh` session pool, static command/path policy engine, core SSH/SFTP routes, cross-client approvals, and audit log) inside `VibeOne`'s Rust microkernel; place richer ops views (monitoring dashboards, Docker/Systemd panels, snippet library, command broadcast, and future K8s/DB adapters) in `VibeOnePlugin`.
2. **Unified Sandbox for ACP Agents**: Expose a loopback MCP Bridge inside `vibeone-daemon` with short-lived session tokens so external ACP agents (Codex / Claude Code) go through the exact same sandbox, approval gate, and audit pipeline as `builtin.loop.react` with zero SSH credential exposure.
3. **Production (`prod`) Hard Ceiling**: Even when global `approval_policy` is set to `full_access`, write/service operations on `prod` hosts still enforce mandatory human approval; L3 destructive/escape commands are hard-blocked with no approval bypass.
4. **Time-Bounded Ops Lease**: Replace perpetual `ApproveAlways` for remote hosts with scoped, expiring `OpsLease` grants (bounded by TTL, allowed directories, and command set) paired with a one-click Kill Switch for future release workflows.
