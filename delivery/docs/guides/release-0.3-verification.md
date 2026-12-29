# VibeOne 0.3.1 · Private installation verification report

[简体中文](release-0.3-verification.zh-CN.md) · [Check the loaded image](image-verification.md)

**Decision on 20 December 2026 (UTC+8)** — use 0.3.1 for controlled private evaluation. Keep 0.3.0 images out of production distribution. The 0.3.1 packages are unsigned. These isolated checks use synthetic projects. The distributor and customer have not signed off on production use. Keep this report and supporting evidence outside the installation directory.

## Identify the packages

Both images use the same source archive and the same Git revision. The Git revision identifies the product source. Later changes to the independent verification tools and reports have their own revision. Verify the compressed download before opening it. The list digest is the SHA-256 of the exact `SHA256SUMS` file inside the kit. Obtain approval values independently. Entries below document the local build and cannot establish trust in the sender.

```text
source revision  9e6d190a280d79cc30179e3733d76f4d839d325b
source files     1273
VibeOne.tar.gz   2d43811eead2d13a22da4ba41d5256956eff7ded2ff7194bc30ba24233bfcbd6
```

```text
file             VibeOne-0.3.1-linux-amd64.tar.gz
bytes            88556978
download SHA-256 dab98db06e34c92d6fdd9ec7a507af3011f76aaa3de8a865f9c9cc20b3e0e281
list SHA-256     f6505ac4cc218c1150ed8d1cbcd3c8e26558eb078f594c48a917f32f379a0e6b
image            vibeone:0.3.1-9e6d190a280d-amd64
OCI manifest     sha256:0d305fd0a104692f84bdea4764805b331c3de32be6ac9c00f1f2463c5611baf0
OCI config       sha256:8e7b08bdc29f41f351c262ca3724b67cb09bf521d95e5643574bb18b2cb51568
```

```text
file             VibeOne-0.3.1-linux-arm64.tar.gz
bytes            88193439
download SHA-256 e9633f22e4cacdacf162c580f1fa02122ca16bd0a930d78ceb599e43debbdacf
list SHA-256     896af7230b719992074c1b541b2fc144c8bbd4a4f373db825a12bd3d9bb5590b
image            vibeone:0.3.1-9e6d190a280d-arm64
OCI manifest     sha256:d017cd6945c2df922d3b7a75cb70614f293a51506d61ef49b424a19dab93fa68
OCI config       sha256:63089f4bfe1db59d31f4d05051060dbed68b303f703d341f17bb31476abbaf06
```

Each package includes the offline installation wizard, an interactive study, application source, a service image, the Compose template, recovery and administration commands, English and Chinese handoff documents, four API and schema exports, six dependency inventories and a post-build image inventory. The service image excludes coding SDKs, the deployment receiver, company credentials and example databases. Prepare the worker and authorized release receiver separately.

## Verification performed on these bytes

| Check | Result and scope |
| --- | --- |
| Source and release | Built the two targets from one clean Git checkout. Compared the extracted files to the pre-compression copies. Checked 22 payload entries, Git archive identity and SHA-256 pins. The stand-alone Python receiver also restored both deliveries on disconnected Debian without Node. |
| Automated tests | 841 Node tests and 193 Chrome tests passed in the product checkout. Repeated all 841 and 193 from the extracted source with fresh dependencies. No skipped tests in these runs. |
| UI | Rebuilt the exact offline preview and compared it to both packages. The main study passed seven widths, both themes, keyboard, loading and recovery. All 13 focused studies passed. The original four-bar mark was retained. |
| API and inventories | Validated OpenAPI 3.1.1 with 47 operations, 45 paths and 56 component schemas, plus three Draft 2020-12 schemas. Validated all seven CycloneDX documents per architecture. Syft 1.58.0 reported 3,413 AMD64 and 3,412 ARM64 image components including file entries. |
| Image | Checked all 12 filesystem layers per architecture, exact image links, user 1000:1000, release labels, 201 application files against source and 102 browser notices. Verified the imported image on Docker 26 with the classic store and Docker 29.9.3 with containerd 2.4.3. The two stores returned the configuration and manifest digest respectively. |
| Installation | Both offline installers passed independent identity checks, IDNA handling, precise output bytes and downloads. Windows and macOS service hosting are outside this test. Docker 26 ran ARM64 natively and AMD64 under QEMU on Debian 13 ARM64. Both passed management, live backup, restore, credential isolation, private access and Compose recreation. |
| Workflow and coding | A sample delivery survived a database reopen with 11 signed subscription events and 47 audit rows. In an isolated Linux network namespace both official coding SDKs loaded. Queue, lease, cancellation and the untouched workspace passed with both providers uncontacted. Twenty focused SDK and worker checks passed using loopback only. |
| Upgrade and rollback | On ARM64, the archived 0.2.0 database moved from schema 4 to 6. A separate 0.3.0 copy stayed at schema 6. Each retained nine requirements, the first 117 audit rows and delivery evidence. Verified anonymous denial, owner reads and a new member after restart. Recovered each older database in a separate location and preserved the later writes. |
| Kubernetes | Helm 3.22.2 and 4.3.3 validated three routing modes and rejected 25 invalid service settings and 26 invalid recovery settings. The K3s lab upgraded an existing service over a loopback registry. The Pod changed, the original volume survived, the Traefik Gateway API route passed TLS and the authorized SHOP-1 response was unchanged. |
| Recovery | A stopped writer, signed backup, verification, drill and restore used three different persistent volumes. A wrong digest and repeat restore failed. Started the restored copy alone, verified one restore audit event and database integrity, stopped it, switched back and confirmed the original had zero restore events. Single-node local storage only. |
| Acceptance | For each architecture, filled all 16 checks using fictional QA entries and downloaded a full record offline. Tested a separate, temporary reviewer key for exact scope, including an agreed exclusion. Rejected changed digests, revoked identities, changed exclusions, wrong environment, opposite architecture, pending, blocked and abbreviated files. Deleted the simulated records and temporary signing keys. |

