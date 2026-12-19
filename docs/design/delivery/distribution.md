# Disclose third-party components in delivered builds

[English](distribution.md) · [简体中文](distribution.zh-CN.md) · [Company delivery](company.md)

## Questions for a reviewer

Keep six [npm lockfile inventories](https://docs.npmjs.com/cli/v10/commands/npm-sbom/) for the selected workspaces. They describe resolved dependencies and can include optional platforms. A reviewer also needs the notices for code actually sent to the browser and the software bill of materials (SBOM) of the saved service image. Review these separately.

## Browser artifacts

Use the [Vite license report](https://vite.dev/config/build-options.html#build-license) for rendered chunks and original asset paths for the two variable fonts omitted by this report. Emit `THIRD_PARTY_NOTICES.json` beside `index.html`. For each offline page take contributing inputs from the [esbuild metafile](https://esbuild.github.io/api/#metafile), retain local package notice texts and encode a non-executable JSON block inside the file. No dependency URLs, telemetry or new controls at runtime. Preserve content policy pins, brand and existing interactions.

Stop a build if a contributing package lacks readable notice text. Check the [font notices](https://openfontlicense.org/open-font-license-official-text/), React and icon attribution, deduplication, embedded markup escaping and isolation between bundles. Validate offline operation in Chromium and request the deployed JSON as a fresh visitor.

## Optional inventory of a saved image

For a distributor who chooses `--with-image --image-sbom`, [Syft](https://github.com/anchore/syft) reads only the [local Docker archive](https://oss.anchore.com/docs/guides/sbom/scan-targets/) after save. Turn off update checks and remote enrichment. Never pull or start the image for this check. Include the [CycloneDX JSON](https://oss.anchore.com/docs/guides/sbom/formats/) under `sbom/service.cdx.json` in `io.vibeone.release.v3`. Bind it to the archive SHA-256, expected image ID, architecture and source revision. Confirm both OS and application packages, exclude coding engines from the server and retain the scanner version.

Verification uses no scanner. Support `--image-sbom` as a buyer requirement, reject a missing or mismatched report, and use an independently supplied checksum pin. Preserve earlier strict file sets including releases without an image. Exercise a network-isolated scan, swapped reports and both Linux targets. A scanner inventory cannot establish completeness, vulnerability status or redistribution rights. Leave approval to the owner of each deployment and keep project licensing unchanged.
