"""Bind one VibeOne service image to its release and optional Docker inspection.

Uses the Python standard library. No daemon access, extraction or key material.
"""

import argparse
import gzip
import hashlib
import json
import os
import re
import stat
import sys
import tarfile
import zlib
from pathlib import Path

MIB = 1024 * 1024
META = 4 * MIB
MAX_TAR = 2 * 1024 * MIB
MAX_INFLATED = 4 * 1024 * MIB
INDEX = "application/vnd.oci.image.index.v1+json"
MANIFEST = "application/vnd.oci.image.manifest.v1+json"
CONFIG = "application/vnd.oci.image.config.v1+json"
LAYER = "application/vnd.oci.image.layer.v1.tar"
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


class Mismatch(Exception):
    """Only fixed, non-sensitive failure categories go to the terminal."""


def require(condition, stage):
    if not condition:
        raise Mismatch(stage)


def unique(items):
    fields = dict(items)
    require(len(fields) == len(items), "duplicate JSON key")
    return fields


def parse(data):
    return json.loads(data.decode("utf-8"), object_pairs_hook=unique)


def regular(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        require(
            stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= limit,
            "regular file or size",
        )
        return os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise


def hash_stream(stream, budget):
    sha = hashlib.sha256()
    total = 0
    while True:
        chunk = stream.read(MIB)
        if not chunk:
            return "sha256:" + sha.hexdigest(), total
        total += len(chunk)
        require(total <= budget, "content size")
        sha.update(chunk)


def pins(root, revision, platform, expected):
    require(
        re.fullmatch("[0-9a-f]{40}", revision) and re.fullmatch("[0-9a-f]{64}", expected),
        "release pins",
    )
    require(
        platform in ("linux/amd64", "linux/arm64") and not root.is_symlink(),
        "platform or directory",
    )
    with regular(root / "SHA256SUMS", META) as stream:
        raw = stream.read(META + 1)
        require(len(raw) <= META, "checksum list size")
    require(hashlib.sha256(raw).hexdigest() == expected, "independent checksum pin")
    checksums = {}
    for line in raw.decode("ascii").splitlines():
        row = re.fullmatch(r"([a-f0-9]{64})  ([a-zA-Z0-9._/-]+)", line)
        require(
            row
            and row[2] not in checksums
            and not set(row[2].split("/")).intersection(("", ".", "..")),
            "checksum list",
        )
        checksums[row[2]] = "sha256:" + row[1]
    with regular(root / "manifest.json", META) as stream:
        content = stream.read(META + 1)
        require(len(content) <= META, "manifest size")
    require(
        "sha256:" + hashlib.sha256(content).hexdigest() == checksums.get("manifest.json"),
        "release manifest digest",
    )
    release = parse(content)
    require(
        release["format"]
        in (
            "io.vibeone.pilot.v1",
            "io.vibeone.release.v1",
            "io.vibeone.release.v2",
            "io.vibeone.release.v3",
        ),
        "release format",
    )
    image = release["image"]
    version = release["version"]
    require(
        revision == release["revision"] and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version),
        "release revision or version",
    )
    require(image["os"] == "linux" and platform == "linux/" + image["architecture"], "platform")
    tag = "vibeone:" + version + "-" + revision[:12]
    require(
        image["tag"] in (tag, tag + "-" + image["architecture"]) and DIGEST.fullmatch(image["id"]),
        "release image tag or ID",
    )
    return release, checksums["service.tar"]


def blob_path(descriptor):
    digest = descriptor["digest"]
    require(DIGEST.fullmatch(digest), "descriptor digest")
    return "blobs/sha256/" + digest[7:]


