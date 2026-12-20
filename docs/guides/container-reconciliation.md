# Reconcile an interrupted Docker or Podman deployment

[简体中文](container-reconciliation.zh-CN.md) · [Host setup](runtimes.md) · [Design and references](../design/delivery/container-reconciliation.md)

Use this procedure for a **single, stateless container** on a dedicated Linux receiver. It can return the previously healthy container to service only when a deployment stopped before the receiver issued a start request for its candidate. It never changes a release plan or creates a rollback approval. For Compose, Swarm, Kubernetes, process managers and gateways use their own runbooks.

## Identify the request

In the delivery timeline open **Docker 主机对账指引** or **Podman 主机对账指引** under the waiting or uncertain signed request. Tab selects either complete inspection command. The page makes no host calls. Sign in to the trusted host as the dedicated receiver administrator. Use the same local daemon, configuration, private files and unmodified journal. From the installed project directory set `R` to that receiver directory and `ATTEMPT` to the exact request UUID.

```sh
npm run -s runtime -- status "$R" "$ATTEMPT"
```

A 202 acknowledgement alone leaves the result open. Allow the normal rollout window. If the attempt still needs intervention, stop the receiver through its service manager, pause competing automation and check the daemon for in-flight operations. Keep a consistent protected backup of the SQLite journal including its WAL. The local commands acquire the receiver lease. They cannot block a separate human or another service writing directly to the same daemon.

- `settled` already has an acknowledged result. For `receipt`, only the persisted callback remains. For `accepted`, the journal proves no mutation was submitted. Use the existing `recover` command for the latter two cases.

- For `applying` or `uncertain`, inspect the exact bindings before deciding. A missing attempt or different target demands investigation. Never delete a journal, edit an attempt or send the job again to clear the lock.

```sh
npm run -s runtime -- reconcile "$R" "$ATTEMPT"
```

## Review three fixed names

Match project, environment, release, requirement, operation and runtime profile. `official` is the configured service name, `standby` adds `-vo-previous` and `stage` adds `-vo-next`. `null` means empty. `unverified` means an inspection, identity, label, mount or state check failed. Compare the original and candidate roles, hashes, version digests and start times with the change record. Keep the report private. It omits raw container IDs, credentials and daemon output.

| `decision.action` | Administrator action |
| --- | --- |
| `manual-review` | Stop here. The command exits with status 1. Preserve the evidence and investigate ownership, interrupted rollback, unknown activation or drift. |
| `observe` | Start was requested and the expected candidate actually started. Use `recover` to observe it and handle any failed readiness through the independently approved rollback workflow. |
| `check-original` | The original is running and the candidate is parked. Check readiness and confirm the failed deployment separately. |
| `restore` | Review each prescribed step and the exact approval digest before a local write. |

A failed engine start can still report `created` with a zero start time. A recorded `starting` checkpoint therefore excludes restoration even in that state. An untracked candidate, a third occupied slot, uncertain status, missing ownership or a rollback interruption also excludes it. Use the incident process and the daemon audit history. If activation is genuinely unknown, keep the attempt open. Resume ordinary recovery only after the observed state is independently established.

## Approve only a pre-start repair

`restore` requires the candidate's persisted identity, the `staged` checkpoint and an approved baseline. Depending on the interruption, the plan contains the applicable suffix of this ordered list.

1. `return-candidate-to-stage` frees the official name by returning the inactive candidate to `stage`.
2. `return-original-name` renames the stopped original from `standby` to `official`.
3. `start-original` starts only that stopped original by its exact ID.
4. `park-candidate` moves the never-started candidate from `stage` to the empty `standby` slot.

Obtain the required internal authorization and record the reviewed evidence in your incident ticket. Set `APPROVAL` manually to the full `approval` value including `sha256:`. This digest binds the reviewed plan to the current journal and inspection. Your local account authorizes the action. Do not pipe, automatically approve or retry the command.

```sh
npm run -s runtime -- restore "$R" "$ATTEMPT" --approve="$APPROVAL"
```

The journal records the approval, effective user ID and UTC time before any write. Each step verifies the expected remaining placement. Neither container is deleted, pulled, recreated or stopped. If anything changes or a reply is lost, stop. Inspect pending operations again and use a fresh `reconcile` report. A used digest is invalid even if the first operation failed. A successful command returns `check-original` and leaves the attempt open.

## Settle the correct result

For `check-original`, verify the original identity, artifact digest, exact loopback port, service readiness, business response, parked candidate and absence of pending work. Run `inspect` and compare the result with the approved baseline.

```sh
npm run -s runtime -- inspect "$R"
```

Only after human confirmation, record the deployment as **failed**. The receiver rechecks the original, local image and parked candidate identity. This confirmation preserves the distinction between a restored service and a successful deployment.

```sh
npm run -s runtime -- recover "$R" "$ATTEMPT" --verified-unchanged
```

For `observe`, `accepted` or a pending `receipt`, run the ordinary command below. It can observe activation, record a failure before mutation or resend a saved authenticated receipt. It issues no container writes. A lost callback may be resent with the same attempt. A nonzero exit or `uncertain` needs further review.

```sh
npm run -s runtime -- recover "$R" "$ATTEMPT"
npm run -s runtime -- status "$R" "$ATTEMPT"
```

After `settled`, confirm the exact receipt in the workspace. Resume the receiver through its usual supervisor and rerun the independent [business checks](business-checks.md). Plan a new reviewed release if the candidate never served. If an activated candidate failed, request rollback against the original binding.

## Upgrade and reproduce

Keep the existing profile and SQLite database. Prior journals load without synthesized identities. `reconcile` labels missing checkpoints as `legacy`, with no restore approval. Review daemon history and the exact identity before the existing `recover` route. Activated legacy attempts lack a pinned candidate ID. They rely on the original version check, changed identity, start evidence and readiness. If the original still serves and no staging or operation remains, use the established human confirmation procedure. Do not infer a safe repair from a name or digest alone.

On a disposable Linux host, follow [the loopback registry exercise](runtimes.md#repeat-the-linux-acceptance-exercise) to stage `old` and `new` BusyBox HTTP images in Docker and rootless Podman. Use local sockets and no remote daemon overrides. Set `OLD` and `NEW` to the pinned digests. The [isolated script](../../scripts/container-recovery-lab.ts) creates unique labelled containers and a local callback for each case, simulates the interruption, then cleans up those fixtures.

```sh
node --experimental-strip-types scripts/container-recovery-lab.ts --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW" docker podman
npm run verify:runtimes -- --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW" docker podman
```

Expect `missing-name`, `start-uncertain` and `activated` for both engines. They verify the actual old HTTP response after a reviewed restoration, zero receipts when activation is unknown and a single successful receipt after a lost activation response. The second command checks ordinary deployment and rollback.

Rechecked `f1d9d32` on an isolated Debian 13 ARM64 host with Docker 26.1.5 and rootless Podman 5.4.2. All six interruption cases and both standard release, duplicate suppression and rollback cases passed. The lab uses controlled local images and an injected lost response. It does not model a damaged disk, multi-host failover or the response of customer workloads.
