# Reconcile interrupted single-container deployments

## Failure and references

A single Docker or Podman deployment creates the next container, stops the original, renames both, then starts the candidate. An interruption between renames can leave the service name empty. The ordinary reader then has no container to check. The [existing recovery procedure](runtimes.md) correctly avoids retries, but leaves the administrator to reconstruct which identity belongs in each slot.

Use only [Docker container inspect](https://docs.docker.com/reference/cli/docker/container/inspect/), [rename](https://docs.docker.com/reference/cli/docker/container/rename/) and [start](https://docs.docker.com/reference/cli/docker/container/start/), and the corresponding Podman [inspect](https://docs.podman.io/en/latest/markdown/podman-container-inspect.1.html), [rename](https://docs.podman.io/en/latest/markdown/podman-rename.1.html) and [start](https://docs.podman.io/en/latest/markdown/podman-start.1.html) after exact-name lookups. [Kamal](https://github.com/basecamp/kamal-site/blob/main/docs/commands/rollback.md) also retains previous containers for recovery. Preserve both identities. A `created` state alone can follow a failed activation, so also require a durable pre-start checkpoint and a zero start timestamp.

## Boundaries and operator review

Bind the original identity, pinned digests and runtime profile to the signed deployment before creation. Record the staged container identity before changing any existing slot, then commit the start intent before issuing `start`. Store only identity hashes. For an activated deployment require the exact candidate identity, proof of start and the existing readiness checks. A previous journal without checkpoints stays readable. It cannot authorize restoration.

Stop the receiver, suspend competing writers and confirm no engine operation remains pending. Acquire its exclusive lease for both local commands. `reconcile` reads only this destination and its one unfinished attempt. Check the official name, `-vo-previous` and `-vo-next` against exact IDs, zero mounts, profile labels, pinned repository and state. Report hashes, roles, status, fixed steps and next action. Exclude secrets, raw IDs, engine output and arbitrary commands. Never run these steps via a web request, an agent, a plugin or the normal recovery path.

`restore` requires a human to approve the digest of the exact plan on the host. Recompute the snapshot, compare the journal by value and record the local UID, digest and review time before writes. Include the review sequence in the next plan. Any changed evidence or previous use invalidates the approval. Recheck each expected state before the next step. Stop immediately on any mismatch or lost operation result. A second interruption requires fresh inspection and approval.

## Allowed changes

Limit writes to interrupted deployments of a previously healthy original with a known, never-started candidate. If the candidate already has the official name, move it back to `-vo-next`. If the original is under `-vo-previous`, return it to its official name. Start that original by full ID only when stopped. Finally park the inactive candidate at `-vo-previous`. No deletion, creation, pull, stop, arbitrary target, switching to a different version or replay.

Refuse automatic repair for rollbacks, a recorded start intent, an unknown third container, invalid slot ownership, uncertain status, missing identity or any occupied destination. A local plan does not grant release approval. Check the original port, identity, readiness and staged version independently. A human can then use `recover --verified-unchanged` to record a failed deployment with a receiver-authenticated callback. `recover` can also observe a verified activated identity or resend a persisted receipt. It never writes the managed service. Escalate all remaining ambiguity.

## Delivery view and verification

Under a waiting or uncertain Docker or Podman attempt, keep the existing timeline and add a collapsed troubleshooting disclosure. Show two selectable read-only commands, the validated request UUID, the host role and the manual review warning. Use the current note, typography, theme and visible keyboard focus. Hide guidance on unsupported, completed or malformed attempts. Static instructions have no remote loading state. Rehearse retry after service interruption and the blocked case in an independent prototype. Check desktop and 320 px with both themes, keyboard and visual inspection before application edits.

Test all four rename/stop boundaries, restart from SQLite, stale or repeated approvals, foreign containers, ambiguous activation, lease conflicts and authenticated receipt recovery. Use disposable local Linux Docker and Podman resources to reproduce an interrupted switch and lost activation response without contacting customer systems.

## Compose interruption before submission

[Compose up](https://docs.docker.com/reference/cli/docker/compose/up/) can recreate a service after a version change. Its [convergence implementation](https://github.com/docker/compose/blob/v2.26.1/pkg/compose/convergence.go) runs separately from the receiver’s atomic override replacement. Restoring previous bytes changes the inode or change time, so a combined container and override identity cannot by itself tell whether the service changed. Use the [Compose service listing](https://docs.docker.com/reference/cli/docker/compose/ps/) and [Docker inspect](https://docs.docker.com/reference/cli/docker/inspect/) across the same pinned project, service and files.

For new attempts, journal a preparing stage, then persist a fingerprint over original ID, name, exact start, project and service, digest and base file identity before replacing the override. Persist a submitting stage bound to the new override identity before invoking `up`. Use full-row compare-and-swap. Do not invoke the manager after a failed journal write. The private local status includes the stage and previous digest. Keep raw inspection, paths and identifiers out of receipts.

The local operator must stop the receiver, independently confirm that no operation is pending and restore the exact previous override. Only an explicitly verified, pre-submission attempt with a matching live fingerprint, original digest, valid image, exact configuration and passing readiness may settle despite an override inode change. Record failure, never success. A candidate cannot be credited without submission and the pinned override. Recovery performs no writes to Docker or configuration. Missing checkpoints on historical attempts retain the original strict rule. Test journal restart, wrong image or identity, changed start, file drift, unhealthy service, post-submission ambiguity and receipt retry, including a real isolated Compose target.
