# Create and inspect a chat App offline

[简体中文](portable-author.zh-CN.md) · [Chat Apps](apps.md) · [Signed publication](portable-apps.md) · [Old author workflow](https://github.com/qymlxin/VibeOne/blob/2820a8a/scripts/plugin.ts) · [Old validator](https://github.com/qymlxin/VibeOne/blob/2820a8a/scripts/validate-plugin.ts)

Restore local creation and preflight for the standalone browser App format. The old workflow built Node workers and TypeScript entry points. Keep generation in the optional Rust terminal client. Keep trusted bundling in [stage.mjs](../../../apps/web/chat/stage.mjs). Neither Host needs a parser, Node worker or package manager.

## Local workflow

```sh
vibeone-chat plugins create "$NEW_DIRECTORY" org.example.plan
vibeone-chat plugins check "$NEW_DIRECTORY"
```

Use an absolute destination under an existing trusted directory on Linux or macOS. The destination must be new. Choose a lowercase dotted identifier as specified by the [web manifest](../../../apps/web/chat/catalog.ts). A successful creation writes a private directory containing exactly three files.

- `plugin.json` declares one draft command, one guide panel and only `composer.write`. Review and replace the local placeholder metadata before release.
- `app.mjs` is standalone ES module source with an App 0.1 default export. The command inserts an editable planning template. It cannot submit through this grant.
- `app-types.d.ts` provides narrow editor hints via a [JSDoc import type](https://www.typescriptlang.org/docs/handbook/jsdoc-supported-types.html). It is local to the sample and has no runtime import. Update it alongside the source. The [SDK](../../../packages/plugin-sdk/src/app.ts) and active Host registration govern actual behavior.

Create all files with mode 0600 in a fresh sibling directory with mode 0700. Use the held parent directory and [no-replacement rename](https://docs.rs/rustix/latest/rustix/fs/fn.renameat_with.html) for publication. Refuse existing files, directories and links. Never remove a pre-existing destination. Do not interpret paths from a manifest.

## What a check establishes

Only read the fixed `plugin.json` and `app.mjs` files through the [same trusted directory and link checks](portable-apps.md) as offline verification. Reject shared writes, nonregular files, multiple links, invalid UTF-8, oversized inputs and empty sources. Limit the manifest to 16 KiB and the module to 256 KiB, matching staging. Validate the same metadata, ordered contribution IDs and single grant as the publisher. The default check looks for the conventional App 0.1 entry markers. It reports `syntaxChecked: false`, source byte length and separate file digests. Marker checks can match a comment or a string. They do not establish JavaScript syntax, behavior, safety or permission enforcement.

For source-level checking on an author workstation, explicitly compile the optional feature.

```sh
cargo build --locked --features app-syntax --manifest-path crates/chat-cli/Cargo.toml
crates/chat-cli/target/debug/vibeone-chat plugins check "$NEW_DIRECTORY" --syntax
```

The explicit switch must fail when the feature is absent. An enabled check uses the [Tree-sitter parser](https://docs.rs/tree-sitter/latest/tree_sitter/struct.Parser.html) and its [JavaScript grammar](https://docs.rs/tree-sitter-javascript/latest/tree_sitter_javascript/) with input, time and tree bounds. Reject parse errors, module imports, extra exports and nonstandard entry shapes. Require one default object containing a literal `apiVersion` of `0.1` and an `activate` method. Compare literal `commands.register` and `panels.register` IDs with the manifest. Use the direct style in the [examples](../../../examples/chat-plugins). Computed registrations and aliases can be rejected. This check does not evaluate code, resolve imports or prove control flow.

Neither command launches a process, opens credentials, contacts a Host, accesses a provider, executes JavaScript or publishes assets. Treat all source as untrusted. Inspect it manually, run the existing stage in a trusted builder only after review, inspect the built bytes and follow the [signature and client approval process](portable-apps.md). Never mistake a source fingerprint for a signed bundle digest.

## Prototype and verification

A synthetic draft template passed TypeScript strict JavaScript checking and staging into a disposable root. The parser accepted the four existing sample modules. A development macOS release binary increased from 5,405,328 to 5,935,488 bytes in a parser-only experiment. Keep those eight additional dependencies, including compilation of the C grammar, outside the default build. Check ordinary and feature builds, invalid manifests, malformed sources, links, failed publication, concurrent creation, control characters and code that would have effects if executed. Use only fresh test directories. No third-party script may be loaded to inspect it.

The optional checker caps traversal at depth 128 and 100,000 syntax nodes, with a two-second parsing and traversal budget. It accepted six repository Apps and the generated template in the integration check. Inputs with 100,000 nested parentheses, 200,000 unmatched braces, 120,000 statements or NUL bytes failed without producing a report. Recheck both builds with the following commands.

```sh
cargo test --locked --manifest-path crates/chat-cli/Cargo.toml
cargo test --locked --features app-syntax --manifest-path crates/chat-cli/Cargo.toml
```
