//! Synthetic 2820a8a desktop group snapshots. No real users or agent sessions.
#![cfg(unix)]
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::Path,
    process::Command,
};
use tempfile::TempDir;
use uuid::Uuid;

const GROUP: &str = "17f513ef-002a-4008-a17b-56605cc2d680";
const BACKUP: &str = "desktop-copy.sqlite";
const OUTPUT: &str = "group.json";
const NAME: &str = "同名成员";
const HIDDEN: &str = "hidden-project";

fn id() -> String {
    Uuid::new_v4().to_string()
}

fn fixture() -> TempDir {
    let tmp = TempDir::new().unwrap();
    let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
    db.execute_batch(include_str!("desktop.sql")).unwrap();
    db.execute_batch("INSERT INTO kv_state VALUES ('profiles','hidden-do-not-parse');
        INSERT INTO kv_state VALUES ('space_agents','hidden-do-not-parse');
        INSERT INTO sessions VALUES ('irrelevant','/hidden','title','running',10,'hidden');
        INSERT INTO events(timestamp,session_id,payload) VALUES (1,NULL,'{\"seq\":1,\"timestamp\":1,\"payload\":{\"event\":\"space_updated\",\"agents\":[],\"groups\":[]}}');").unwrap();
    let leader = "master-proj-hidden-project";
    let peer = id();
    let session = id();
    let user = |at: i64, content: &str| {
        json!({"id":id(),"senderKind":"user","senderId":"user",
        "senderName":"你","avatarColor":"#3564f5","content":content,"timestamp":at,
        "sessionId":null,"turnId":null})
    };
    let agent = |sender: &str, session: &str, at: i64, content: &str| {
        json!({"id":id(),"senderKind":"agent",
        "senderId":sender,"senderName":NAME,"avatarColor":"hidden-color","content":content,
        "timestamp":at,"sessionId":session,"turnId":id()})
    };
    let messages = [
        user(11, "群消息一"),
        user(12, "群消息二"),
        agent(leader, &session, 15, "答复一"),
        agent(&peer, &id(), 15, "答复二\n文本"),
        agent(leader, &session, 16, "答复三"),
        user(17, "没有回复"),
    ];
    let group = json!({"id":GROUP,"projectId":HIDDEN,"name":"hidden-title",
        "memberAgentIds":[leader,peer],"ownerAgentId":leader,"masterAgentId":leader,
        "masterSessionId":session,"messages":messages,"updatedAt":18});
    let mut other = group.clone();
    other["id"] = json!(id());
    other["messages"] = json!([user(15, "hidden-other-group")]);
    db.execute(
        "INSERT INTO kv_state VALUES ('space_groups',?1)",
        [json!([group, other]).to_string()],
    )
    .unwrap();
    // Simulate reordered writes, equal timestamps and daemon counter restarts.
    for (index, message) in messages.iter().enumerate().rev() {
        let at = index + 30;
        let event = json!({"seq":1,"timestamp":at,"payload":{"event":"group_message_added",
            "groupId":GROUP,"message":message}});
        db.execute(
            "INSERT INTO events(timestamp,session_id,payload) VALUES(?1,NULL,?2)",
            params![at as i64, event.to_string()],
        )
        .unwrap();
    }
    tmp
}

fn command(path: &Path, backup: &str, group: &str, dest: &str) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    cmd.current_dir(path).env_clear().args([
        "export-group",
        "--backup",
        backup,
        "--group",
        group,
        "--export",
        dest,
    ]);
    cmd
}
fn plan(tmp: &TempDir) -> Command {
    command(tmp.path(), BACKUP, GROUP, OUTPUT)
}
fn success(cmd: &mut Command) -> Value {
    let result = cmd.output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(result.stderr.is_empty());
    let s = String::from_utf8(result.stdout).unwrap();
    for marker in [GROUP, "hidden", NAME, "群消息", "答复", BACKUP, OUTPUT] {
        assert!(!s.contains(marker));
    }
    serde_json::from_str(&s).unwrap()
}
fn failure(cmd: &mut Command) {
    let result = cmd.output().unwrap();
    assert!(!result.status.success());
    assert!(result.stdout.is_empty());
    let s = String::from_utf8(result.stderr).unwrap();
    for marker in [GROUP, "hidden", NAME, "群消息", "答复", BACKUP, OUTPUT] {
        assert!(!s.contains(marker));
    }
}

