# Reading code and source messages

[简体中文](code-reading.zh-CN.md) · [Prototype](code-reading.html) · [Earlier input and history](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/core-functions.md) · [react-markdown](https://github.com/remarkjs/react-markdown) · [Clipboard API](https://www.w3.org/TR/clipboard-apis/)

Keep this inside the existing lazy answer renderer. The reader already receives the displayed message. Sending an entire answer to an App would broaden access. No Host, SDK or Electron change. Continue to show a plain-text fallback when rendering is unavailable. A small control after the answer switches between the formatted answer and the exact received Markdown. Do not show private reasoning or fetch links, fonts, images or syntax definitions.

For a code block use a quiet header with a short language label, line count, fold, wrap and Copy. Keep preformatted whitespace and no line numbers in copied data. Copy only plain code after a user gesture. Remove the single newline that the Markdown renderer adds to the code block. Keep blank lines of the original block. Bounded-height independent scrolling, selectable text and a distinct focused state work at 320 px. A diff highlights additions, removals and context with the signs still visible. Keep arbitrary languages literal. Never insert HTML, write files or run code.

Check long lines and blocks, raw text round trip, collapsed and wrapped states, suspicious control characters, attempted remote images and markup, isolated clipboard success and denial, streaming updates and keyboard navigation. Render copy failures inline. Clear confirmations when content changes. Keep the system palette, monospace font and reduced motion.
