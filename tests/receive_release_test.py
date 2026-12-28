"""Run with python3 -I tests/receive_release_test.py in a checkout."""

import gzip
import io
import json
import os
import runpy
import subprocess
import sys
import tarfile
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / "scripts" / "receive_release.py"
SAMPLE = runpy.run_path(str(HERE / "release_image_test.py"))
TOP = "VibeOne-0.3.0-linux-arm64"
REV = SAMPLE["REV"]
FILES = [
    "ACCEPTANCE.md",
    "ACCEPTANCE.zh-CN.md",
    "README.md",
    "README.zh-CN.md",
    "VibeOne.tar.gz",
    "compose.yaml",
    "contracts/command.schema.json",
    "contracts/openapi.json",
    "contracts/project.schema.json",
    "contracts/setup.schema.json",
    "install.html",
    "manage.sh",
    "manifest.json",
    "preview.html",
    "sbom/deployer.cdx.json",
    "sbom/plugin-sdk.cdx.json",
    "sbom/prototype.cdx.json",
    "sbom/runner.cdx.json",
    "sbom/server.cdx.json",
    "sbom/service.cdx.json",
    "sbom/web.cdx.json",
    "service.tar",
]


def fingerprint(data):
    return sha256(data).hexdigest()


def folder(path):
    info = tarfile.TarInfo(path)
    info.type = tarfile.DIRTYPE
    return info


def fixture(destination, payloads, damage=None):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w", format=tarfile.USTAR_FORMAT) as writer:
        writer.addfile(folder(TOP))
        for part in ("contracts", "sbom"):
            writer.addfile(folder(TOP + "/" + part))
        for key, data in sorted(payloads.items()):
            info = tarfile.TarInfo(TOP + "/" + key)
            info.mode = 0o7777
            info.size = len(data)
            if key == "install.html":
                if damage == "missing":
                    continue
                if damage == "duplicate":
                    writer.addfile(info, io.BytesIO(data))
                if damage == "path":
                    info.name = TOP + "/../private-marker"
                if damage == "absolute":
                    info.name = "/private-marker"
                if damage in ("symlink", "hardlink"):
                    info.type = (
                        tarfile.SYMTYPE if damage == "symlink" else tarfile.LNKTYPE
                    )
                    info.linkname = "../private-marker"
                    info.size = 0
                if damage == "payload":
                    data = b"Z" * len(data)
                if damage == "unknown":
                    info.name = TOP + "/extra.txt"
            writer.addfile(info, io.BytesIO(data))
    data = output.getvalue()
    if damage == "trailing":
        data += b"private-marker"
    if damage == "header":
        data = b"?" + data[1:]
    if damage == "cut":
        data = data[:768]
    if damage == "oversize":
        info = tarfile.TarInfo(TOP + "/ACCEPTANCE.md")
        info.size = 1024 * 1024 + 1
        data = data[:1536] + info.tobuf(format=tarfile.USTAR_FORMAT) + data[2048:]
    if damage == "padding":
        data = data[:2559] + b"!" + data[2560:]
    encoded = gzip.compress(data)
    if damage == "crc":
        encoded = encoded[:-7]
    destination.write_bytes(encoded)
    return fingerprint(encoded)