#[test]
fn exports_visible_messages_in_snapshot_order_without_pairing_or_source_writes() {
    let tmp = fixture();
    let src = tmp.path().join(BACKUP);
    let dest = tmp.path().join(OUTPUT);
    let before = fs::read(&src).unwrap();
    fs::set_permissions(&src, fs::Permissions::from_mode(0o400)).unwrap();
    let preview = success(&mut plan(&tmp));
    assert_eq!(preview["applied"], false);
    assert_eq!(preview["messages"], 6);
    assert_eq!(preview["senders"], 3);
    assert_eq!(preview["source"], "desktop-v2");
    assert_eq!(preview["mode"], "export-group");
    assert!(!dest.exists());
    let digest = preview["confirmation"].as_str().unwrap();
    let applied = success(plan(&tmp).args(["--apply", "--confirm", digest]));
    assert_eq!(applied["applied"], true);
    assert_eq!(
        fs::metadata(&dest).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let bytes = fs::read(&dest).unwrap();
    assert_eq!(
        preview["fileSha256"],
        Sha256::digest(&bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    );
    assert_eq!(applied["fileSha256"], preview["fileSha256"]);
    let actual: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        actual,
        json!({"format":"io.vibeone.group-transcript.v1","senderIdentityVerified":false,
        "messages":[
            {"senderKind":"user","senderName":"你","senderIndex":1,"timestamp":11,"content":"群消息一"},
            {"senderKind":"user","senderName":"你","senderIndex":1,"timestamp":12,"content":"群消息二"},
            {"senderKind":"agent","senderName":NAME,"senderIndex":2,"timestamp":15,"content":"答复一"},
            {"senderKind":"agent","senderName":NAME,"senderIndex":3,"timestamp":15,"content":"答复二\n文本"},
            {"senderKind":"agent","senderName":NAME,"senderIndex":2,"timestamp":16,"content":"答复三"},
            {"senderKind":"user","senderName":"你","senderIndex":1,"timestamp":17,"content":"没有回复"}
        ]})
    );
    failure(plan(&tmp).args(["--apply", "--confirm", digest]));
    assert_eq!(fs::read(dest).unwrap(), bytes);
    assert_eq!(fs::read(src).unwrap(), before);
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 2);
}

#[test]
fn cannot_switch_output_or_snapshot_after_preview_or_create_executable_history() {
    let tmp = fixture();
    let preview = success(&mut plan(&tmp));
    let digest = preview["confirmation"].as_str().unwrap();
    let confirm = ["--apply", "--confirm", digest];
    failure(command(tmp.path(), BACKUP, GROUP, "other.json").args(confirm));
    failure(&mut command(tmp.path(), BACKUP, &id(), OUTPUT));
    failure(&mut command(tmp.path(), BACKUP, "bad", OUTPUT));
    failure(&mut command(tmp.path(), BACKUP, GROUP, "group.txt"));
    for opts in [
        vec!["--target", "target.sqlite"],
        vec!["--source", "desktop-v2"],
        vec!["--session", GROUP],
        vec!["--archive-engine", "codex"],
        vec!["--group", GROUP],
        vec!["--apply"],
        vec!["--confirm", digest],
        vec!["--apply", "--apply", "--confirm", digest],
        vec!["--apply", "--confirm", "invalid"],
    ] {
        failure(plan(&tmp).args(opts));
    }
    let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
    db.execute("UPDATE kv_state SET value=json_set(value,'$[0].name','hidden-new') WHERE key='space_groups'",[]).unwrap();
    drop(db);
    failure(plan(&tmp).args(confirm));
    assert_ne!(success(&mut plan(&tmp))["confirmation"], digest);
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
}

