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