class SavedImage:
    def __init__(self, archive):
        self.archive = archive
        self.files = {}
        for count, member in enumerate(archive):
            require(count < 2048, "archive member count")
            if member.isdir() and member.name in ("blobs", "blobs/sha256"):
                continue
            require(
                member.isfile()
                and member.sparse is None
                and member.name not in self.files
                and (
                    member.name in ("oci-layout", "index.json", "manifest.json", "repositories")
                    or re.fullmatch("blobs/sha256/[0-9a-f]{64}", member.name)
                ),
                "archive member",
            )
            self.files[member.name] = member

    def stream(self, key):
        return self.archive.extractfile(self.files[key])

    def metadata(self, key):
        require(self.files[key].size <= META, "metadata size")
        with self.stream(key) as stream:
            return parse(stream.read())

    def verify(self, descriptor, expected_type):
        key = blob_path(descriptor)
        size = descriptor["size"]
        require(
            descriptor["mediaType"] == expected_type
            and type(size) is int
            and 0 < size == self.files[key].size,
            "descriptor type or size",
        )
        with self.stream(key) as stream:
            require(hash_stream(stream, size) == (descriptor["digest"], size), "blob digest")
        return key

    def document(self, descriptor, kind):
        data = self.metadata(self.verify(descriptor, kind))
        if kind != CONFIG:
            require(data["schemaVersion"] == 2 and data["mediaType"] == kind, "OCI document type")
        return data

    def select(self, release):
        image = release["image"]
        require(self.metadata("oci-layout")["imageLayoutVersion"] == "1.0.0", "OCI layout")
        index = self.metadata("index.json")
        require(
            index["schemaVersion"] == 2
            and index.get("mediaType", INDEX) == INDEX
            and len(index["manifests"]) == 1,
            "single image root",
        )
        target = index["manifests"][0]
        require(
            target["annotations"]["io.containerd.image.name"]
            == "docker.io/library/" + image["tag"],
            "image name",
        )
        chain = {}
        if target["mediaType"] == INDEX:
            chain["index"] = target["digest"]
            options = self.document(target, INDEX)["manifests"]
            runnable = [row for row in options if row.get("platform", {}).get("os") == "linux"]
            require(len(runnable) == 1, "one Linux manifest")
            target = runnable[0]
            for row in options:
                if row is target:
                    continue
                annotations = row.get("annotations", {})
                require(
                    row.get("platform") == {"os": "unknown", "architecture": "unknown"}
                    and annotations.get("vnd.docker.reference.type") == "attestation-manifest"
                    and annotations.get("vnd.docker.reference.digest") == target["digest"],
                    "unexpected image or attachment",
                )
                self.verify(row, MANIFEST)
        if "platform" in target:
            require(
                target["platform"]["os"] == image["os"]
                and target["platform"]["architecture"] == image["architecture"],
                "descriptor platform",
            )
        manifest = self.document(target, MANIFEST)
        chain["manifest"] = target["digest"]
        chain["config"] = manifest["config"]["digest"]
        require(image["id"] in chain.values(), "release image ID outside selected chain")
        config = self.document(manifest["config"], CONFIG)
        require(
            config["os"] == image["os"] and config["architecture"] == image["architecture"],
            "configuration platform",
        )
        match_labels(config["config"], release)
        require(config["rootfs"]["type"] == "layers", "root filesystem")
        layers = manifest["layers"]
        diff_ids = config["rootfs"]["diff_ids"]
        require(0 < len(layers) <= 256 and len(layers) == len(diff_ids), "layer count")
        saved = self.metadata("manifest.json")
        require(
            len(saved) == 1
            and saved[0]["RepoTags"] == [image["tag"]]
            and saved[0]["Config"] == blob_path(manifest["config"])
            and saved[0]["Layers"] == [blob_path(row) for row in layers],
            "Docker save metadata",
        )
        budget = MAX_INFLATED
        for row, diff in zip(layers, diff_ids):
            kind = row["mediaType"]
            require(kind in (LAYER, LAYER + "+gzip"), "layer encoding")
            key = self.verify(row, kind)
            digest, size = row["digest"], row["size"]
            if kind != LAYER:
                with self.stream(key) as stream, gzip.GzipFile(fileobj=stream) as expanded:
                    digest, size = hash_stream(expanded, budget)
            budget -= size
            require(budget >= 0 and digest == diff, "uncompressed layer or order")
        return chain, diff_ids


def match_labels(config, release):
    labels = config["Labels"]
    require(
        config["User"] == "1000:1000"
        and labels["org.opencontainers.image.revision"] == release["revision"]
        and labels["org.opencontainers.image.version"] == release["version"],
        "user or release labels",
    )


def match_loaded(stream, release, chain, diff_ids):
    raw = stream.read(META + 1)
    require(0 < len(raw) <= META, "inspection size")
    rows = parse(raw)
    require(isinstance(rows, list) and len(rows) == 1, "one inspected image")
    local = rows[0]
    image = release["image"]
    require(isinstance(local["RepoTags"], list) and image["tag"] in local["RepoTags"], "loaded tag")
    require(local["Id"] in chain.values(), "loaded ID outside selected chain")
    if local.get("Descriptor") is not None:
        require(local["Descriptor"]["digest"] == local["Id"], "loaded descriptor")
    require(
        local["Os"] == image["os"] and local["Architecture"] == image["architecture"],
        "loaded platform",
    )
    match_labels(local["Config"], release)
    require(
        local["RootFS"]["Type"] == "layers" and local["RootFS"]["Layers"] == diff_ids,
        "loaded layer identity or order",
    )
    return local["Id"]


def check(root, revision, platform, expected, inspect=None):
    release, pinned = pins(root, revision, platform, expected)
    with regular(root / "service.tar", MAX_TAR) as stream:
        require(hash_stream(stream, MAX_TAR)[0] == pinned, "service archive digest")
        stream.seek(0)
        with tarfile.open(fileobj=stream, mode="r:") as tar:
            chain, diff_ids = SavedImage(tar).select(release)
    result = {
        "format": "io.vibeone.image-check.v1",
        "revision": revision,
        "platform": platform,
        "tag": release["image"]["tag"],
        "releaseId": release["image"]["id"],
        "chain": chain,
        "layers": len(diff_ids),
        "scope": "archive",
    }
    if inspect is not None:
        result["loadedId"] = match_loaded(inspect, release, chain, diff_ids)
        result["scope"] = "archive-and-inspection"
    return result


class Options(argparse.ArgumentParser):
    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(2, "Invalid image check arguments\n")


def main():
    parser = Options(description=__doc__, allow_abbrev=False)
    parser.add_argument("--dir", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--platform", choices=["linux/arm64", "linux/amd64"], required=True)
    parser.add_argument("--sha256", required=True, help="independent SHA-256 of SHA256SUMS")
    parser.add_argument(
        "--inspect-stdin",
        action="store_true",
        help="also check docker image inspect JSON from standard input",
    )
    args = parser.parse_args()
    flags = [text.split("=", 1)[0] for text in sys.argv[1:] if text.startswith("--")]
    if len(set(flags)) != len(flags) or (args.inspect_stdin and sys.stdin.isatty()):
        parser.error("duplicate argument or missing inspection")
    try:
        result = check(
            args.dir,
            args.revision,
            args.platform,
            args.sha256,
            sys.stdin.buffer if args.inspect_stdin else None,
        )
    except Mismatch as error:
        sys.exit("Image check failed (" + str(error) + ")")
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
        sys.exit("Image check failed (incomplete, unsupported or malformed evidence)")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