#[test]
fn damaged_conflicting_missing_and_excess_evidence_fails_closed() {
    for sql in [
        "DELETE FROM events WHERE seq=3",
        "UPDATE events SET timestamp=timestamp-1 WHERE seq=3",
        "UPDATE events SET session_id='wrong' WHERE seq=3",
        "UPDATE events SET payload=json_set(payload,'$.payload.message.senderName','wrong') WHERE seq=3",
        "UPDATE events SET payload=json_set(payload,'$.payload.message.content','wrong') WHERE seq=3",
        "UPDATE events SET payload=json_set(payload,'$.payload.message.sessionId','wrong') WHERE seq=3",
        "UPDATE events SET payload=json_set(payload,'$.payload.groupId','wrong') WHERE seq=3",
        "UPDATE events SET payload=json_set(payload,'$.seq',0) WHERE seq=3",
        "UPDATE events SET payload='bad' WHERE seq=3",
        "INSERT INTO events(timestamp,payload) SELECT timestamp,payload FROM events WHERE seq=3",
        "UPDATE kv_state SET value=json_insert(value,'$[#]',json_extract(value,'$[0]')) WHERE key='space_groups'",
        "UPDATE kv_state SET value='invalid' WHERE key='space_groups'",
        "UPDATE kv_state SET value=json_set(value,'$[0].messages',json('[]')) WHERE key='space_groups'",
        "UPDATE kv_state SET value=json_remove(value,'$[0].messages[0].sessionId') WHERE key='space_groups'",
        "UPDATE events SET payload=json_remove(payload,'$.payload.message.turnId') WHERE timestamp=30",
        "UPDATE kv_state SET value=json_set(value,'$[0].updatedAt',1) WHERE key='space_groups'",
        "UPDATE kv_state SET value=json_set(value,'$[0].messages[1].id',json_extract(value,'$[0].messages[0].id')) WHERE key='space_groups'",
        "DROP TABLE sessions",
        "CREATE VIEW a AS SELECT 1",
    ] {
        let tmp = fixture();
        let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
        db.execute_batch(sql).unwrap();
        drop(db);
        failure(&mut plan(&tmp));
        assert!(!tmp.path().join(OUTPUT).exists());
    }
}

#[test]
fn rejects_invalid_or_sensitive_text_even_if_the_journal_agrees() {
    for (i, field, value) in [
        (0, "senderName", json!("hidden\u{1b}")),
        (0, "senderName", json!("测".repeat(86))),
        (0, "senderName", json!("sk-proj-hidden")),
        (0, "senderKind", json!("system")),
        (0, "content", json!("Bearer hidden")),
        (0, "content", json!("\u{202e}hidden")),
        (0, "content", json!("a".repeat(32001))),
        (0, "id", json!("invalid")),
        (0, "timestamp", json!(0)),
        (0, "reasoning", json!("hidden")),
        (0, "sessionId", json!(id())),
        (2, "content", json!("a".repeat((128 << 10) + 1))),
        (2, "turnId", Value::Null),
        (2, "senderId", json!("user")),
    ] {
        let tmp = fixture();
        let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
        db.execute(
            "UPDATE kv_state SET value=json_set(value,?1,json(?2)) WHERE key='space_groups'",
            params![format!("$[0].messages[{i}].{field}"), value.to_string()],
        )
        .unwrap();
        db.execute(
            "UPDATE events SET payload=json_set(payload,?1,json(?2)) WHERE timestamp=?3",
            params![
                format!("$.payload.message.{field}"),
                value.to_string(),
                i + 30
            ],
        )
        .unwrap();
        drop(db);
        failure(&mut plan(&tmp));
    }
}

