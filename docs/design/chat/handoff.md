# Structured handoff suggestions

[中文](handoff.zh-CN.md) · [Prototype](handoff.html) · [Prior convention](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/workbench/src/state/spaces.rs) · [Draft rules](workbench.md)

Treat the reply as untrusted content. In an existing group with one selected recipient, choosing /handoff inserts an editable request with the names and IDs of the other group members. No hidden system prompt or tool call is added. The ordinary composer remains available. Reject an oversized combined draft at send time.

The trusted client owns target resolution and the review boundary. It never grants Apps access to the roster or full replies. Only after the user opens the existing handoff sheet does it inspect a single trailing fenced vibeone-handoff block. Accept JSON with exactly two string fields, to and message. Require an exact current peer ID other than the author and 1–8000 UTF-8 bytes of nonblank, readable text. Ignore malformed blocks, duplicate fields, multiple proposals, unexpected keys, hidden direction controls and stale recipients. Always preserve the original answer.

Start with a normal manual quote. Show the proposed recipient, engine and plain text separately. Choosing the proposal fills a separate editable version and preserves manual edits. Recheck the target when adding to the existing draft. Sending is a separate human action through the normal queue and official SDK. No automation, credential access or new Host or App permissions. Test cancellation, focus, switching modes, invalid targets, 320 px dark layout and no additional turns on either Host.
