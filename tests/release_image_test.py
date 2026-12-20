"""Run with python3 -I tests/release_image_test.py. No Docker daemon needed."""

import gzip
import io
import json
import subprocess
import sys
import tarfile
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "verify_release_image.py"
REV = "9" * 40
TAG = "vibeone:0.3.0-" + REV[:12] + "-arm64"
INDEX = "application/vnd.oci.image.index.v1+json"
MANIFEST = "application/vnd.oci.image.manifest.v1+json"
CONFIG = "application/vnd.oci.image.config.v1+json"
LAYER = "application/vnd.oci.image.layer.v1.tar"
PLATFORM = {"os": "linux", "architecture": "arm64"}


def compact(obj):
    return json.dumps(obj, separators=(",", ":")).encode()


def digest(blob):
    return "sha256:" + sha256(blob).hexdigest()


def generate(directory, nested=True, damage=None):
    files = {"oci-layout": compact({"imageLayoutVersion": "1.0.0"})}

    def blob(kind, data):
        key = digest(data)
        files["blobs/sha256/" + key[7:]] = data
        return {"size": len(data), "mediaType": kind, "digest": key}

    raw = [b"a" * 1000, b"b" * 512]
    diff = [digest(part) for part in raw]
    layers = [blob(LAYER, raw[0]), blob(LAYER + "+gzip", gzip.compress(raw[1]))]
    if damage == "content":
        files["blobs/sha256/" + layers[0]["digest"][7:]] = b"z" * 1000
    if damage == "decompression":
        diff[1] = layers[1]["digest"]
    if damage == "size":
        layers[0]["size"] += 1
    labels = {
        "org.opencontainers.image.revision": REV,
        "org.opencontainers.image.version": "0.3.0",
    }
    runtime = {"Labels": labels, "User": "1000:1000"}
    config = blob(
        CONFIG,
        compact(
            {
                **PLATFORM,
                "config": runtime,
                "rootfs": {"type": "layers", "diff_ids": diff},
            }
        ),
    )
    manifest = blob(
        MANIFEST,
        compact(
            {
                "mediaType": MANIFEST,
                "schemaVersion": 2,
                "config": config,
                "layers": layers,
            }
        ),
    )
    if nested:
        manifest["platform"] = PLATFORM
        extra = blob(MANIFEST, compact({"schemaVersion": 2}))
        extra["platform"] = {"os": "unknown", "architecture": "unknown"}
        extra["annotations"] = {
            "vnd.docker.reference.digest": manifest["digest"],
            "vnd.docker.reference.type": "attestation-manifest",
        }
        if damage == "ambiguous":
            extra = manifest
        if damage == "unrelated":
            extra["annotations"]["vnd.docker.reference.digest"] = digest(b"other")
        target = blob(
            INDEX,
            compact(
                {
                    "mediaType": INDEX,
                    "schemaVersion": 2,
                    "manifests": [manifest, extra],
                }
            ),
        )
    else:
        target = manifest
    target["annotations"] = {"io.containerd.image.name": "docker.io/library/" + TAG}
    files["index.json"] = compact({"schemaVersion": 2, "manifests": [target]})
    order = list(reversed(layers)) if damage == "order" else layers
    files["manifest.json"] = compact(
        [
            {
                "Config": "blobs/sha256/" + config["digest"][7:],
                "RepoTags": [TAG],
                "Layers": ["blobs/sha256/" + row["digest"][7:] for row in order],
            }
        ]
    )
    if damage == "duplicate-key":
        files["index.json"] = b'{"schemaVersion":2,' + files["index.json"][1:]
    with tarfile.open(directory / "service.tar", "w") as tar:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            tar.addfile(member, io.BytesIO(data))
        if damage == "duplicate":
            tar.addfile(member, io.BytesIO(data))
        if damage == "link":
            member = tarfile.TarInfo("repositories")
            member.type = tarfile.SYMTYPE
            member.linkname = "../../sensitive-marker"
            tar.addfile(member)
    selected = target["digest"] if nested else config["digest"]
    release = {
        "format": "io.vibeone.release.v3",
        "version": "0.3.0",
        "revision": REV,
        "image": {
            **PLATFORM,
            "tag": TAG,
            "id": selected if damage != "unbound" else digest(b"other"),
        },
    }
    (directory / "manifest.json").write_bytes(compact(release))
    text = "".join(
        sha256((directory / file).read_bytes()).hexdigest() + "  " + file + "\n"
        for file in ("manifest.json", "service.tar")
    )
    (directory / "SHA256SUMS").write_bytes(text.encode())
    local = {
        "RepoTags": [TAG],
        "Id": config["digest"],
        "Os": "linux",
        "Architecture": "arm64",
        "Config": {**runtime, "Env": ["PRIVATE=sensitive-marker"]},
        "RootFS": {"Type": "layers", "Layers": diff},
    }
    return sha256(text.encode()).hexdigest(), local, target["digest"]