## Why 0.3.1 replaces 0.3.0

The application lockfile audit alone missed components shipped by the earlier base image. In the saved 0.3.0 service, 12 public package names matched advisory ranges. The matching paths were inside the base image’s global npm installation. This review made no finding about exploitation through the service. To exclude the entire toolchain from the shipped layers, 0.3.1 takes only the official Node 22.24.0 executable and entrypoint from the Node build stage and uses the matching Debian Bookworm slim base layer. Both architectures ran SQLite 3.54.1 without npm, npx, Yarn, pnpm or Corepack.

For 0.3.1, the root and prototype lockfile audits returned zero findings. Independently queried the [npm bulk advisory service](https://docs.npmjs.com/cli/v10/commands/npm-audit/#bulk-advisory-endpoint) with only public npm names and versions from the two post-build inventories. Excluded the two application identities. Both inventories had the same 159 public names and 160 distinct name/version pairs, with no advisory matches at the time of the check. Kept the coding SDKs outside the service image.

For each architecture compared all 88 Debian package entries to the [Debian security archive](https://www.debian.org/security/) for `bookworm-security/main`, using a signature-checked, unexpired [Release file](https://manpages.debian.org/bookworm/apt/apt-secure.8.en.html) dated 19 December 2026 17:52 UTC and verified index hashes. The security index included 29 matching names with no later version. This is a limited update comparison. Recheck all components on the target platform, including the runtime, optional worker, host and ingress. Refresh the review before distribution or changes in deployment scope.

## Capacity rehearsal

Node 22.22.0, SQLite 3.50.4, macOS on Apple M4 and a Debian 13 ARM64 guest on the same laptop. The guest had three virtual CPUs and 4 GiB of RAM. The load test uses the extracted source and a temporary SQLite database over loopback. Latencies are milliseconds. p95 is the value at or below which 95% of samples fall. The workspace column measures one API, not full page rendering. The comment and ticket totals count unique persisted writes including one warm-up pair.

| Host | Items | Clients | Requests | p95 | Workspace p95 | p99 | Tickets + comments |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS | 5000 | 16 | 768 | 35.57 | 149.75 | 73.60 | 65 + 65 |
| macOS | 20000 | 32 | 2304 | 247.05 | 972.97 | 361.04 | 193 + 193 |
| macOS | 25000 | 48 | 2880 | 411.29 | 2710.27 | 906.82 | 241 + 241 |
| Debian | 5000 | 16 | 768 | 31.36 | 120.69 | 64.63 | 65 + 65 |
| Debian | 20000 | 32 | 2304 | 126.33 | 982.32 | 238.18 | 193 + 193 |
| Debian | 25000 | 48 | 2880 | 392.79 | 1143.21 | 476.72 | 241 + 241 |

```sh
npm run verify:load -- --size 5000 --clients 16 --cycles 4
npm run verify:load -- --size 20000 --clients 32 --cycles 6
npm run verify:load -- --size 25000 --clients 48 --cycles 5
```

All six runs passed uniqueness and post-reopen database integrity. A separate timing run at 20,000 items on macOS showed a 1,692 ms first-cycle workspace p95 during simultaneous client entry. Later cycles were 126–142 ms. The application handler measured 6.68 ms p95 across the run. The delay outside the handler needs investigation on the intended network and hardware. Do not turn these short, closed-loop results into an SLA. Repeat cold and ongoing traffic separately with the customer’s TLS, ingress, persistence, data shape, monitoring and arrival rate.

## Open decisions and evidence

A company receives an independent instance and storage, a single SQLite writer, an isolated coding worker and separately authorized infrastructure. Current scope excludes shared multi-tenant SaaS, multiple simultaneous database writers, cross-region failover, license and subscription billing services, multilingual application UI and automatic migration of the historical desktop data. Keep the original installation and a tested backup until the cutover is approved.

| Owner | Required before | Evidence still needed |
| --- | --- | --- |
| Distributor and security | External distribution | Distribution rights for code and dependencies, current vulnerability and retention review, support terms, registered signer and approved release digests. |
| Customer integration and data owners | Real intake | Authorized DingTalk, Feishu, WeCom and issue tracker sandboxes as selected. Check visibility, test events, replies and de-duplication. Verify the chosen intake API’s redaction, billing and retention. |
| Customer engineering | Live coding | Dedicated API credentials, budget and consent for an actual call via each selected official SDK. Examine cancellation, diff, isolated Git checkout, review and cost records. |
| Operations and identity | Production traffic | Native target architecture, approved identity provider and access removal, DNS, TLS, monitoring, audit storage, real release targets, workload limits, backup and rollback, restore time and acceptable data loss. |
| Business owner and independent reviewers | Acceptance | Process an approved representative requirement from intake through release. Check each original evidence reference, approved exclusions, owners and deadlines for unresolved items. Obtain the required signatures and deployment permission. |

Use `VibeOne/docs/guides/release-0.3.md` and `VibeOne/docs/guides/offline-acceptance.md` inside the verified source archive for the scenario and the 16 checks. Keep real evidence, credentials, owner assignments and deadlines in the customer’s controlled system.
