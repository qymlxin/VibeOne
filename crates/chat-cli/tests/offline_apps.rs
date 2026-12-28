//! Never use user SSH material. Each test creates one isolated ephemeral
//! reviewer, a public policy, a staged example and a separate target.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::Command,
};
use tempfile::TempDir;

const SIGNER: &str = "reviewer@example.invalid";
const NS: &str = "vibeone-chat-apps";
const CODE: &[u8] = b"throw Error('fixture-must-never-run')";
fn digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct Fixture {
    _tmp: TempDir,
    source: PathBuf,
    policy: PathBuf,
    bundle: PathBuf,
    catalog: Value,
}

fn issuer(root: &Path) -> Command {
    let mut cmd = Command::new("/usr/bin/ssh-keygen");
    cmd.env_clear()
        .env("HOME", root)
        .env("LC_ALL", "C")
        .current_dir(root);
    cmd
}

impl Fixture {
    fn new() -> Self {
        let tmp = TempDir::new().unwrap();
        let source = tmp.path().join("reviewed");
        let policy = tmp.path().join("policy");
        for dir in [&source, &policy] {
            fs::create_dir(dir).unwrap();
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        assert!(
            issuer(&policy)
                .args([
                    "-q",
                    "-t",
                    "ed25519",
                    "-N",
                    "",
                    "-C",
                    "fixture-only",
                    "-f",
                    "test-key"
                ])
                .status()
                .unwrap()
                .success()
        );
        let public = fs::read_to_string(policy.join("test-key.pub")).unwrap();
        fs::write(
            policy.join("approved.signers"),
            format!("{SIGNER} namespaces=\"{NS}\" {public}"),
        )
        .unwrap();
        let bundle = source.join(format!("{}.mjs", digest(CODE)));
        fs::write(&bundle, CODE).unwrap();
        let catalog = json!({"project":"VO","apps":[{"digest":digest(CODE),"manifest":{
            "id":"com.example.review","name":"Notes","author":"Fixture","description":"Review a draft",
            "version":"1.2.0","app":"app.mjs","permissions":["composer.write"],
            "commands":[{"id":"draft","title":"Draft"}],"panels":[]
        }}]});
        let fixture = Self {
            _tmp: tmp,
            source,
            policy,
            bundle,
            catalog,
        };
        fixture.sign(NS);
        fixture
    }

    fn sign(&self, ns: &str) {
        let path = self.source.join("catalog.json");
        fs::write(&path, serde_json::to_vec(&self.catalog).unwrap()).unwrap();
        let out = issuer(&self.policy)
            .args(["-Y", "sign", "-f", "test-key", "-n", ns])
            .stdin(fs::File::open(path).unwrap())
            .output()
            .unwrap();
        assert!(out.status.success());
        fs::write(self.policy.join("catalog.sig"), out.stdout).unwrap();
        for p in [
            self.source.join("catalog.json"),
            self.bundle.clone(),
            self.policy.join("catalog.sig"),
            self.policy.join("approved.signers"),
        ] {
            fs::set_permissions(p, fs::Permissions::from_mode(0o600)).unwrap();
        }
    }

    fn verify(&self, principal: &str) -> Command {
        self.options("verify", principal, &self.policy.join("approved.signers"))
    }

    fn options(&self, mode: &str, principal: &str, signers: &Path) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-chat"));
        cmd.env_clear()
            .env("HOME", self._tmp.path())
            .env("CHAT_ORIGIN", "invalid-origin")
            .env("CHAT_KEY_FILE", "never-open-fixture")
            .env("SSH_AUTH_SOCK", "never-open-fixture")
            .args(["plugins", mode, "--source"])
            .arg(&self.source)
            .arg("--signature")
            .arg(self.policy.join("catalog.sig"))
            .arg("--signers")
            .arg(signers)
            .args([
                "--principal",
                principal,
                "--sha256",
                &digest(&serde_json::to_vec(&self.catalog).unwrap()),
            ]);
        cmd
    }
}

