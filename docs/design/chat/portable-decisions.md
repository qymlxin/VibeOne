# Reviewing a single request at a terminal

[简体中文](portable-decisions.zh-CN.md) · [Host decisions](decisions.md) · [Terminal access](portable-cli.md)

The operator must first enable the existing [official Claude SDK decision flow](decisions.md). A primary VibeOne user can view only requests for their own turns. The terminal never connects to Claude, reads provider login data or changes provider policy. A browser or terminal decision is valid for one outstanding request on one live lease. Host authorization and exact ownership checks remain authoritative. No device, App, viewer, execution node, batch approval, persistent rule or Codex simulation is involved.

## Interaction

Use `vibeone-chat inbox PROJECT` to read pending request IDs and recent states. Listing and closing never decide a request. Use `vibeone-chat review PROJECT REQUEST_UUID` in a local foreground terminal. Check the current origin, account, project, conversation ID, turn ID, tool, scope and remaining time. Treat the summary and question contents as untrusted. **No diff or file contents are shown.** A write may overwrite a file. An edit can replace every match. Decline or leave the request pending if its impact is unclear.

```text
Project VO   Session SESSION   Turn TURN
Write src/example.rs   250 bytes
Scope only. File contents are unavailable.
Choose allow, deny or Enter to leave pending >
Confirm this single decision with the exact phrase shown >
```

For questions, choose `answer` or `deny`. Supply one answer for every question. Use the displayed one-based number, a comma-separated list for multiple choices, or `text YOUR_ANSWER`. Do not include credentials. The client converts option numbers to zero-based indices only for the Host. Review the selected answers and type the displayed action with its fresh random confirmation code. A denial also requires confirmation. Blank input, an invalid option, mismatched confirmation, timeout or cancellation sends no decision. Re-read the pending request immediately before sending. A changed, expired or missing request stops the operation. Acknowledgement records a decision and says nothing about the outcome of the tool.

## Boundaries and validation

- Use [terminal checks](https://doc.rust-lang.org/std/io/trait.IsTerminal.html), the [foreground process group](https://docs.rs/rustix/latest/rustix/termios/fn.tcgetpgrp.html) and the controlling terminal. Require all standard streams to point to the same TTY and block indicated SSH or Mosh sessions. Reject redirects, pipes, API-supplied answers and command-line decisions. Interactive confirmation uses a fresh unpredictable challenge, read directly from the controlling terminal with a [deadline](https://docs.rs/rustix/latest/rustix/event/fn.poll.html). Local terminal security still depends on the host OS and its operator.
- Enforce the [Host request bounds](decisions.md) and terminal text restrictions before showing the projection. Never read paths. Refuse unsupported tools, duplicate IDs, hidden controls and malformed questions. Do not persist answers. An ambiguous transport result permits one manually confirmed retry within the same interaction, using the exact serialized body and request UUID. No automatic resubmission. Check the inbox after leaving.
- A pre-implementation synthetic foreground terminal confirmed that only an exact two-step response passes. Test approvals, denial, question answers, expiry, stale selection, control characters, role restrictions, redirection and manual retry with temporary Host fixtures. Run `cargo test --locked --manifest-path crates/chat-cli/Cargo.toml`.
