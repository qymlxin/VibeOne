# Local document reader

[简体中文](desktop-reader.zh-CN.md) · [Prototype](desktop-reader.html) · [Old file previews](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/features/in-app-preview.md) · [Desktop trust boundary](tools.md)

## Scope

Restore formatted reading beside the existing Pierre source viewer, taking inspiration from the [VS Code Markdown preview](https://github.com/microsoft/vscode/tree/main/extensions/markdown-language-features). Package `dev.vibeone.reader` as an optional offline desktop App. It can request only `workspace.read` for a single Markdown, MDX, HTML or SVG document under the current root. Use the existing Rust reader and recheck the root and grant before returning complete UTF-8 text up to 256 KiB. No directory list, file changes, model, desktop service, remote access or retained copy. Without it, source browsing and the separate raster preview remain available.

## Panel

Use the current neutral palette, 13 px controls, blue focus and a comfortable line length. Open from the enabled toolbar, search or last read file. The first row accepts a relative path and reloads on Enter. The second switches between reading and source without rereading. Name the current file. Wrap long paths, scroll wide code and tables within the document, and keep compact actions available at 320 px. Show loading, empty, invalid type, size limit, retry, failed parsing and source fallback. Links to supported siblings or children are explicit buttons that authorize a fresh read and allow return. External links stay inert. Select a code block for manual copying. Provide a grid, light and dark canvas and a replay action for SVG. Keep no preferences outside this tab. Closing it, changing root or disabling the App releases the content.

## Data handling

- Parse [Markdown](https://marked.js.org/) with GFM tables and task items. MDX is treated as text and Markdown. Process the resulting untrusted markup and HTML with [parse5](https://parse5.js.org/) in a disposable offline worker, with a timeout, size, depth and node limits. Project only known structure and text into React elements. Drop page styles, scripts, embeds, forms, event handlers, SVG markup, external resources and arbitrary attributes. Never mount document HTML or evaluate JSX.
- Show SVG only as a self-contained [image](https://developer.mozilla.org/en-US/docs/Web/SVG/Guides/SVG_as_an_image). No inline DOM, document frame or executable script. Refuse declarations and embedded active resources. Hide the image when source is selected or the tab is hidden. Replay reloads the local image. Scripted diagrams and arbitrary HTML applications require a separate environment.
- Before release check both themes, narrow screens, keyboard, ordinary tables and tasks, code selection, sibling navigation, external links, missing documents, large files and disabled permissions. Test a reader-only build and a build without this panel, then open the packaged preview with temporary content. No new Host route or provider setting.