fn run(cmd: &mut Command, ok: bool) -> Value {
    let output = cmd.output().unwrap();
    for bytes in [&output.stdout, &output.stderr] {
        let s = String::from_utf8_lossy(bytes);
        assert!(
            !s.contains("fixture-must-never-run")
                && !s.contains("test-key")
                && !s.contains("SIGNATURE")
                && !s.contains("PRIVATE KEY")
        );
    }
    assert_eq!(
        output.status.success(),
        ok,
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    if ok {
        assert!(output.stderr.is_empty());
        serde_json::from_slice(&output.stdout).unwrap()
    } else {
        assert!(output.stdout.is_empty());
        Value::Null
    }
}

#[test]
fn verify_signed_local_catalog_without_host_credentials_or_execution() {
    let fixture = Fixture::new();
    let result = run(&mut fixture.verify(SIGNER), true);
    assert_eq!(result["mode"], "verify");
    assert_eq!(result["signer"], SIGNER);
    assert_eq!(result["project"], "VO");
    assert_eq!(result["apps"][0]["id"], "com.example.review");
    assert_eq!(result["apps"][0]["permission"], "composer.write");
    assert_eq!(result["apps"][0]["digest"], digest(CODE));
    assert_eq!(fs::read_dir(&fixture.source).unwrap().count(), 2);
}

#[test]
fn reject_wrong_principal_namespace_revocation_and_tampering() {
    let fixture = Fixture::new();
    run(&mut fixture.verify("other@example.invalid"), false);
    run(
        fixture
            .verify(SIGNER)
            .arg("--revocations")
            .arg(fixture.policy.join("test-key.pub")),
        false,
    );
    fixture.sign("other-namespace");
    run(&mut fixture.verify(SIGNER), false);
    fixture.sign(NS);
    let mut pinned = fixture.verify(SIGNER);
    fs::write(fixture.source.join("catalog.json"), b"{}").unwrap();
    run(&mut pinned, false);
    fixture.sign(NS);
    fs::write(&fixture.bundle, b"altered").unwrap();
    run(&mut fixture.verify(SIGNER), false);
    fs::write(&fixture.bundle, CODE).unwrap();
    fs::write(fixture.policy.join("catalog.sig"), b"invalid").unwrap();
    run(&mut fixture.verify(SIGNER), false);
}

#[test]
fn reject_links_invalid_manifests_and_package_supplied_trust() {
    let mut f = Fixture::new();
    fs::hard_link(&f.bundle, f.policy.join("duplicate")).unwrap();
    run(&mut f.verify(SIGNER), false);
    fs::remove_file(f.policy.join("duplicate")).unwrap();
    let path = f.policy.join("approved.signers");
    let injected = f.source.join("approved.signers");
    fs::rename(&path, &injected).unwrap();
    run(&mut f.options("verify", SIGNER, &injected), false);
    symlink(&injected, &path).unwrap();
    run(&mut f.verify(SIGNER), false);
    fs::remove_file(&path).unwrap();
    fs::rename(&injected, &path).unwrap();
    f.catalog["apps"][0]["manifest"]["permissions"] = json!(["provider.read"]);
    f.sign(NS);
    run(&mut f.verify(SIGNER), false);
    f.catalog["apps"][0]["manifest"]["permissions"] = json!(["composer.write"]);
    f.catalog["apps"][0]["digest"] = json!("../unapproved");
    f.sign(NS);
    run(&mut f.verify(SIGNER), false);
}

#[test]
fn pin_and_signature_check_the_exact_bytes_independently() {
    let mut f = Fixture::new();
    let mut old_pin = f.verify(SIGNER);
    f.catalog["project"] = Value::Null;
    fs::write(
        f.source.join("catalog.json"),
        serde_json::to_vec(&f.catalog).unwrap(),
    )
    .unwrap();
    // Updated expected digest, stale signature.
    run(&mut f.verify(SIGNER), false);
    f.sign(NS);
    // Newly signed catalog, stale independently provided digest.
    run(&mut old_pin, false);
    run(&mut f.verify(SIGNER), true);
    run(f.verify(SIGNER).args(["--source", "unexpected"]), false);
    fs::set_permissions(&f.bundle, fs::Permissions::from_mode(0o666)).unwrap();
    run(&mut f.verify(SIGNER), false);
}

impl Fixture {
    fn target(&self) -> PathBuf {
        let web = self._tmp.path().join("web");
        let dir = web.join("assets/apps");
        fs::create_dir_all(&dir).unwrap();
        for path in [&web, &web.join("assets"), &dir] {
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        }
        fs::write(dir.join("catalog.json"), br#"{"project":null,"apps":[]}"#).unwrap();
        fs::set_permissions(dir.join("catalog.json"), fs::Permissions::from_mode(0o600)).unwrap();
        web
    }

    fn publish(&self, web: &Path) -> Command {
        let mut cmd = self.options("publish", SIGNER, &self.policy.join("approved.signers"));
        cmd.arg("--web").arg(web);
        cmd
    }
}

#[test]
fn publish_requires_preview_and_swaps_only_the_reviewed_catalog() {
    let mut f = Fixture::new();
    let web = f.target();
    let target = web.join("assets/apps");
    let index = target.join("catalog.json");
    let old = fs::read(&index).unwrap();
    let preview = run(&mut f.publish(&web), true);
    assert_eq!(preview["added"], json!(["com.example.review"]));
    assert_eq!(preview["applied"], false);
    let confirm = preview["confirmation"].as_str().unwrap();
    assert_eq!(fs::read_dir(&target).unwrap().count(), 1);
    run(f.publish(&web).arg("--apply"), false);
    run(
        f.publish(&web).args(["--apply", "--confirm", "wrong"]),
        false,
    );
    assert_eq!(fs::read(&index).unwrap(), old);
    let applied = run(
        f.publish(&web).args(["--apply", "--confirm", confirm]),
        true,
    );
    assert_eq!(applied["applied"], true);
    assert_eq!(
        fs::read(&index).unwrap(),
        fs::read(f.source.join("catalog.json")).unwrap()
    );
    assert_eq!(
        fs::read(target.join(f.bundle.file_name().unwrap())).unwrap(),
        CODE
    );
    assert_eq!(fs::read_dir(&target).unwrap().count(), 2);
    run(
        f.publish(&web).args(["--apply", "--confirm", confirm]),
        false,
    );
    f.catalog["apps"][0]["manifest"]["version"] = json!("1.2.1");
    f.sign(NS);
    let preview = run(&mut f.publish(&web), true);
    assert_eq!(preview["updated"], json!(["com.example.review"]));
    run(
        f.publish(&web).args([
            "--apply",
            "--confirm",
            preview["confirmation"].as_str().unwrap(),
        ]),
        true,
    );
    f.catalog["apps"] = json!([]);
    f.sign(NS);
    let removal = run(&mut f.publish(&web), true);
    assert_eq!(removal["removed"], json!(["com.example.review"]));
    run(
        f.publish(&web).args([
            "--apply",
            "--confirm",
            removal["confirmation"].as_str().unwrap(),
        ]),
        true,
    );
    assert_eq!(
        fs::read(&index).unwrap(),
        fs::read(f.source.join("catalog.json")).unwrap()
    );
    assert_eq!(
        fs::read(target.join(f.bundle.file_name().unwrap())).unwrap(),
        CODE
    );
}

#[test]
fn stale_target_policy_conflicts_and_concurrent_publishers_keep_old_catalog() {
    let f = Fixture::new();
    let web = f.target();
    let dir = web.join("assets/apps");
    let index = dir.join("catalog.json");
    let old = fs::read(&index).unwrap();
    let preview = run(&mut f.publish(&web), true);
    let key = preview["confirmation"].as_str().unwrap();
    let apply = || {
        let mut c = f.publish(&web);
        c.args(["--apply", "--confirm", key]);
        c
    };
    let altered = [old.clone(), b"\n".to_vec()].concat();
    fs::write(&index, &altered).unwrap();
    run(&mut apply(), false);
    assert_eq!(fs::read(&index).unwrap(), altered);
    fs::write(&index, &old).unwrap();
    let signers = f.policy.join("approved.signers");
    let policy = fs::read(&signers).unwrap();
    fs::write(
        &signers,
        [policy.clone(), b"# revised policy\n".to_vec()].concat(),
    )
    .unwrap();
    run(&mut apply(), false);
    fs::write(signers, policy).unwrap();
    let lock = fs::File::open(&dir).unwrap();
    lock.try_lock().unwrap();
    run(&mut apply(), false);
    drop(lock);
    let collision = dir.join(f.bundle.file_name().unwrap());
    fs::write(&collision, b"wrong content").unwrap();
    run(&mut apply(), false);
    assert_eq!(fs::read(collision).unwrap(), b"wrong content");
    assert_eq!(fs::read(index).unwrap(), old);
}

#[test]
fn no_linked_web_root_or_package_inside_the_web_tree() {
    let f = Fixture::new();
    let web = f.target();
    let alias = f._tmp.path().join("web-link");
    symlink(&web, &alias).unwrap();
    run(&mut f.publish(&alias), false);
    run(&mut f.publish(f._tmp.path()), false);
    let catalog = web.join("assets/apps/catalog.json");
    fs::remove_file(&catalog).unwrap();
    symlink(f.source.join("catalog.json"), &catalog).unwrap();
    run(&mut f.publish(&web), false);
}

#[test]
fn personal_apps_require_fresh_review_when_only_the_grant_changes() {
    let mut f = Fixture::new();
    let web = f.target();
    let mut previous = None::<String>;
    for grant in ["storage.local", "insights.read"] {
        f.catalog["apps"][0]["manifest"]["permissions"] = json!([grant]);
        f.sign(NS);
        let verified = run(&mut f.verify(SIGNER), true);
        assert_eq!(verified["apps"][0]["permission"], grant);
        let preview = run(&mut f.publish(&web), true);
        if let Some(last) = previous {
            assert_eq!(preview["updated"], json!(["com.example.review"]));
            run(f.publish(&web).args(["--apply", "--confirm", &last]), false);
        }
        let confirm = preview["confirmation"].as_str().unwrap();
        let ok = run(
            f.publish(&web).args(["--apply", "--confirm", confirm]),
            true,
        );
        assert_eq!(ok["applied"], true);
        previous = Some(confirm.to_owned());
    }
    let target = web.join("assets/apps/catalog.json");
    let prior = fs::read(&target).unwrap();
    f.catalog["apps"][0]["manifest"]["permissions"] = json!(["storage.local", "insights.read"]);
    f.sign(NS);
    run(&mut f.verify(SIGNER), false);
    run(&mut f.publish(&web), false);
    assert_eq!(fs::read(target).unwrap(), prior);
}