class ImageCheck(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def run_check(self, pin, inspection=None, extra=(), success=False):
        command = [
            sys.executable,
            "-I",
            str(SCRIPT),
            "--dir",
            str(self.root),
            "--revision",
            REV,
            "--platform",
            "linux/arm64",
            "--sha256",
            pin,
            *extra,
        ]
        if inspection is not None:
            command.append("--inspect-stdin")
        run = subprocess.run(
            command, input=inspection or b"", capture_output=True, timeout=8, check=False
        )
        self.assertNotIn(b"sensitive-marker", run.stdout + run.stderr)
        self.assertNotIn(b"Traceback", run.stderr)
        if success:
            self.assertEqual(run.returncode, 0, run.stderr)
            return json.loads(run.stdout)
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(run.stdout, b"")

    def test_classic_and_containerd_image_ids(self):
        for nested in (True, False):
            pin, local, target = generate(self.root, nested=nested)
            summary = self.run_check(pin, success=True)
            self.assertEqual(summary["scope"], "archive")
            self.assertNotIn("loadedId", summary)
            for selected in {target, summary["chain"]["manifest"], local["Id"]}:
                local["Id"] = selected
                local["Descriptor"] = {"digest": selected}
                result = self.run_check(pin, compact([local]), success=True)
                self.assertEqual(result["loadedId"], selected)
                self.assertEqual(result["scope"], "archive-and-inspection")
                self.assertEqual(result["layers"], 2)

    def test_wrong_archive_evidence_even_under_new_outer_checksums(self):
        for fault in (
            "duplicate",
            "duplicate-key",
            "link",
            "ambiguous",
            "unrelated",
            "unbound",
            "order",
            "size",
            "content",
            "decompression",
        ):
            with self.subTest(fault=fault):
                pin, _, _ = generate(self.root, damage=fault)
                self.run_check(pin)

    def test_pins_and_regular_files(self):
        pin, _, _ = generate(self.root)
        self.run_check("1" * 64)
        self.run_check(pin, extra=["--revision", REV])
        self.run_check(pin, extra=["--platform", "linux/amd64"])
        for field in ("service.tar", "manifest.json", "SHA256SUMS"):
            path = self.root / field
            data = path.read_bytes()
            path.write_bytes(data + b" ")
            self.run_check(pin)
            path.write_bytes(data)
            other = self.root / ("sensitive-marker-" + field)
            path.rename(other)
            path.symlink_to(other)
            self.run_check(pin)
            path.unlink()
            other.rename(path)

    def test_local_substitution_or_incomplete_inspections_do_not_match(self):
        pin, local, _ = generate(self.root)
        for key, value in [
            ("Id", digest(b"other")),
            ("Descriptor", {"digest": digest(b"other")}),
            ("RepoTags", ["different:tag"]),
            ("Architecture", "amd64"),
            ("Os", "other"),
            ("Config", {**local["Config"], "User": "0:0"}),
            ("Config", {**local["Config"], "Labels": {}}),
            ("RootFS", {"Type": "layers", "Layers": list(reversed(local["RootFS"]["Layers"]))}),
        ]:
            with self.subTest(field=key):
                self.run_check(pin, compact([{**local, key: value}]))
        for raw in (
            b"",
            b"{",
            b"[]",
            compact(local),
            compact([local, local]),
            b" " * (4 * 1024 * 1024 + 1),
        ):
            self.run_check(pin, raw)


if __name__ == "__main__":
    unittest.main()
