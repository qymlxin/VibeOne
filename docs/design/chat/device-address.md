# Open the sign-in page on my other device

[简体中文](device-address.zh-CN.md) · [Interactive study](device-address.html) · [Device access](devices.md)

The [previous desktop](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/remote-configuration.md) generated an address-only SVG whenever an HTTPS listener started. Keep the useful step of reaching a known sign-in page on one's own device. Leave listener configuration, certificates, firewall rules and reachability with the operator. The existing one-project, two-code, read-only enrollment process stays unchanged.

## Display rules

An authenticated browser may reveal the address after the current Host has successfully listed that user's devices. Require a top-level [secure context](https://w3c.github.io/webappsec-secure-contexts/), the exact canonical HTTPS origin and a non-loopback destination. Reject malformed origins, local host names, special-use loopback or unspecified addresses and their IPv4-mapped equivalents. Use only [location.origin](https://developer.mozilla.org/en-US/docs/Web/API/Location/origin) followed by a slash, including a nondefault port. The QR component accepts no project, user, pairing or credential data. Do not read the full URL, referrer or clipboard. The browser validates TLS. There is no DNS probe, third-party verification, certificate override, tunnel or attempt to connect a device. The owner must verify the site name and use a network accessible from both devices.

A phone cannot reach a personal Host on the computer's loopback interface. Explain this in the device sheet. Allow existing same-machine browser pairing without offering a phone address. Hide the disclosure during enrollment, when listing fails and when disconnected. A reconnect or a new sheet starts collapsed. Keep the login surface and paired read-only view free of this control.

## Interaction and delivery

1. From **我的设备**, explicitly choose **显示站点二维码**. Keep focus on the disclosure. Load the bundled [qrcode.react](https://github.com/zpao/qrcode.react/tree/v4.2.0) SVG encoder only then. Render locally, in black on white with a four-module quiet zone and medium error correction. Read the same plain address below the image. A failed chunk still leaves the address for manual entry. No remote image, auto-open, copy, download, invitation or share control.
2. Check that the displayed address is the expected HTTPS site. Scan to open its sign-in page. Choosing **添加设备** hides the QR before issuing a separate single-use pairing code. Use **使用配对码** on the other device and confirm the verification code on the original one. No authorization is encoded in the image.
3. Unmount the image on collapse or dismissal. Keep the URL fixed across polls. Preserve both the package's ISC notice and its [bundled encoder's MIT terms](https://github.com/zpao/qrcode.react/blob/v4.2.0/src/third-party/qrcodegen/LICENSE) in the offline browser notices.

## Verification

The study uses a reserved example domain and no network. Exercise light and dark screens at 320, 460, 720 and 1200 px, keyboard toggling, scan decoding, fallback, disconnection and loopback guidance. Test the origin guard separately and exercise the packaged app using a synthetic HTTPS fixture without overriding certificate checks. Verify the encoder is absent on initial login, the decoded URL has no additional fields, and the same-machine flow still enforces explicit confirmation and revocation.