#[test]
fn rejects_links_sidecars_and_oversized_backups_before_export() {
    let tmp = fixture();
    let dir = tmp.path();
    let src = dir.join(BACKUP);
    for suffix in ["-wal", "-journal", "-shm"] {
        let sidecar = dir.join(format!("{BACKUP}{suffix}"));
        fs::write(&sidecar, []).unwrap();
        failure(&mut plan(&tmp));
        fs::remove_file(sidecar).unwrap();
    }
    let dangling = dir.join(format!("{BACKUP}-wal"));
    symlink(dir.join("missing"), &dangling).unwrap();
    failure(&mut plan(&tmp));
    fs::remove_file(dangling).unwrap();
    symlink(&src, dir.join("link")).unwrap();
    failure(&mut command(dir, "link", GROUP, OUTPUT));
    symlink(dir.join("missing"), dir.join("link.json")).unwrap();
    failure(&mut command(dir, BACKUP, GROUP, "link.json"));
    fs::hard_link(&src, dir.join("second")).unwrap();
    failure(&mut plan(&tmp));
    fs::remove_file(dir.join("second")).unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(&src)
        .unwrap()
        .set_len((512 << 20) + 1)
        .unwrap();
    failure(&mut plan(&tmp));
    assert!(!dir.join(OUTPUT).exists());
}

