//! Offline author workflow. Files are data and never imported by the tests.
#![cfg(unix)]
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::Path,
    process::Command,
};
use tempfile::TempDir;

const SOURCE: &str = r#"export default {
    apiVersion: '0.1',
    activate({commands,panels,services}) {
        commands.register('draft',()=>services.composer.insertText("Synthetic"))
        panels.register('guide',()=>services.ui.element("p",null,"Example"))
    }
}"#;

fn metadata() -> Value {
    json!({"id":"org.example.plan","name":"Sample","version":"1.0.0","description":"Draft only",
    "author":"Local","app":"app.mjs","permissions":["composer.write"],
    "commands":[{"id":"draft","title":"Draft"}],"panels":[{"id":"guide","title":"Guide"}]})
}

fn scratch() -> TempDir {
    let tmp = tempfile::tempdir().unwrap();
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    tmp
}

fn fixture() -> TempDir {
    let tmp = scratch();
    for (name, bytes) in [
        ("plugin.json", metadata().to_string()),
        ("app.mjs", SOURCE.to_owned()),
    ] {
        let p = tmp.path().join(name);
        fs::write(&p, bytes).unwrap();
        fs::set_permissions(p, fs::Permissions::from_mode(0o600)).unwrap();
    }
    tmp
}

fn invoke(action: &str, path: &Path, flags: &[&str]) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-chat"));
    cmd.env_clear()
        .env("PATH", "")
        .env("CHAT_ORIGIN", "invalid-origin")
        .env("CHAT_KEY_FILE", "never-open")
        .args(["plugins", action])
        .arg(path)
        .args(flags);
    cmd
}

