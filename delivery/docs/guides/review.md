# Send a reviewed change as a draft

Use the optional publisher on a dedicated operator account with Git and VibeOne installed. Enable the project [merge check](integration.md#require-a-reviewed-repository-merge). The web service only needs read access. Neither it nor the SDK worker should see the publishing token. Keep manual review and protected branch rules active. A draft can trigger notifications and CI.

## 1. Pin the project on a trusted review machine

Create a persistent owner-only directory such as `/srv/review/host` with mode `0700`, outside all repositories and exports. One team must use one directory with exclusive file creation and durable writes. Place `target.json` there using values obtained independently from the repository administrator. Match the case of names and URLs exactly. Do not derive this file from an incoming ticket.

```json
{
  "provider": "github",
  "projectId": 88,
  "projectUrl": "https://github.com/Example/orders",
  "branch": "main"
}
```

Use `gitlab` and a canonical HTTPS project URL on the GitLab API host for a GitLab installation at the domain root. Deliver `publisher.token` separately as a single-line, owner-only regular file, mode `0600`. Do not pass tokens on a command line. For GitHub limit a token to one repository with [Contents read](https://docs.github.com/en/rest/branches/branches#get-a-branch) and [Pull requests write](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request). Verify draft support for the selected plan. For GitLab use a dedicated, expiring [project token](https://docs.gitlab.com/user/project/settings/project_access_tokens/) allowed to read project and branches and create merge requests. Restrict outbound access to the required API host.

## 2. Review the patch and commit locally

In **AI 协作**, open a successful run with changes. Export the [verified patch](workflow.md) on the worker. Download the review ticket separately from the next disclosure. Compare the base, tree and file count with the workspace. Transfer them privately. Review the code and sensitive files, run tests in isolation and publish a dedicated same-repository branch through your team workflow. Use a single reviewed commit directly on the original base. The publisher cannot push.

Run from the delivery module root (`delivery/`) on the review host. Substitute the actual paths and branch. `check` runs offline in disposable Git storage. Use a trusted full local clone containing that branch. The command compares the branch commit, not unstaged edits.

```sh
HOST=/srv/review/host
SOURCE=review/SHOP-1
set -- --repo /srv/review/orders --source "$SOURCE" \
  --ticket /srv/review/tickets/SHOP-1.review.json --from /srv/review/exports/SHOP-1
npm run -s review -- check "$@"
npm run -s review -- plan "$@" --host "$HOST"
```

## 3. Confirm once and retain the receipt

`plan` reads the project, searches for existing requests and verifies both remote tips. Only a ready plan includes an approval digest. Inspect every field, including the exact outbound payload. Save the record. When authorized to publish, set `APPROVAL` to that digest in the same shell and run the following once. The digest binds inputs and does not identify the approver. Use your company change log to record identity and authorization.

```sh
npm run -s review -- open "$@" --host "$HOST" --confirm "$APPROVAL"
```

The host reserves each source branch before one POST. It checks the new draft and re-reads the remote branches. When a result is uncertain, preserve both `attempt-*.json` and `receipt-*.json` and reconcile without resending.

```sh
npm run -s review -- inspect --host "$HOST" --source "$SOURCE"
```

Exit 2 means no matching request was found. Exit 1 requires manual investigation. Check repository activity before deciding on any next action. A ready draft is not approval. Complete review on the forge, keep `[SHOP-1]` at the front of the final title, and have trusted CI report the actual merged commit, tree and request number. See [design and constraints](../design/delivery/review-drafts.md).