#[test]
fn limits_apply_to_the_snapshot_before_any_output_is_created() {
    let tmp = fixture();
    let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
    let raw: String = db
        .query_row(
            "SELECT value FROM kv_state WHERE key='space_groups'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    // Valid JSON with insignificant trailing whitespace still counts towards the byte limit.
    db.execute(
        "UPDATE kv_state SET value=?1 WHERE key='space_groups'",
        [format!("{raw}{}", " ".repeat(16 << 20))],
    )
    .unwrap();
    drop(db);
    failure(&mut plan(&tmp));
    assert!(!tmp.path().join(OUTPUT).exists());
}

#[test]
fn maximum_message_count_is_inclusive() {
    let tmp = fixture();
    let mut db = Connection::open(tmp.path().join(BACKUP)).unwrap();
    let raw: String = db
        .query_row(
            "SELECT value FROM kv_state WHERE key='space_groups'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let mut groups: Value = serde_json::from_str(&raw).unwrap();
    let template = groups[0]["messages"][0].clone();
    for limit in [5000, 5001] {
        let messages = groups[0]["messages"].as_array_mut().unwrap();
        let tx = db.transaction().unwrap();
        while messages.len() < limit {
            let mut next = template.clone();
            next["id"] = json!(id());
            let event = json!({"seq":1,"timestamp":20,"payload":{"event":"group_message_added",
                "groupId":GROUP,"message":next}});
            tx.execute(
                "INSERT INTO events(timestamp,session_id,payload) VALUES(20,NULL,?1)",
                [event.to_string()],
            )
            .unwrap();
            messages.push(next);
        }
        tx.execute(
            "UPDATE kv_state SET value=?1 WHERE key='space_groups'",
            [groups.to_string()],
        )
        .unwrap();
        tx.commit().unwrap();
        if limit == 5000 {
            assert_eq!(success(&mut plan(&tmp))["messages"], 5000);
        } else {
            failure(&mut plan(&tmp));
        }
    }
    assert!(!tmp.path().join(OUTPUT).exists());
}

fn private_host(tmp: &TempDir) {
    let dir = tmp.path();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(
        dir.join("host.json"),
        r#"{"users":[{"id":"owner","name":"Local","key":"CHAT_OWNER"}],"projects":[{"id":"VO","name":"Local project","members":[{"id":"owner","role":"admin"}],"runnerKey":"CHAT_NODE"}]}"#,
    )
    .unwrap();
    let dest = Connection::open(dir.join("personal.sqlite")).unwrap();
    dest.execute_batch(include_str!("../../local-host/src/schema.sql"))
        .unwrap();
    dest.execute_batch("INSERT INTO agents VALUES('VO','steward','管家','项目协调','codex'); PRAGMA journal_mode=WAL;").unwrap();
    drop(dest);
    for name in ["host.json", "personal.sqlite", BACKUP] {
        fs::set_permissions(dir.join(name), fs::Permissions::from_mode(0o600)).unwrap();
    }
}

fn archive(tmp: &TempDir) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    cmd.current_dir(tmp.path()).env_clear().args([
        "archive-desktop",
        "--backup",
        BACKUP,
        "--group",
        GROUP,
        "--target",
        "personal.sqlite",
        "--config",
        "host.json",
        "--project",
        "VO",
        "--owner",
        "owner",
        "--title",
        "hidden-local-title",
    ]);
    cmd
}

#[test]
fn library_import_preserves_group_order_and_keeps_execution_state_untouched() {
    let tmp = fixture();
    private_host(&tmp);
    let src = tmp.path().join(BACKUP);
    let output = tmp.path().join("personal.sqlite");
    let old = fs::read(&src).unwrap();
    let pristine = fs::read(&output).unwrap();
    let plan = success(&mut archive(&tmp));
    assert_eq!(plan["documents"], 1);
    assert_eq!(plan["groups"], 1);
    assert_eq!(plan["messages"], 6);
    assert_eq!(plan["applied"], false);
    assert_eq!(fs::read(&output).unwrap(), pristine);
    let proof = plan["confirmation"].as_str().unwrap();
    failure(archive(&tmp).args(["--apply", "--confirm", "not-reviewed"]));
    assert_eq!(fs::read(&output).unwrap(), pristine);
    let applied = success(archive(&tmp).args(["--apply", "--confirm", proof]));
    assert_eq!(applied["applied"], true);
    assert_eq!(fs::read(&src).unwrap(), old);

    let db = Connection::open(&output).unwrap();
    let id:String=db.query_one("SELECT id FROM vo_library WHERE project='VO' AND owner='owner' AND title='hidden-local-title' AND count=6 AND updated=18 AND kind='group'",[],|r|r.get(0)).unwrap();
    assert_ne!(id, GROUP);
    assert!(Uuid::parse_str(&id).is_ok());
    let mut stmt=db.prepare("SELECT seq,sender,sender_index,text,bytes FROM vo_library_entries WHERE archive=?1 ORDER BY seq").unwrap();
    let result = stmt
        .query_map([&id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    assert_eq!(result.len(), 6);
    for (n, (seq, label, sender, text, size)) in result.iter().enumerate() {
        assert_eq!(*seq, n as i64 + 1);
        assert_eq!(*sender, [1, 1, 2, 3, 2, 1][n]);
        assert_eq!(label, if *sender == 1 { "你" } else { NAME });
        assert_eq!(*size, text.len() as i64);
    }
    assert_eq!(result[3].3, "答复二\n文本");
    assert_eq!(result.last().unwrap().3, "没有回复");
    for table in ["sessions", "turns", "members", "nodes", "receipts"] {
        let count: i64 = db
            .query_one(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }
    assert_eq!(
        db.query_one("SELECT count(*) FROM agents", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    drop(stmt);
    drop(db);
    failure(&mut archive(&tmp));
    failure(archive(&tmp).args(["--apply", "--confirm", proof]));
    let bytes = fs::read(&output).unwrap();
    for omitted in [
        GROUP,
        HIDDEN,
        "hidden-title",
        "hidden-color",
        "hidden-do-not-parse",
        "hidden-never-parse-this",
    ] {
        assert!(
            !bytes
                .windows(omitted.len())
                .any(|w| w == omitted.as_bytes())
        );
    }
}

#[test]
fn library_rejects_stale_evidence_permissions_and_project_changes_before_writing() {
    let tmp = fixture();
    private_host(&tmp);
    let plan = success(&mut archive(&tmp));
    let digest = plan["confirmation"].as_str().unwrap();
    let src = tmp.path().join(BACKUP);
    let cfg = tmp.path().join("host.json");
    let output = tmp.path().join("personal.sqlite");
    let pristine = fs::read(&output).unwrap();
    let config = fs::read_to_string(&cfg).unwrap();
    fs::write(&cfg, config.replace("Local project", "Another")).unwrap();
    failure(archive(&tmp).args(["--apply", "--confirm", digest]));
    fs::write(
        &cfg,
        config.replace(r#""role":"admin""#, r#""role":"viewer""#),
    )
    .unwrap();
    failure(&mut archive(&tmp));
    fs::write(&cfg, &config).unwrap();
    for file in [&src, &cfg, &output] {
        fs::set_permissions(file, fs::Permissions::from_mode(0o644)).unwrap();
        failure(&mut archive(&tmp));
        fs::set_permissions(file, fs::Permissions::from_mode(0o600)).unwrap();
    }
    let journal = tmp.path().join("personal.sqlite-wal");
    fs::write(&journal, b"").unwrap();
    failure(&mut archive(&tmp));
    fs::remove_file(journal).unwrap();
    let plan = success(&mut archive(&tmp));
    let digest = plan["confirmation"].as_str().unwrap();
    let db = Connection::open(&src).unwrap();
    db.execute(
        "UPDATE kv_state SET value=json_set(value,'$[0].updatedAt',20) WHERE key='space_groups'",
        [],
    )
    .unwrap();
    drop(db);
    failure(archive(&tmp).args(["--apply", "--confirm", digest]));
    let db = Connection::open(&src).unwrap();
    db.execute("DELETE FROM events WHERE seq=3", []).unwrap();
    drop(db);
    failure(&mut archive(&tmp));
    assert_eq!(fs::read(&output).unwrap(), pristine);
}

fn batch(tmp: &TempDir) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    cmd.current_dir(tmp.path()).env_clear().args([
        "archive-desktop",
        "--backup",
        BACKUP,
        "--batch",
        "selection.json",
        "--target",
        "personal.sqlite",
        "--config",
        "host.json",
        "--project",
        "VO",
        "--owner",
        "owner",
    ]);
    cmd
}

fn manifest(tmp: &TempDir, entries: &Value) {
    let path = tmp.path().join("selection.json");
    fs::write(&path, serde_json::to_vec(entries).unwrap()).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
}

fn two_groups(tmp: &TempDir) -> Value {
    let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
    let groups: String = db
        .query_one(
            "SELECT value FROM kv_state WHERE key='space_groups'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let groups: Value = serde_json::from_str(&groups).unwrap();
    let other = &groups[1];
    let event = json!({"seq":42,"timestamp":31,"payload":{"event":"group_message_added",
        "groupId":other["id"],"message":other["messages"][0]}});
    db.execute(
        "INSERT INTO events(timestamp,session_id,payload) VALUES (31,NULL,?1)",
        [event.to_string()],
    )
    .unwrap();
    json!([
        {"kind":"group","id":GROUP,"title":"hidden-first"},
        {"kind":"group","id":other["id"],"title":"hidden-second"}
    ])
}

#[test]
fn batch_requires_a_reviewed_private_and_unambiguous_selection() {
    let tmp = fixture();
    private_host(&tmp);
    let manifest_file = tmp.path().join("selection.json");
    let selection = two_groups(&tmp);
    let first = &selection[0];
    let second = &selection[1];
    for bad in [
        json!([]),
        json!([first, first]),
        json!([first,{"kind":"group","id":second["id"],"title":"hidden","extra":true}]),
        json!([{"kind":"group","id":GROUP,"title":"\u{202e}hidden"}]),
        json!(vec![first; 33]),
    ] {
        manifest(&tmp, &bad);
        failure(&mut batch(&tmp));
    }
    fs::write(&manifest_file, vec![b' '; 65537]).unwrap();
    failure(&mut batch(&tmp));
    manifest(&tmp, &selection);
    fs::set_permissions(&manifest_file, fs::Permissions::from_mode(0o644)).unwrap();
    failure(&mut batch(&tmp));
    manifest(&tmp, &selection);
    failure(batch(&tmp).args(["--group", GROUP]));
    let preview = success(&mut batch(&tmp));
    assert_eq!(preview["documents"], 2);
    assert_eq!(preview["groups"], 2);
    assert_eq!(preview["messages"], 7);
    let proof = preview["confirmation"].as_str().unwrap();
    manifest(&tmp, &json!([second, first]));
    failure(batch(&tmp).args(["--apply", "--confirm", proof]));
    manifest(&tmp, &selection);
    let applied = success(batch(&tmp).args(["--apply", "--confirm", proof]));
    assert_eq!(applied["applied"], true);
    failure(&mut batch(&tmp));
    failure(&mut archive(&tmp));
    let db = Connection::open(tmp.path().join("personal.sqlite")).unwrap();
    assert_eq!(
        db.query_one("SELECT count(*) FROM vo_library", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        2
    );
    assert_eq!(
        db.query_one("SELECT count(*) FROM vo_library_entries", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        7
    );
}

#[test]
fn batch_rolls_back_document_and_entries_on_second_insert_failure() {
    let tmp = fixture();
    private_host(&tmp);
    let mut selection = two_groups(&tmp);
    selection[1]["title"] = selection[0]["title"].clone();
    manifest(&tmp, &selection);
    let path = tmp.path().join("personal.sqlite");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(include_str!("../src/library.sql"))
        .unwrap();
    db.execute_batch("CREATE UNIQUE INDEX simulate_write_error ON vo_library(title)")
        .unwrap();
    drop(db);
    let plan = success(&mut batch(&tmp));
    failure(batch(&tmp).args([
        "--apply",
        "--confirm",
        plan["confirmation"].as_str().unwrap(),
    ]));
    let db = Connection::open(&path).unwrap();
    for table in ["vo_library", "vo_library_entries", "turns"] {
        assert_eq!(
            db.query_one(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}

#[test]
fn batch_validates_evidence_within_each_selected_group() {
    for invalid in [
        "UPDATE events SET payload=json_set(payload,'$.payload.groupId',
         (SELECT json_extract(value,'$[0].id') FROM kv_state WHERE key='space_groups'))
         WHERE json_extract(payload,'$.seq')=42",
        "UPDATE kv_state SET value=json_insert(value,'$[#]',json_extract(value,'$[1]'))
         WHERE key='space_groups'",
        "INSERT INTO events(timestamp,payload) SELECT timestamp,payload FROM events
         WHERE json_extract(payload,'$.seq')=42",
        "DELETE FROM events WHERE json_extract(payload,'$.seq')=42",
        "UPDATE kv_state SET value=json_remove(value,'$[1]') WHERE key='space_groups'",
    ] {
        let tmp = fixture();
        private_host(&tmp);
        let selection = two_groups(&tmp);
        manifest(&tmp, &selection);
        let db = Connection::open(tmp.path().join(BACKUP)).unwrap();
        // Identical message IDs in two independent snapshots must not cross-match.
        db.execute_batch(
            "UPDATE kv_state SET value=json_set(value,'$[1].messages[0].id',
         json_extract(value,'$[0].messages[0].id')) WHERE key='space_groups';
         UPDATE events SET payload=json_set(payload,'$.payload.message.id',
         (SELECT json_extract(value,'$[0].messages[0].id') FROM kv_state WHERE key='space_groups'))
         WHERE json_extract(payload,'$.seq')=42;",
        )
        .unwrap();
        assert_eq!(success(&mut batch(&tmp))["messages"], 7);
        db.execute_batch(invalid).unwrap();
        failure(&mut batch(&tmp));
    }
}
