# Import one reviewed chat excerpt

[简体中文](intake-bridge.zh-CN.md) · [Host boundary](../../adr/0004-chat-hosts.md) · [Delivery intake](../../../delivery/docs/design/delivery/cluster-integrations.md)

An optional App exports the text selected by a user. The user downloads one [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) JSON file. Review its contents and remove sensitive information before transfer. Files carry no signature or identity proof. Treat every excerpt as untrusted input. The browser and chat Hosts receive no delivery credentials. Removing the App or CLI leaves both systems independent.

The standalone `chat-intake` command accepts exactly one regular file. Require `specversion` of `1.0`, type `io.vibeone.chat.excerpt.v1`, UUID `id`, source `urn:vibeone:chat:<source project>`, `datacontenttype` of `application/json` and `data` containing only a nonblank `text`. Validate the source and destination independently. The destination uses the existing delivery project format `[A-Z][A-Z0-9_]{0,31}`. Keep the existing intake limit of 24,000 UTF-16 code units. Reject oversized files, additional fields, duplicate keys and invalid JSON.

Run from `tools/chat-intake` in a trusted environment. Configure `CHAT_INTAKE_ORIGIN` as the approved delivery origin over HTTPS. HTTP is reserved for local testing. Review the file and destination independently. The first invocation checks locally and prints metadata and a confirmation digest without the excerpt or credentials.

```sh
go run . -source Studio -target VO ./excerpt.json
```

Only after approval, supply the destination project's dedicated intake key as `CHAT_INTAKE_KEY` from a secret manager. Copy the preview's `confirmation` value into the following command. Confirmation binds file bytes, projects and origin. Changing any of them requires a new review.

```sh
go run . -source Studio -target VO -confirm '<confirmation>' ./excerpt.json
```

The command copies the event source and ID into a single `io.vibeone.intake.requested` event with a fixed source label as author. It posts once to `/api/hooks/VO/intake`, refuses redirects, validates the receipt and prints its ID and duplicate flag. A timeout can leave the outcome unknown. Retry the same reviewed file with the same destination to use server deduplication by destination, source and event ID. Editing an already submitted file while retaining its ID cannot replace a draft. A new export with a new ID is a separate event.

Build this optional connector separately with the Go standard library. The desktop, local Host and Go chat service work without it. Intake, deduplication and follow-up belong to the receiver. Tests use loopback fixtures for receipts, permissions, replay and invalid input. The [optional delivery service](../../../delivery/services/delivery/) contains the receiver and database integration tests. The [requirements workspace](../../guides/requirements.md) can export this format too. Repeated exports of an unedited revision retain its event ID.
