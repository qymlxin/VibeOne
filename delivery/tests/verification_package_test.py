"""Run with python3 -I tests/verification_package_test.py in a checkout."""

import hashlib
import json
import os
import runpy
import subprocess
import sys
import tarfile
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "package_verification.py"
PACK = runpy.run_path(str(SCRIPT))
LIST = "deploy/verification/0.3.1.json"
REPORT = "docs/guides/release-0.3-verification"
TOP = "VibeOne-0.3.1-verification"


def digest(data):
    return hashlib.sha256(data).hexdigest()


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Shallow CI checkouts have no prior product commit. Build our own history.
        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name).resolve()
        cls.repo = cls.root / "source"
        cls.repo.mkdir()
        cls.env = {
            "PATH": os.environ["PATH"],
            "HOME": str(cls.root),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
        }

        def git(*args):
            return subprocess.check_output(
                [
                    "git",
                    "-c",
                    "user.name=Example",
                    "-c",
                    "user.email=example@example.invalid",
                    "-c",
                    "core.hooksPath=" + os.devnull,
                    *args,
                ],
                cwd=cls.repo,
                env=cls.env,
                text=True,
            ).strip()

        def commit():
            git("add", ".")
            git("commit", "-qm", "test(release): create local fixture")
            return git("rev-parse", "HEAD")

        def write(name, data):
            path = cls.repo / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_text(data, encoding="utf-8")

        git("init", "--quiet", "--object-format=sha1")
        write("package.json", '{"version":"0.3.1"}')
        for name in PACK["PRODUCT"]:
            write(name, "release " + name)
        write("internal.txt", "private data")
        cls.release = commit()
        for name in PACK["TOOLS"]:
            write(name, "tools " + name)
        write(PACK["PRODUCT"][0], "newer code")
        subjects = (ROOT / LIST).read_text(encoding="utf-8")
        old = json.loads(subjects)["revision"]
        for name in (LIST, REPORT + ".md", REPORT + ".zh-CN.md"):
            data = (ROOT / name).read_text(encoding="utf-8")
            write(
                name, data.replace(old, cls.release).replace(old[:12], cls.release[:12])
            )
        for suffix in (".md", ".zh-CN.md"):
            write("deploy/verification/README" + suffix, "instructions")
        cls.tools = commit()
        link = cls.repo / PACK["TOOLS"][0]
        link.unlink()
        link.symlink_to("../internal.txt")
        cls.linked = commit()
        git("checkout", cls.tools, "--", "scripts")
        (cls.repo / "delivery").mkdir()
        git("mv", "scripts", "deploy", "docs", "packages", "package.json", "delivery/")
        write("package.json", '{"version":"9.9.9"}')
        write(PACK["TOOLS"][0], "different application")
        cls.nested = commit()
        write(PACK["TOOLS"][1], "local edits")

    def invoke(self, parent, *, release=None, tools=None, extra=(), ok=True, cwd=None):
        result = subprocess.run(
            [
                sys.executable,
                "-I",
                str(SCRIPT),
                "--parent",
                str(parent),
                "--release",
                release or self.release,
                "--tools",
                tools or self.tools,
                *extra,
            ],
            cwd=cwd or self.repo,
            env=self.env,
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        if not ok:
            self.assertEqual(result.stdout, "")
        return result.stdout.strip()

    def test_mixed_layouts_use_each_commits_own_source_tree(self):
        with TemporaryDirectory(dir=self.root) as path:
            self.invoke(path, tools=self.nested, cwd=self.repo / "delivery")
            with tarfile.open(Path(path) / (TOP + ".tar.gz"), "r:gz") as archive:
                for name in PACK["TOOLS"]:
                    self.assertEqual(
                        archive.extractfile(TOP + "/" + name).read(),
                        ("tools " + name).encode(),
                    )
                for name in PACK["PRODUCT"]:
                    self.assertEqual(
                        archive.extractfile(TOP + "/" + name).read(),
                        ("release " + name).encode(),
                    )
        self.invoke(self.repo / "delivery", tools=self.nested, ok=False)

    def test_deterministic_committed_sources_only(self):
        with (
            TemporaryDirectory(dir=self.root) as first,
            TemporaryDirectory(dir=self.root) as second,
        ):
            filename = TOP + ".tar.gz"
            report = self.invoke(first)
            copy = Path(first) / filename
            data = copy.read_bytes()
            self.assertEqual(report, digest(data) + "  " + filename)
            self.assertEqual(self.invoke(second), report)
            self.assertEqual((Path(second) / filename).read_bytes(), data)
            self.invoke(first, ok=False)
            self.assertEqual(copy.read_bytes(), data)
            with tarfile.open(copy, "r:gz") as archive:
                payload = {}
                for member in archive.getmembers():
                    self.assertEqual((member.mtime, member.uid, member.gid), (0, 0, 0))
                    self.assertEqual(member.name.split("/")[0], TOP)
                    if member.isdir():
                        self.assertEqual(member.mode, 0o700)
                        continue
                    self.assertTrue(member.isfile())
                    self.assertEqual(member.mode, 0o600)
                    name = member.name[len(TOP) + 1 :]
                    self.assertNotIn(name, payload)
                    payload[name] = archive.extractfile(member).read()
            for name in PACK["PRODUCT"]:
                self.assertEqual(payload[name], ("release " + name).encode())
            for name in PACK["TOOLS"]:
                self.assertEqual(payload[name], ("tools " + name).encode())
            self.assertNotIn("internal.txt", payload)
            provenance = json.loads(payload["provenance.json"])
            self.assertEqual(provenance["release"], self.release)
            self.assertEqual(provenance["tools"], self.tools)
            self.assertEqual(
                provenance["subjectSha256"], digest(payload["subjects.json"])
            )
            sums = payload.pop("SHA256SUMS")
            self.assertEqual(
                sums,
                "".join(
                    digest(payload[key]) + "  " + key + "\n" for key in sorted(payload)
                ).encode(),
            )

    def test_reject_incorrect_sources_and_repeated_arguments(self):
        with TemporaryDirectory(dir=self.root) as path:
            for options in (
                {"release": self.tools},
                {"tools": self.release},
                {"tools": self.linked},
                {"release": self.release[:12]},
                {"tools": "HEAD"},
                {"extra": ["--tools=" + self.tools]},
            ):
                with self.subTest(options=options):
                    self.invoke(path, ok=False, **options)
                    self.assertFalse(list(Path(path).iterdir()))
            self.invoke(self.repo, ok=False)
            self.assertFalse((self.repo / (TOP + ".tar.gz")).exists())

    def test_reports_and_architectures_must_agree(self):
        check = PACK["check_subjects"]
        raw = (ROOT / LIST).read_bytes()
        doc = json.loads(raw)
        check(doc, doc["version"], doc["revision"])
        with self.assertRaises(ValueError):
            json.loads(
                '{"revision":"a","revision":"b"}', object_pairs_hook=PACK["unique"]
            )
        for mutate in (
            lambda a: a.pop(),
            lambda a: a.append(a[0]),
            lambda a: a[1].update(downloadSha256=""),
            lambda a: a[1].update(chain=a[0]["chain"]),
            lambda a: a[1].update(bytes=True),
            lambda a: a[1].update(tag=a[0]["tag"]),
        ):
            entry = json.loads(raw)
            mutate(entry["artifacts"])
            with self.assertRaises(ValueError):
                check(entry, doc["version"], doc["revision"])
        for suffix in (".md", ".zh-CN.md"):
            data = (ROOT / (REPORT + suffix)).read_bytes()
            PACK["check_report"](data, doc)
            with self.assertRaises(ValueError):
                PACK["check_report"](
                    data.replace(
                        doc["artifacts"][0]["chain"]["config"].encode(), b"bad"
                    ),
                    doc,
                )

    def test_interrupted_write_removes_only_the_new_output(self):
        build = PACK["build"]
        with TemporaryDirectory(dir=self.root) as path:
            directory = Path(path)
            neighbor = directory / "retained"
            neighbor.write_bytes(b"unrelated")
            with (
                patch.dict(
                    build.__globals__,
                    {
                        "git": lambda *args: os.fsencode(os.getcwd()),
                        "assemble": lambda *_: (TOP, {"a": b"test"}),
                    },
                ),
                patch("os.fsync", side_effect=OSError("storage unavailable")),
                self.assertRaises(OSError),
            ):
                build(self.release, self.tools, directory)
            self.assertEqual(list(directory.iterdir()), [neighbor])
            self.assertEqual(neighbor.read_bytes(), b"unrelated")


if __name__ == "__main__":
    unittest.main()
