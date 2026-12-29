"""Assemble a VibeOne verification supplement from approved local Git objects."""

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tarfile
from functools import lru_cache
from pathlib import Path

PRODUCT = (
    "packages/contracts/acceptance-record.ts",
    "packages/contracts/handover.ts",
    "scripts/acceptance-binding.ts",
    "scripts/acceptance-check.ts",
    "scripts/inventory.ts",
    "scripts/pilot.ts",
    "scripts/pilot-files.ts",
    "scripts/release-signature.ts",
    "scripts/service-inventory.ts",
    "scripts/verify_release_image.py",
)
TOOLS = (
    "scripts/receive_release.py",
    "docs/guides/image-verification.md",
    "docs/guides/image-verification.zh-CN.md",
)
REVISION = re.compile("[0-9a-f]{40}")
DIGEST = re.compile("[0-9a-f]{64}")
LIMIT = 2 * 1024 * 1024


def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(*args):
    return subprocess.run(
        ["git", "--no-replace-objects", *args],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=15,
    ).stdout


@lru_cache(maxsize=2)
def source_prefix(revision):
    # The product and verifier commits can straddle the move into delivery/.
    entry = git("ls-tree", "--full-tree", "-z", revision, "--", "delivery")
    if not entry:
        return ""
    require(
        re.fullmatch(rb"040000 tree [0-9a-f]{40}\tdelivery\0", entry),
        "Expected a delivery tree",
    )
    return "delivery/"


def read_blob(revision, path):
    path = source_prefix(revision) + path
    result = git("ls-tree", "--full-tree", "-z", revision, "--", path)
    metadata, name = result.split(b"\t", 1)
    require(name == path.encode() + b"\0", "Unexpected source path")
    mode, kind, oid = metadata.decode("ascii").split()
    require(mode == "100644" and kind == "blob", "Expected regular source file")
    require(0 < int(git("cat-file", "-s", oid)) <= LIMIT, "Unexpected blob size")
    return git("cat-file", "blob", oid)


def encode(obj):
    return (json.dumps(obj, indent=2, ensure_ascii=True) + "\n").encode("utf-8")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate field")
    return result


def check_subjects(doc, version, revision):
    src = doc["source"]
    require(
        doc["format"] == "io.vibeone.verification-subjects.v1"
        and doc["revision"] == revision
        and doc["version"] == version
        and src["file"] == "VibeOne.tar.gz"
        and DIGEST.fullmatch(src["sha256"])
        and type(src["files"]) is int
        and src["files"] > 0,
        "Product identity mismatch",
    )
    remaining = {"linux/amd64", "linux/arm64"}
    identifiers = set()
    for item in doc["artifacts"]:
        platform = item["platform"]
        require(platform in remaining, "Unexpected or repeated platform")
        remaining.remove(platform)
        arch = platform.split("/")[1]
        require(
            item["file"] == "VibeOne-" + version + "-linux-" + arch + ".tar.gz"
            and item["tag"] == "vibeone:" + version + "-" + revision[:12] + "-" + arch
            and type(item["bytes"]) is int
            and item["bytes"] > 0
            and type(item["layers"]) is int
            and 0 < item["layers"] <= 256
            and DIGEST.fullmatch(item["downloadSha256"])
            and DIGEST.fullmatch(item["sha256SumsSha256"])
            and set(item["chain"]) == {"config", "manifest"}
            and all(
                re.fullmatch("sha256:[0-9a-f]{64}", oid)
                for oid in item["chain"].values()
            ),
            "Invalid release subject",
        )
        for oid in (
            item["downloadSha256"],
            item["sha256SumsSha256"],
            *item["chain"].values(),
        ):
            require(oid not in identifiers, "Unexpected shared identifier")
            identifiers.add(oid)
    require(not remaining, "Missing platform")


def check_report(data, subjects):
    source = subjects["source"]
    expected = [
        "source revision  " + subjects["revision"],
        "source files     " + str(source["files"]),
        "VibeOne.tar.gz   " + source["sha256"],
    ]
    for item in subjects["artifacts"]:
        expected.append(
            "\n".join(
                [
                    "file             " + item["file"],
                    "bytes            " + str(item["bytes"]),
                    "download SHA-256 " + item["downloadSha256"],
                    "list SHA-256     " + item["sha256SumsSha256"],
                    "image            " + item["tag"],
                    "OCI manifest     " + item["chain"]["manifest"],
                    "OCI config       " + item["chain"]["config"],
                ]
            )
        )
    report = data.decode("utf-8")
    for block in expected:
        require(report.count("\n" + block + "\n") == 1, "Report mismatch")


