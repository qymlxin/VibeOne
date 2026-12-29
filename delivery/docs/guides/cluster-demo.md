# Try the delivery workspace locally

[简体中文](cluster-demo.zh-CN.md) · [Two-replica deployment](cluster-deploy.md)

## Start an isolated session

Use a non-root account on macOS or Linux with Node.js 22.18+, npm, Go with toolchain 1.26.12, Rust and Cargo, and local PostgreSQL tools. The demo uses PostgreSQL 16 in verification. The launcher searches `PATH` and the usual Homebrew and Debian PostgreSQL 16 directories for `initdb` and `pg_ctl`. Set `PG_BIN` to an absolute directory to select another installation. Run from the delivery module root (`delivery/`).

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run demo:cluster
```

The command builds the React client and Rust WebAssembly module. The local launcher starts one Go API on a random loopback port and a disposable PostgreSQL server on a private Unix socket. It stages two sample Apps and creates synthetic records through the same authenticated commands as the browser. The experience uses the existing interface. It starts no SDK worker, sends no notifications and performs no deployments.

Open the displayed local URL yourself. Open the indicated `access-keys.txt` in a local editor. Copy just the key from one row into the login field. The launcher writes fresh keys to this private file with mode `0600`. Keep the file and keys private. The launch command does not print keys or open a browser.

## Explore roles

| Key label         | Role          | Try this                                                                                                          |
| ----------------- | ------------- | ----------------------------------------------------------------------------------------------------------------- |
| VO_PM             | Product       | Triage the inbox item and inspect the source message linked to VO-1.                                              |
| VO_DEV            | Developer     | Continue the export design in VO-1 or the in-progress task in VO-3.                                               |
| VO_QA             | Reviewer      | Inspect the proposed scope and tasks for VO-2, then approve or return the design.                                 |
| VO_OPS            | Operator      | Inspect the prerequisite for the operations task in VO-3.                                                         |
| VO_READ           | Viewer        | Browse the same records without write access.                                                                     |
| VO_ADM / VO_ADMIN | Administrator | Open the plugin center and install the optional dependency inspector. VO_ADM can also switch to a second project. |

The delivery checklist App is already enabled for project VO. Its read-only panel appears on the requirement overview. Both sample Apps request only `workspace.read`. The dependency inspector remains optional. Sign out before changing roles in the same browser profile, or use separate browser profiles to compare roles.

## Stop and reset

Press Ctrl+C in the launch terminal or send SIGTERM to the Node launcher. Normal shutdown stops the Go API and PostgreSQL, and removes the temporary directory, keys and all demo edits. Restarting creates fresh data and credentials. Force-killing the launcher can leave temporary files and processes. Use only synthetic data. For a persistent multi-replica evaluation, see the [deployment guide](cluster-deploy.md).
