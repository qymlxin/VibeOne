"""Receive a pinned VibeOne v3 Linux kit without Docker, npm or network access."""

import gzip
import hashlib
import importlib.util
import json
import os
import re
import shutil
import sys
import tarfile
import tempfile
import zlib
from pathlib import Path


def load_checker():
    # In isolated mode Python does not search the script directory. Use the trusted sibling only.
    path = Path(__file__).resolve().with_name("verify_release_image.py")
    spec = importlib.util.spec_from_file_location("verify_release_image", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


sys.dont_write_bytecode = True
image = load_checker()
require = image.require
MIB = 1024 * 1024
MAX_DOWNLOAD = 1024 * MIB
MAX_CONTENT = 3 * 1024 * MIB
MAX_METADATA = 8192
LIMITS = {
    "SHA256SUMS": MAX_METADATA,
    "manifest.json": MAX_METADATA,
    "service.tar": image.MAX_TAR,
    "VibeOne.tar.gz": 256 * MIB,
    "preview.html": 16 * MIB,
    "install.html": 8 * MIB,
    "manage.sh": MIB,
    "compose.yaml": MIB,
    **{
        name + suffix: MIB
        for name in ("ACCEPTANCE", "README")
        for suffix in (".md", ".zh-CN.md")
    },
    **{
        "contracts/" + name + ".json": 32 * MIB
        for name in ("command.schema", "openapi", "project.schema", "setup.schema")
    },
    **{
        "sbom/" + name + ".cdx.json": 32 * MIB
        for name in (
            "deployer",
            "plugin-sdk",
            "prototype",
            "runner",
            "server",
            "service",
            "web",
        )
    },
}
ZERO = bytes(512)


def header(stream):
    block = stream.read(512)
    if block == ZERO:
        return None
    require(
        len(block) == 512
        and block[257:265] == b"ustar\x0000"
        and block[156:157] in (tarfile.REGTYPE, tarfile.DIRTYPE)
        and not any(block[157:257] + block[345:]),
        "unsupported tar header",
    )
    info = tarfile.TarInfo.frombuf(block, "ascii", "strict")
    name = info.name + ("/" if info.isdir() else "")
    # No hidden suffix, extra separator or pathname prefix.
    require(block[:100] == name.encode("ascii").ljust(100, b"\0"), "member name")
    return info


def write_payload(stream, path, size):
    digest = hashlib.sha256()
    remaining = size
    with path.open("xb") as destination:
        while remaining:
            chunk = stream.read(min(remaining, MIB))
            require(chunk, "truncated payload")
            remaining -= len(chunk)
            digest.update(chunk)
            destination.write(chunk)
    padding = (-size) % 512
    require(stream.read(padding) == bytes(padding), "tar padding")
    return digest.hexdigest()


def receive_files(stream, root, platform):
    top = header(stream)
    require(top and top.isdir() and top.size == 0, "archive directory")
    match = re.fullmatch(
        r"VibeOne-([0-9]+\.[0-9]+\.[0-9]+)-linux-(arm64|amd64)", top.name
    )
    require(match and "linux/" + match[2] == platform, "archive identity")
    dirs = {"contracts", "sbom"}
    for name in dirs:
        (root / name).mkdir(mode=0o700)
    # Resolve output paths from the fixed allowlist, never from a member-supplied tail.
    allowed = {top.name + "/" + name: name for name in LIMITS.keys() | dirs}
    written = {}
    room = MAX_CONTENT
    while allowed:
        item = header(stream)
        require(
            item and item.name in allowed, "missing, duplicate or unexpected member"
        )
        name = allowed.pop(item.name)
        if name in dirs:
            require(item.isdir() and item.size == 0, "directory type")
            continue
        require(
            item.isreg() and 0 < item.size <= min(room, LIMITS[name]),
            "file type or size",
        )
        room -= item.size
        written[name] = write_payload(stream, root / name, item.size)
    require(stream.read(1024) == ZERO + ZERO, "end of archive")
    end = stream.read(10241)
    require(
        len(end) <= 10240 and not len(end) % 512 and not any(end),
        "unexpected trailing data",
    )
    return match[1], written


def verify_copy(root, revision, platform, expected, version, written):
    require(written.pop("SHA256SUMS") == expected, "independent checksum pin")
    actual = "".join(written[name] + "  " + name + "\n" for name in sorted(written))
    require(
        (root / "SHA256SUMS").read_bytes() == actual.encode("ascii"),
        "payload checksums",
    )
    release = image.parse((root / "manifest.json").read_bytes())
    require(
        release["format"] == "io.vibeone.release.v3"
        and release["version"] == version
        and type(release["sourceFiles"]) is int
        and release["sourceFiles"] > 0,
        "release metadata",
    )
    return image.check(root, revision, platform, expected)


def receive(archive, parent, revision, platform, download, expected):
    require(
        re.fullmatch("[a-f0-9]{40}", revision)
        and re.fullmatch("[a-f0-9]{64}", download)
        and re.fullmatch("[a-f0-9]{64}", expected)
        and platform in ("linux/arm64", "linux/amd64"),
        "approval parameters",
    )
    require(parent.is_dir() and not parent.is_symlink(), "receiving parent")
    with image.regular(archive, MAX_DOWNLOAD) as source:
        require(
            image.hash_stream(source, MAX_DOWNLOAD)[0] == "sha256:" + download,
            "download digest",
        )
        source.seek(0)
        root = Path(
            tempfile.mkdtemp(prefix="vibeone-", dir=parent.resolve(strict=True))
        )
        try:
            with gzip.GzipFile(fileobj=source) as payload:
                version, written = receive_files(payload, root, platform)
            evidence = verify_copy(root, revision, platform, expected, version, written)
            (root / "manage.sh").chmod(0o700)
            return {
                "format": "io.vibeone.receipt.v1",
                "directory": root.name,
                "version": version,
                "downloadSha256": download,
                "listSha256": expected,
                "checkedFiles": len(written),
                "image": evidence,
                "signature": "not-checked",
            }
        except BaseException:
            shutil.rmtree(root)
            raise


class Options(image.Options):
    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(2, "Invalid receipt arguments\n")


def main():
    parser = Options(description=__doc__, allow_abbrev=False)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument(
        "--parent", type=Path, required=True, help="trusted private receiving directory"
    )
    parser.add_argument("--revision", required=True)
    parser.add_argument(
        "--platform", required=True, choices=["linux/amd64", "linux/arm64"]
    )
    parser.add_argument(
        "--download-sha256", required=True, help="independent SHA-256 of the gzip file"
    )
    parser.add_argument(
        "--sha256", required=True, help="independent SHA-256 of SHA256SUMS"
    )
    args = parser.parse_args()
    flags = [word.split("=", 1)[0] for word in sys.argv[1:] if word.startswith("--")]
    if len(set(flags)) != len(flags):
        parser.error("repeated option")
    os.umask(0o077)
    try:
        result = receive(
            args.archive,
            args.parent,
            args.revision,
            args.platform,
            args.download_sha256,
            args.sha256,
        )
    except image.Mismatch as error:
        sys.exit("Receipt failed (" + str(error) + ")")
    except (
        AttributeError,
        EOFError,
        IndexError,
        KeyError,
        OSError,
        RecursionError,
        TypeError,
        ValueError,
        tarfile.TarError,
        zlib.error,
    ):
        sys.exit("Receipt failed (storage error or unsupported delivery)")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
