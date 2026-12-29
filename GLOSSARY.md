# VibeOne glossary

[简体中文](GLOSSARY.zh-CN.md) · [Personal workspace](docs/adr/0005-personal-first.md)

- A **Host** owns project access, history, the queue and command receipts. Rust with SQLite and Go with PostgreSQL implement the same [protocol](docs/design/chat/host-v1.md) over separate data stores.
- An **access point** displays Host state. Closing an independent client leaves the Host running. Quitting the self-contained personal Mac app also stops its Host and worker.
- A **project** groups agents and conversations. Its name is independent of any local directory. A **workspace** is a directory or set of directories chosen for a tool. An execution node has its own directory authorization.
- An **agent** is a project role with a fixed engine. The **steward** coordinates the project. A **conversation** addresses one to eight agents. Each **turn** addresses one agent. On a shared Host the project's authorized members can see a one-agent conversation.
- An **execution node** leases a turn and runs one official SDK. A **lease** grants temporary exclusive execution. A **receipt** identifies a committed command on retry. A personal **activation** binds new work to the selected project, engines and directory until stopped. [Write consent](docs/design/chat/personal-write.md) expires with that activation.
- A **chat App** is a reviewed extension with a declared permission and lifecycle. A **desktop tool** is a local extension with separate native permissions. Neither may supply a model transport or approve an agent action.
- The **requirements workspace** retains goals, designs, reviews and tasks for a project. A **handoff** exports reviewed text for explicit import into a separate inbox. See the [delivery glossary](delivery/GLOSSARY.md).
