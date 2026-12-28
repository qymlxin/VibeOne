# Reviewing changes on the customer runner

A coding role leaves files in an isolated checkout. Operators need to know which state reviewers saw and how to move that work into their normal Git review. Treat the initial commit and the filtered Git tree as a pair. This describes cumulative changes for one requirement. It does not imply that the changes were committed, tested, pushed or merged.

## Review evidence

Create a temporary index with [git read-tree](https://git-scm.com/docs/git-read-tree), stage eligible files privately and compute [git write-tree](https://git-scm.com/docs/git-write-tree). Do not include credentials, the actual working directory, or remotes in the report. Return the base commit, tree, exact file count, up to 200 paths, and an optional bounded text preview. Restrict this to local Git plumbing. Model execution stays entirely inside the two official SDKs.

Each later role in a sequence checks the preceding checkpoint before opening the SDK. A read-only role must finish with the same filtered tree it started with. Drift stops the handoff, keeps checkout files and produces a visible failure. This detects mismatches and complements host isolation. It cannot police ignored files or replace a sandbox.

## Local export

On the runner, require the project, existing checkout, source, requirement, exact base and tree, and a new private destination. Export a [binary-capable Git patch](https://git-scm.com/docs/git-diff) and bounded manifest. Apply to a second disposable index with [git apply --cached](https://git-scm.com/docs/git-apply). Publish the bundle only if it reproduces the recorded tree. Refuse empty, mismatched, oversized or unsafe outputs. Never apply to the working tree, commit, contact a forge, publish a branch or call an SDK during export.

## Prototype gate

Place the checkpoint beside changed files inside the run result. Show the base and tree in selectable text, the number of paths listed and a disclosure for local export. Provide a copy action with a manual alternative, a clear review boundary and an empty state. Validate keyboard, both themes and long identifiers at 320px before integration.