def assemble(release, tools):
    for revision in (release, tools):
        require(REVISION.fullmatch(revision), "Use full Git commit IDs")
        require(git("cat-file", "-t", revision) == b"commit\n", "Expected a commit")
    package = json.loads(read_blob(release, "package.json"), object_pairs_hook=unique)
    version = package["version"]
    require(
        re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "Expected a stable version"
    )
    subjects = read_blob(tools, "deploy/verification/" + version + ".json")
    document = json.loads(subjects, object_pairs_hook=unique)
    check_subjects(document, version, release)
    payload = {name: read_blob(release, name) for name in PRODUCT}
    for path in TOOLS:
        payload[path] = read_blob(tools, path)
    series = version.rsplit(".", 1)[0]
    for suffix in (".md", ".zh-CN.md"):
        name = "README" + suffix
        payload[name] = read_blob(tools, "deploy/verification/" + name)
        report = "docs/guides/release-" + series + "-verification" + suffix
        payload[report] = read_blob(tools, report)
        check_report(payload[report], document)
    payload["subjects.json"] = subjects
    payload["package.json"] = encode(
        {"private": True, "type": "module", "version": version}
    )
    payload["provenance.json"] = encode(
        {
            "format": "io.vibeone.verification.v1",
            "release": release,
            "tools": tools,
            "version": version,
            "subjectSha256": digest(subjects),
        }
    )
    payload["SHA256SUMS"] = "".join(
        digest(payload[name]) + "  " + name + "\n" for name in sorted(payload)
    ).encode("ascii")
    return "VibeOne-" + version + "-verification", payload


def archive(name, payload):
    output = io.BytesIO()
    directories = {
        folder.as_posix()
        for file in payload
        for folder in Path(file).parents
        if folder.as_posix() != "."
    }
    with (
        gzip.GzipFile(
            fileobj=output, mode="wb", filename="", mtime=0, compresslevel=9
        ) as zipped,
        tarfile.open(fileobj=zipped, mode="w|", format=tarfile.USTAR_FORMAT) as tar,
    ):
        for entry in ["", *sorted(directories), *sorted(payload)]:
            info = tarfile.TarInfo(name + "/" + entry)
            if entry not in payload:
                info.type = tarfile.DIRTYPE
                info.mode = 0o700
                tar.addfile(info)
            else:
                info.mode = 0o600
                info.size = len(payload[entry])
                tar.addfile(info, io.BytesIO(payload[entry]))
    return output.getvalue()


def build(release, tools, parent):
    require(
        not parent.is_symlink() and parent.is_dir(), "Use a trusted output directory"
    )
    root = Path(git("rev-parse", "--show-toplevel").decode().strip()).resolve()
    require(
        Path.cwd() in (root, root / "delivery")
        and not parent.resolve().is_relative_to(root),
        "Check Git root and output",
    )
    name, payload = assemble(release, tools)
    data = archive(name, payload)
    destination = parent / (name + ".tar.gz")
    identity = None
    output = destination.open("xb+")
    try:
        with output:
            identity = os.fstat(output.fileno())
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
            output.seek(0)
            require(output.read(len(data) + 1) == data, "Archive write failed")
            require(os.path.samestat(identity, destination.lstat()), "File changed")
    except BaseException:
        if (
            identity is not None
            and destination.exists()
            and os.path.samestat(identity, destination.lstat())
        ):
            destination.unlink()
        raise
    return digest(data) + "  " + destination.name


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--release", required=True)
    parser.add_argument("--tools", required=True)
    parser.add_argument("--parent", type=Path, required=True)
    args = parser.parse_args()
    options = [arg.split("=", 1)[0] for arg in sys.argv[1:] if arg.startswith("--")]
    if len(options) != len(set(options)):
        parser.error("Repeated option")
    os.umask(0o077)
    try:
        result = build(args.release, args.tools, args.parent)
    except FileExistsError:
        sys.exit("Supplement already exists")
    except (
        AttributeError,
        KeyError,
        OSError,
        RecursionError,
        subprocess.SubprocessError,
        TypeError,
        ValueError,
        tarfile.TarError,
    ):
        sys.exit(
            "Cannot assemble supplement. Check the two commits, approved files and output."
        )
    print(result)


if __name__ == "__main__":
    main()