class TestReceipt(unittest.TestCase):
    def setUp(self):
        self.space = TemporaryDirectory()
        self.addCleanup(self.space.cleanup)
        root = Path(self.space.name)
        SAMPLE["generate"](root)
        self.archive = root / "test.tgz"
        self.parent = root / "inbox"
        self.parent.mkdir()
        (self.parent / "private-marker").write_text("intact")
        self.contents = {name: b"test" for name in FILES}
        self.contents["service.tar"] = (root / "service.tar").read_bytes()
        manifest = json.loads((root / "manifest.json").read_bytes())
        self.contents["manifest.json"] = json.dumps(
            {**manifest, "sourceFiles": 5}
        ).encode()
        self.contents["manage.sh"] = b"#!/bin/sh\nexit 9\n"
        self.pin = self.repin()
        self.digest = fixture(self.archive, self.contents)

    def repin(self):
        value = "".join(
            fingerprint(self.contents[name]) + "  " + name + "\n"
            for name in sorted(FILES)
        )
        self.contents["SHA256SUMS"] = value.encode()
        return fingerprint(value.encode())

    def invoke(self, success=False, replacement=None, more=()):
        before = set(self.parent.iterdir())
        args = {
            "--archive": self.archive,
            "--platform": "linux/arm64",
            "--revision": REV,
            "--parent": self.parent,
            "--sha256": self.pin,
            "--download-sha256": self.digest,
        }
        args.update(replacement or {})
        cmd = [sys.executable, "-I", str(SCRIPT)]
        for flag, value in args.items():
            cmd.extend([flag, str(value)])
        result = subprocess.run(
            [*cmd, *more], check=False, capture_output=True, text=True, timeout=15
        )
        self.assertNotIn("private-marker", result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertEqual((self.parent / "private-marker").read_text(), "intact")
        if not success:
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual("", result.stdout)
            self.assertEqual(before, set(self.parent.iterdir()))
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        record = json.loads(result.stdout)
        self.assertEqual(record["checkedFiles"], 22)
        self.assertEqual(record["image"]["scope"], "archive")
        self.assertEqual(record["signature"], "not-checked")
        root = self.parent / record["directory"]
        self.assertEqual({root}, set(self.parent.iterdir()) - before)
        self.assertEqual(root.stat().st_mode & 0o7777, 0o700)
        for name, value in self.contents.items():
            self.assertEqual((root / name).read_bytes(), value)
            self.assertEqual(
                (root / name).stat().st_mode & 0o7777,
                0o700 if name == "manage.sh" else 0o600,
            )
        return root

    def test_each_receipt_has_a_new_private_directory_and_known_modes(self):
        first = self.invoke(True)
        second = self.invoke(True)
        self.assertNotEqual(first, second)
        self.assertTrue((first / "manage.sh").is_file())

    def test_malformed_entries_and_truncation_even_with_matching_transport_hash(self):
        for damage in (
            "missing",
            "duplicate",
            "path",
            "absolute",
            "symlink",
            "hardlink",
            "unknown",
            "header",
            "payload",
            "oversize",
            "cut",
            "crc",
            "padding",
            "trailing",
        ):
            with self.subTest(damage=damage):
                self.digest = fixture(self.archive, self.contents, damage)
                self.invoke()

    def test_partial_writes_clean_only_the_fresh_directory(self):
        receive = runpy.run_path(str(SCRIPT))["receive"]
        before = set(self.parent.iterdir())
        original = receive.__globals__["write_payload"]
        for error in (OSError(28, "simulated disk full"), KeyboardInterrupt()):

            def stop_after_write(stream, path, length, cause=error):
                original(stream, path, length)
                self.assertTrue(path.exists())
                raise cause

            replace = patch.dict(receive.__globals__, write_payload=stop_after_write)
            with replace, self.assertRaises(type(error)):
                receive(
                    self.archive, self.parent, REV, "linux/arm64", self.digest, self.pin
                )
            self.assertEqual(before, set(self.parent.iterdir()))
            self.assertEqual((self.parent / "private-marker").read_text(), "intact")

    def test_pins_platform_links_and_existing_files(self):
        for flag, value in [
            ("--revision", "1" * 40),
            ("--sha256", "f" * 64),
            ("--platform", "linux/amd64"),
            ("--download-sha256", "0" * 64),
            ("--sha256", "private-marker"),
            ("--parent", self.parent / "private-marker"),
        ]:
            self.invoke(replacement={flag: value})
        self.invoke(more=("--sha256", self.pin))
        self.invoke(more=("--unknown", "private-marker"))
        link = self.parent / "alias"
        link.symlink_to(self.archive)
        self.invoke(replacement={"--archive": link})
        link.unlink()
        os.link(self.archive, link)
        self.invoke()
        link.unlink()
        link.symlink_to(self.parent, target_is_directory=True)
        self.invoke(replacement={"--parent": link})

    def test_inner_evidence_checked_even_when_both_outer_pins_change(self):
        original = self.contents["manifest.json"]
        for factor in (
            {"format": "io.vibeone.release.v2"},
            {"version": "0.3.1"},
            {"sourceFiles": True},
        ):
            self.contents["manifest.json"] = json.dumps(
                {**json.loads(original), **factor}
            ).encode()
            self.pin = self.repin()
            self.digest = fixture(self.archive, self.contents)
            self.invoke()
        self.contents["manifest.json"] = original
        self.contents["service.tar"] = b"unreadable service"
        self.pin = self.repin()
        self.digest = fixture(self.archive, self.contents)
        self.invoke()


if __name__ == "__main__":
    unittest.main()
