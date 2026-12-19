# Install a reviewed worker on an isolated Linux host

[Worker plan](worker-setup.md) · [Local rehearsal](worker-check.md) · [SDK acceptance](sdk-acceptance.md)

A company needs to keep a worker running outside a terminal without giving it the delivery service, deployment credentials or an operator's account. Use one dedicated host and one system account for one project. Keep the existing browser plan. A host command produces files in a new private directory. It never installs, enables, starts, stops or pays for a service.

## References and boundaries

Refer to [GitLab Runner service management](https://docs.gitlab.com/runner/configuration/init/) and [GitHub Actions runner service units](https://github.com/actions/runner/blob/main/src/Misc/layoutbin/actions.runner.service.template) for the service lifecycle. Use [systemd execution options and file credentials](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) and [service types](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) directly. Only the VibeOne worker runs. The [Codex SDK](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) and [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) remain the only coding interfaces. Each customer installs locked dependencies on its trusted machine. Do not ship a vendor executable, wrap an engine, spoof an environment, change vendor endpoints or add fallback transports.

## Local generation and review

The operator supplies the project, canonical HTTPS origin, exact engine selection and read-only or edit policy separately. Compare these values to the non-demo plan from the administrator. Reject malformed, duplicate or mismatched choices. Write a normalized plan and pin its exact SHA-256 in each unit. Read, verify and parse the same bytes. Any subsequent change, including an edit to the write policy, stops startup until the files are reviewed and generated together. These checks detect mismatches. Trust in the files still depends on independent review and host permissions.

Use fixed locations for code, credentials, trusted Git source and persistent checkouts. Accept only two fixed Node paths. The operator may opt into a private CA for the platform and a limited diff preview. Put only paths in the service environment. Load the runner token and exactly the selected API keys through the service manager. Keep the operating system and source read-only, the home directory inaccessible and temporary files private. This reduces exposure and cannot isolate hostile code from everything readable by its own service account. Keep source credentials out of Git and enforce network and host boundaries separately.

## Three separate actions

One job checks the repository with a private network namespace. A second job verifies platform policy with a read-only request. Only the third unit starts polling, can take leases and can incur vendor costs. It repeats local and platform checks at startup. No automatic restart. Explicit boot configuration is available only for the live worker. Exercise the units in a disposable Linux guest with synthetic credentials, an empty queue and a loopback platform. Verify a rejected plan change, missing secret, access mismatch, graceful shutdown, service constraints and unchanged source. Do not run paid SDK tasks in this test.
