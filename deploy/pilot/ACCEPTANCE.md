# VibeOne private deployment acceptance record

[简体中文](ACCEPTANCE.zh-CN.md) · [Installation](README.md)

Copy this file outside the verified directory before filling it out. Record references only. Keep credentials, personal data and raw logs out of the copy. No test has been signed off in this template.

Customer ___ · Environment ___ · Scope and exclusions ___ · Test window (UTC) ___

Version ___ · Git revision ___ · Platform ___ · Image ID ___ · Independent SHA256SUMS digest ___

Mark each row passed, blocked or excluded with a reason. Record the reviewer, time and evidence reference. Use one copy per environment. Keep the decision pending while an agreed check remains open.

| Area | Check and evidence | Result | Reviewer, UTC, reference |
| --- | --- | --- | --- |
| Origin | Verify the sender, independent digest, revision, architecture, loaded image ID and third-party review record. | Pending | ___ |
| Signature | Where agreed, check the expected signer against the independent trust and revocation policy. Record the result and approved revision. | Pending | ___ |
| Components | Check browser notices and six workspace inventories. If required, verify `sbom/service.cdx.json` against the delivered archive with `--image-sbom`. Record separate vulnerability and licensing reviews. | Pending | ___ |
| Instance | Confirm readiness over the approved TLS route, persistent volume, single writer and separate customer instance. Restart and read a new record. | Pending | ___ |
| Identity | Exercise the chosen sign-in method, invitation, permission change, revocation and emergency access. Check cross-project reads fail. | Pending | ___ |
| Intake | Deliver a signed test message and ticket twice from each enabled channel. Confirm deduplication, conversation limits, reviewed fields and origin links. | Pending | ___ |
| Drafts | Verify consent, approved provider endpoint, service retention, draft recovery, human changes and adoption without unattended creation. | Pending | ___ |
| Delivery | Clarify a requirement, schedule it, verify the prototype, reject and resubmit, assign dependent tasks, require independent review, record test evidence and close the iteration. | Pending | ___ |
| Offline SDK rehearsal | Follow `docs/guides/sdk-acceptance.md` in the source tree for each selected engine. Keep the cancelled rehearsal and any explicitly approved paid run separate. | Pending | ___ |
| AI | Use an approved isolated test repository with each purchased official SDK. Check consent, provider access, project limits, cancellation and usage reports. Confirm no alternate transport. | Pending | ___ |
| Engineering | Review a patch, reconcile the merged commit with builds, reject an old receipt, then confirm the selected artifact digest. | Pending | ___ |
| Operations | Rehearse each selected target and gateway in staging. Reject wrong host or path, suppress a duplicate request, reconcile uncertainty, independently check live traffic and approve rollback separately. Check prefix forwarding, redirects and cookies. Restore routing policy separately from weights. | Pending | ___ |
| Incidents | Prove a failed business check blocks closure, alerts reach the assigned responder, recovery is verified and evidence is preserved. Verify optional return messages only against test channels. | Pending | ___ |
| Continuity | Back up, independently verify and restore into isolation. Confirm old sessions are revoked and external dispatch stays paused until reviewed. Record actual recovery time, data loss window and fallback decision. | Pending | ___ |
| Upgrade and reversal | Rehearse the approved upgrade on a disposable copy. Compare archived evidence, read historical records, create new ones, and use a pre-upgrade backup to test reversal in isolation. | Pending | ___ |
| Accountability | Collect and verify audit continuity. Record retention, key rotation, support contacts, expected peak volume and local load results against agreed limits. | Pending | ___ |

Open risks, actions, owner and date ___

Deployment decision **pending** · Rollback owner ___ · Business representative ___ · Operations representative ___ · Security representative ___ · Date ___
