# VibeOne 0.3.1 · Engineering handoff, 20 December 2026

[简体中文](handoff-0.3.1.zh-CN.md) · [Try the workflow](walkthrough.md) · [Release scope](release-0.3.md) · [Verification](release-0.3-verification.md) · [Project memory](https://github.com/qymlxin/VibeOne/blob/v0.4.0/MEMORY.md)

**Decision on 20 December 2026 (UTC+8)** — use 0.3.1 for a controlled, single-company private trial. Production distribution, paid model acceptance and customer sign-off remain open. Keep 0.3.0 images out of new production deliveries. The earlier base image shipped a global npm toolchain with dependencies that matched public advisory ranges. The 0.3.1 service image omits that toolchain.

## Which version to use

| Purpose | Version and evidence |
| --- | --- |
| Product | `9e6d190a280d79cc30179e3733d76f4d839d325b`. Choose exactly one `VibeOne-0.3.1-linux-{amd64,arm64}.tar.gz`. Compare [both digests and the product revision](release-0.3-verification.md) with independent approval. The local archives are unsigned. |
| Offline receiver | `VibeOne-0.3.1-verification.tar.gz` from tools revision `1787b39`. Check its own [digest](pilot.md) before running the [receiver](../../deploy/verification/README.md). Integrity, signatures and final acceptance are independent. |
| Demonstration | The 17-chapter recording uses a separate local sample database. The interactive prototype and installation assistant ship as `preview.html` and `install.html`. They use no client credentials. |
| Development | `feat/requirements-platform` is ahead of the fixed product revision. Later work covers offline verification, source packaging checks, [gateway measurements](capacity-0.3.md), [declaration review](distribution-review.md), tests and documentation. Keep the internal Git backup separate from customer files. |

## Outstanding work in order of use

The owner column identifies a role. Actual owners, site names, deadlines, commercial decisions and evidence references still need to be assigned in controlled customer and distributor systems. None of the synthetic tests approves a real site.

| When | Owner | Unfinished work and evidence to collect |
| --- | --- | --- |
| Before external distribution | Distributor and security reviewer | Check product and dependency rights, including six missing image declarations, the SDK files and 66 components with free-form names. Refresh vulnerability and notice checks for the exact target. Approve support, retention, signers and separate trust channels. See [review queue](distribution-review.md). |
| Before accepting business data | Integration owner and data owner | Configure only selected [chat and ticket channels](integration.md) in approved test tenants. Verify message visibility, signatures, duplicate delivery and any supported feedback. Validate redaction, retention and budget for the separate [intake service](intake-drafts.md). |
| Before paid coding | Engineering owner | Approve a dedicated account, isolated checkout, per-provider budget and a small trial. [Test the selected official SDKs](sdk-acceptance.md) for actual results, cancellation, patches, review and usage. No paid calls have been made. |
| Before production traffic | Platform, identity and operations owners | Test native hardware, enterprise login and revocation, DNS, TLS, audit retention, the chosen gateway, real deployment target and health signals. Rehearse failed deployments, rollback, [backup and recovery](operations.md) with measured recovery time and acceptable data loss. AMD64 laboratory image runs used emulation. |
| Before promising capacity | Performance and operations owners | Repeat cold bursts and sustained arrivals separately. At 25,000 requirements and 48 concurrent clients through Traefik, the first workspace p95 was 3.75–3.80 seconds on three repeats. Investigate connection handling and queueing on the target. Preserve integrity, isolation and the baseline in [all 27 runs](capacity-0.3.md). |
| Before acceptance | Business owner and independent reviewers | Complete one representative requirement under the agreed separation of duties. Reconcile all [16 acceptance checks](offline-acceptance.md), approved exclusions, owners and dates. Verify the evidence and any required signatures before authorizing cutover. |

## Product limits and next engineering work

One company uses one instance, one local SQLite writer and separate execution and operations identities. The UI is Simplified Chinese. Shared multi-tenant administration, multi-writer storage, automated regional failover, subscription billing, commercial license services, a multilingual runtime UI and automatic desktop data migration have not been built. Confirm customer demand before scoping these separately. Preserve backups and the old instance through cutover.

Start the next engineering cycle with the measured opening delay. Keep the original conditions, measure the gateway and application queues independently and compare the same acceptance checks after any change. Keep the [original logo](../../assets/brand/README.md) and [SDK boundary](../design/delivery/product.md). Research, design and validate the UI prototype before implementing visible changes. Update both project memories in each small commit.

## Final verification before handoff

The fixed 0.3.1 product passed 841 Node tests and 193 Chrome tests, repeated after extraction. The newer tooling revision `1f87578` passed 847 Node tests with no skips. Created and verified a new source-only trial from it, installed 390 packages from the offline cache in a clean extraction, rebuilt the web app and passed all 193 Chrome tests. Both installation archives stayed unchanged. The application, packages, brand assets, prototype, service image recipe and dependency locks match the product revision.

The offline installer and 16-check acceptance workflow, Kustomize, Helm 3.22.2 and Helm 4.3.3 passed local checks. The six-step integration exercise covered four sources, independent approvals, signed requests and receipts, linked follow-up, 11 subscription events, 47 audit entries and reopening the database. Both versions of the original logo were compared with the baseline. The local trial exposed 21 checked links, including the live version comparison.

## Internal Git backup

`VibeOne-development-0.3.1.bundle` contains only the changes on `feat/requirements-platform` after the shared history at `2820a8a`. It has no customer approval and cannot bootstrap an empty repository. It does not include working directories, installed dependencies, active databases or environment settings. Use a separate clone with the baseline already present. Compare the expected digest independently before running [Git bundle verification](https://git-scm.com/docs/git-bundle). The example imports a new local branch without switching branches or contacting GitHub.

```sh
(
  set -eu
  : "${BUNDLE:?absolute path to the verified developer bundle}"
  git cat-file -e '2820a8af9041eb3c6ddf2d3756acb4a428cb9085^{commit}'
  git bundle verify "$BUNDLE"
  git bundle list-heads "$BUNDLE"
  if git show-ref --verify --quiet refs/heads/review-vibeone-031
  then
    exit 1
  fi
  git fetch --no-tags "$BUNDLE" \
    refs/heads/feat/requirements-platform:refs/heads/review-vibeone-031
  git rev-parse refs/heads/review-vibeone-031
)
```
