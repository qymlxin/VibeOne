# VibeOne 0.3.1 · Component declaration review

[简体中文](distribution-review.zh-CN.md) · [Release verification](release-0.3-verification.md) · [AMD64 report](../../deploy/verification/0.3.1-declarations-amd64.json) · [ARM64 report](../../deploy/verification/0.3.1-declarations-arm64.json)

**Distribution remains pending.** These reports map technical gaps in package metadata to exact component entries. The code, dependencies, runtime, notices, customer agreement and intended delivery method all need review by the distribution owner. A missing field does not establish that an accompanying file is absent. An identifier by itself does not establish permission. Keep the authorization decision in the distributor’s own records.

## Reproduce the report

Use the reviewed tools checkout at `7a8072c` or a separately approved successor, Node 22.18 or later and a verified read-only installation directory. Obtain the exact values independently as described in [the handoff guide](pilot.md). `INDEPENDENT_DIGEST` is the SHA-256 of `SHA256SUMS`. Verify signatures and publisher identity under the applicable policy separately. Choose a new output file outside the kit and the application checkout.

```sh
(
  set -euC
  umask 077
  node --experimental-strip-types scripts/review-declarations.ts \
    --dir "$KIT" --platform "$PLATFORM" --revision "$APPROVED_COMMIT" \
    --sha256 "$INDEPENDENT_DIGEST" > "$REVIEW_FILE"
)
```

Only use the output after a zero exit status. The command verifies the v3 package, checks all seven document digests and summarizes each top-level `components` array. Every review row has a zero-based index into the named inventory. Compare it with the original document and package files. No network services, external metadata resolution or interpretation of terms are used. Unsupported nesting or malformed declaration choices fail. `signature` remains `not-checked` and `rights` remains `not-assessed`.

## Observed fields for the two builds

The following counts match for AMD64 and ARM64. `service` is the installed image scan. Other scopes are dependency inventories and can include build tools and optional packages for different platforms. Count each row within its own scope. `named` includes entries with both an identifier and a separate free-form choice. There were no expression entries. The image also has 3,156 file records on AMD64 and 3,155 on ARM64. File records and the document metadata root are excluded from the table.

| Scope | Non-file entries | Missing | With free-form names | Identifiers only |
| --- | ---: | ---: | ---: | ---: |
| server | 147 | 1 | 0 | 146 |
| web | 134 | 1 | 0 | 133 |
| runner | 114 | 10 | 0 | 104 |
| deployer | 2 | 1 | 0 | 1 |
| plugin-sdk | 1 | 0 | 0 | 1 |
| prototype | 58 | 0 | 0 | 58 |
| service | 257 | 6 | 66 | 185 |

## Review queue

1. The root of the product revision `9e6d190` has no `LICENSE`, `NOTICE` or `COPYING` file. The private plugin SDK package declares MIT in its own `package.json`. Confirm the intended rights for the full product, legacy code, brand and extension SDK separately. Keep the decision and approved distribution documents with the exact revision.

2. Six service entries lack a declaration. Locate `@vibeone/server`, `benchmarks`, `node`, `transport`, `vibeone` and `debian` by index. Inspect the parent package and actual image files, including the [Node 22.24.0 distribution](https://github.com/nodejs/node/blob/v22.24.0/LICENSE), Debian packages, and all 66 entries with free-form names. The browser build separately includes `THIRD_PARTY_NOTICES.json` for 102 contributors to its assets. Do not extrapolate browser coverage to the rest of the installation.

3. The runner inventory includes its workspace package, Claude Agent SDK 0.3.353 and eight platform variants without declaration fields. The installed SDK’s `package.json` directs readers to its README and the package includes `LICENSE.md`. Check the [provider’s documentation](https://code.claude.com/docs/en/legal-and-compliance) against the files for the selected platform. Check the [Codex SDK](https://developers.openai.com/codex/sdk/) and its accompanying files independently. These coding tools are separate from the service image. Account authorization, fees and [real SDK acceptance](sdk-acceptance.md) remain separate checks.

4. Keep the approved notice set, source or supplier records, review owner, date and any exceptions outside the installation directory. Recheck changed images, platforms, SDKs and delivery methods. This report does not cover every file in source history or replace security review.