fn run(cmd: &mut Command, ok: bool) -> Value {
    let out = cmd.output().unwrap();
    assert_eq!(
        out.status.success(),
        ok,
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    for stream in [&out.stdout, &out.stderr] {
        let s = String::from_utf8_lossy(stream);
        assert!(
            !s.contains("never-open") && !s.contains("must-never-run") && !s.contains('\u{001b}')
        );
    }
    if ok {
        assert!(out.stderr.is_empty());
        serde_json::from_slice(&out.stdout).unwrap()
    } else {
        assert!(out.stdout.is_empty());
        Value::Null
    }
}

fn check(path: &Path, ok: bool) -> Value {
    run(&mut invoke("check", path, &[]), ok)
}

#[test]
fn source_report_is_offline_bounded_and_never_runs_the_module() {
    let tmp = fixture();
    let source = tmp.path().join("app.mjs");
    let sentinel = tmp.path().join("untouched");
    let body = format!("throw new Error('must-never-run')\n{SOURCE}");
    fs::write(&source, &body).unwrap();
    symlink(&sentinel, tmp.path().join("package.json")).unwrap();
    let result = check(tmp.path(), true);
    assert_eq!(result["id"], "org.example.plan");
    assert_eq!(result["permission"], "composer.write");
    assert_eq!(result["commands"], json!(["draft"]));
    assert_eq!(result["panels"], json!(["guide"]));
    assert_eq!(result["sourceBytes"], body.len());
    let digest: String = Sha256::digest(body.as_bytes())
        .iter()
        .map(|n| format!("{n:02x}"))
        .collect();
    assert_eq!(result["sourceSha256"], digest);
    assert_eq!(result["syntaxChecked"], false);
    assert_eq!(result["executed"], false);
    assert!(!sentinel.exists());
    assert_eq!(fs::read_to_string(source).unwrap(), body);
    run(&mut invoke("check", tmp.path(), &["--run"]), false);
}

#[test]
fn invalid_manifests_unknown_grants_and_unsupported_entry_points_fail() {
    let tmp = fixture();
    let manifest = tmp.path().join("plugin.json");
    for (key, value) in [
        ("id", json!("UPPER.ident")),
        ("app", json!("../must-never-run.mjs")),
        ("author", json!("")),
        ("worker", json!("node")),
        ("permissions", json!(["provider.read"])),
        ("permissions", json!(["composer.write", "selection.read"])),
        ("commands", json!([])),
        (
            "panels",
            json!([{"id":"guide","title":"A"},{"id":"guide","title":"B"}]),
        ),
    ] {
        let mut data = metadata();
        data[key] = value;
        fs::write(&manifest, data.to_string()).unwrap();
        check(tmp.path(), false);
    }
    let raw = metadata().to_string();
    for bytes in [
        format!("{{\"id\":\"org.test.extra\",{}", &raw[1..]).into_bytes(),
        (raw.clone() + &" ".repeat(16385 - raw.len())).into_bytes(),
        vec![0xff],
    ] {
        fs::write(&manifest, bytes).unwrap();
        check(tmp.path(), false);
    }
    fs::write(&manifest, raw.clone() + &" ".repeat(16384 - raw.len())).unwrap();
    check(tmp.path(), true);
}

#[test]
fn source_limits_and_link_checks_precede_reporting() {
    let tmp = fixture();
    let source = tmp.path().join("app.mjs");
    let max = 256 * 1024;
    for data in [
        vec![],
        vec![0xff],
        b" // no definition".to_vec(),
        format!("{SOURCE}\0").into_bytes(),
        format!("{SOURCE}\u{202e}").into_bytes(),
        format!("{SOURCE}{}", " ".repeat(max + 1 - SOURCE.len())).into_bytes(),
    ] {
        fs::write(&source, data).unwrap();
        check(tmp.path(), false);
    }
    fs::write(
        &source,
        format!("{SOURCE}{}", " ".repeat(max - SOURCE.len())),
    )
    .unwrap();
    check(tmp.path(), true);
    let other = tmp.path().join("other");
    fs::hard_link(&source, &other).unwrap();
    check(tmp.path(), false);
    fs::remove_file(&source).unwrap();
    symlink(&other, &source).unwrap();
    check(tmp.path(), false);
    fs::remove_file(&source).unwrap();
    fs::rename(other, &source).unwrap();
    fs::set_permissions(&source, fs::Permissions::from_mode(0o666)).unwrap();
    check(tmp.path(), false);
    fs::set_permissions(&source, fs::Permissions::from_mode(0o600)).unwrap();
    let linked = tmp.path().join("link");
    symlink(tmp.path(), &linked).unwrap();
    check(&linked, false);
}

#[test]
fn create_publishes_one_private_draft_example_and_refuses_replacement() {
    let tmp = scratch();
    let dest = tmp.path().join("Draft example");
    let created = run(&mut invoke("create", &dest, &["org.example.plan"]), true);
    assert_eq!(created["id"], "org.example.plan");
    assert_eq!(created["executed"], false);
    assert_eq!(
        fs::metadata(&dest).unwrap().permissions().mode() & 0o777,
        0o700
    );
    let mut names = Vec::new();
    for item in fs::read_dir(&dest).unwrap() {
        let file = item.unwrap();
        assert!(file.file_type().unwrap().is_file());
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        names.push(file.file_name().into_string().unwrap());
    }
    names.sort();
    assert_eq!(names, ["app-types.d.ts", "app.mjs", "plugin.json"]);
    let checked = check(&dest, true);
    assert_eq!(checked["permission"], "composer.write");
    assert_eq!(checked["commands"], json!(["draft"]));
    assert_eq!(checked["panels"], json!(["guide"]));
    assert!(
        fs::read_to_string(dest.join("app.mjs"))
            .unwrap()
            .contains("app-types.js")
    );
    let entry = dest.join("app.mjs");
    fs::write(&entry, "my own changes").unwrap();
    run(
        &mut invoke("create", &dest, &["org.example.replace"]),
        false,
    );
    assert_eq!(fs::read_to_string(entry).unwrap(), "my own changes");
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
}

#[test]
fn create_never_follows_links_or_publishes_bad_ids_and_partial_templates() {
    let tmp = scratch();
    let dir = tmp.path();
    for bad in [
        "Bad.Name",
        "org.example/abc",
        "local",
        "a..b",
        "app.123",
        "org.name\n",
        "abc.\\name",
    ] {
        run(&mut invoke("create", &dir.join("trial"), &[bad]), false);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
    }
    let regular = dir.join("existing");
    let linked = dir.join("link");
    let empty = dir.join("empty");
    fs::write(&regular, "preserved").unwrap();
    fs::create_dir(&empty).unwrap();
    symlink(&empty, &linked).unwrap();
    for path in [
        regular.clone(),
        linked.clone(),
        linked.join("nested"),
        empty.clone(),
        dir.join(".ssh"),
        dir.join("no-parent/nested"),
    ] {
        run(&mut invoke("create", &path, &["org.example.app"]), false);
    }
    assert_eq!(fs::read_to_string(regular).unwrap(), "preserved");
    assert_eq!(fs::read_dir(empty).unwrap().count(), 0);
    assert_eq!(fs::read_dir(dir).unwrap().count(), 3);
}

#[test]
fn competing_creation_has_one_winner_and_no_partial_files() {
    let tmp = scratch();
    let dest = tmp.path().join("candidate");
    let commands: Vec<_> = (0..6)
        .map(|i| invoke("create", &dest, &[&format!("org.example.app{i}")]))
        .collect();
    let jobs: Vec<_> = commands
        .into_iter()
        .map(|mut cmd| std::thread::spawn(move || cmd.output().unwrap().status.success()))
        .collect();
    assert_eq!(
        jobs.into_iter()
            .filter_map(|job| job.join().unwrap().then_some(()))
            .count(),
        1
    );
    assert!(
        check(&dest, true)["id"]
            .as_str()
            .unwrap()
            .starts_with("org.example.app")
    );
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
}

#[cfg(not(feature = "app-syntax"))]
#[test]
fn a_missing_parser_never_falls_back_to_a_marker_check() {
    let tmp = fixture();
    let out = invoke("check", tmp.path(), &["--syntax"]).output().unwrap();
    assert!(!out.status.success() && out.stdout.is_empty());
    assert!(String::from_utf8_lossy(&out.stderr).contains("app-syntax"));
}

#[cfg(feature = "app-syntax")]
#[test]
fn syntax_checks_match_declared_ids_without_interpreting_the_source() {
    let tmp = fixture();
    let path = tmp.path().join("app.mjs");
    let strict = |ok| run(&mut invoke("check", tmp.path(), &["--syntax"]), ok);
    for accepted in [
        SOURCE.to_owned(),
        format!("// import('must-never-run')\nconst unused='export default'\n{SOURCE}"),
        SOURCE.replace("commands.register", "/* controls */ commands.register"),
        SOURCE.replace("activate({", "async activate({"),
        format!("throw new Error('must-never-run')\n{SOURCE}"),
    ] {
        fs::write(&path, accepted).unwrap();
        let outcome = strict(true);
        assert_eq!(outcome["syntaxChecked"], true);
        assert_eq!(outcome["executed"], false);
    }
    for invalid in [
        format!("/* {SOURCE} */"),
        format!("{SOURCE}\nexport default 1"),
        format!("import fs from 'node:fs'\n{SOURCE}"),
        format!("export {{x}} from './elsewhere'\n{SOURCE}"),
        format!("const deferred=()=>import('must-never-run')\n{SOURCE}"),
        format!("const f=require('must-never-run')\n{SOURCE}"),
        format!("const bad=eval('must-never-run')\n{SOURCE}"),
        format!("const bad=new Function('must-never-run')\n{SOURCE}"),
        format!("const p=<div />\n{SOURCE}"),
        format!("{SOURCE}\nif("),
        format!(
            "const depth={}true{}\n{SOURCE}",
            "(".repeat(150),
            ")".repeat(150)
        ),
        SOURCE.replace("apiVersion:", "apiVersion: '0.1',apiVersion:"),
        SOURCE.replace("apiVersion:", "wrong:"),
        SOURCE.replace("'0.1'", "'0.2'/* '0.1' */"),
        SOURCE.replace("activate({", "not_activate({"),
        SOURCE.replace("'draft'", "'undeclared'"),
        SOURCE.replace("'guide'", "dynamic"),
        SOURCE.replace(
            "commands.register",
            "commands.register('draft',()=>{});commands.register",
        ),
        SOURCE.replace("commands.register", "other.register"),
        SOURCE.replace("commands.register", "commands['register']"),
        SOURCE.replace("panels.register", "panels.add"),
        SOURCE.replace("commands.register", "settings.register"),
        SOURCE.replace(
            "panels.register",
            "import /* x */ ('module');panels.register",
        ),
    ] {
        fs::write(&path, invalid).unwrap();
        strict(false);
    }
}

#[cfg(feature = "app-syntax")]
#[test]
fn generated_template_passes_static_inspection() {
    let tmp = scratch();
    let path = tmp.path().join("app");
    run(
        &mut invoke("create", &path, &["org.example.synthetic"]),
        true,
    );
    let report = run(&mut invoke("check", &path, &["--syntax"]), true);
    assert_eq!(report["syntaxChecked"], true);
    assert_eq!(report["executed"], false);
}
