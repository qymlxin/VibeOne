use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command};
use tempfile::TempDir;

const OLD: &str = "backup?# old.sqlite";
const NEW: &str = "personal.sqlite";
const CONFIG: &str = "personal.json";
const PRIVATE: &str = r#"{"users":[{"id":"alice","name":"Alice","key":"KEY"}],"projects":[{"id":"VO","name":"Private","members":[{"id":"alice","role":"admin"}]}]}"#;
const ARGS: [&str; 12] = [
    "--backup",
    OLD,
    "--session",
    "selected",
    "--target",
    NEW,
    "--config",
    CONFIG,
    "--owner",
    "alice",
    "--project",
    "VO",
];

fn fixture() -> TempDir {
    let d = TempDir::new().unwrap();
    fs::write(d.path().join(CONFIG), PRIVATE).unwrap();
    let old = Connection::open(d.path().join(OLD)).unwrap();
    old.execute_batch(include_str!("legacy.sql")).unwrap();
    old.execute_batch(
        "INSERT INTO workspaces(id,path,name) VALUES ('old','/private-source','hidden');",
    )
    .unwrap();
    let snapshot = json!({
     "id":"selected","workspace":"/private-source","provider":"codex","status":"idle",
     "historySequence":4,"runs":[{
      "id":"run-1","text":"visible question","createdAt":1720000000001i64,"startedAt":1720000000002i64,
      "finishedAt":1720000000005i64,"status":"completed","key":"private-idempotency","files":[],"attachmentIds":[],"attachments":[],
     }],"queue":[],"messages":[{"text":"private-cache"}],"approvals":[],
     "profile":{"key":"private-profile"},"agentState":{"upstreamSessionId":"private-context"}
    });
    old.execute("INSERT INTO sessions(id,workspace_path,revision,snapshot) VALUES('selected','/private-source',7,?1)",[snapshot.to_string()]).unwrap();
    old.execute(
        "INSERT INTO conversation_history_state VALUES('selected',?1)",
        [json!({"complete":true,"warnings":[]}).to_string()],
    )
    .unwrap();
    for (i, (kind, role, text)) in [
        ("message", "user", "visible question"),
        ("message", "thought", "private-thought"),
        ("tool", "", "private-tool"),
        ("message", "assistant", "visible answer"),
    ]
    .iter()
    .enumerate()
    {
        let order = i as i64 + 1;
        let id = format!("record-{i}");
        let row = json!({"id":id,"role":role,"runId":"run-1","text":text,"historyOrder":order,"historyRevision":7,"pending":false});
        old.execute(
            "INSERT INTO conversation_records VALUES('selected',?1,7,?2,?3,?4,'run-1',0,?5)",
            params![order, kind, id, role, row.to_string()],
        )
        .unwrap();
    }
    let new = Connection::open(d.path().join(NEW)).unwrap();
    new.execute_batch(include_str!("../../local-host/src/schema.sql"))
        .unwrap();
    new.execute_batch("INSERT INTO agents VALUES ('VO','steward','管家','项目协调','codex'); PRAGMA journal_mode=WAL;").unwrap();
    d
}

fn run(dir: &Path, archive: bool, confirm: Option<&str>, success: bool) -> Value {
    let mut command = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    command.current_dir(dir).env_clear();
    if archive {
        command.args(ARGS).args(["--title", "Imported"]);
    } else {
        command.args([
            "--backup",
            OLD,
            "--session",
            "selected",
            "--export",
            "transcript.json",
        ]);
    }
    if let Some(receipt) = confirm {
        command.args(["--apply", "--confirm", receipt]);
    }
    let out = command.output().unwrap();
    assert_eq!(
        out.status.success(),
        success,
        "unexpected result: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    for bytes in [&out.stdout, &out.stderr] {
        let data = String::from_utf8_lossy(bytes);
        for secret in ["private-", "visible", "selected", "alice", "backup?#"] {
            assert!(!data.contains(secret));
        }
    }
    if success {
        serde_json::from_slice(&out.stdout).unwrap()
    } else {
        Value::Null
    }
}
fn preview(d: &Path, archive: bool) -> String {
    let result = run(d, archive, None, true);
    assert_eq!(result["messages"], 2);
    assert_eq!(result["omitted"], 2);
    assert_eq!(result["applied"], false);
    result["confirmation"].as_str().unwrap().to_owned()
}
fn change(d: &Path, sql: &str) {
    Connection::open(d.join(OLD))
        .unwrap()
        .execute_batch(sql)
        .unwrap();
}
fn archive_count(d: &Path) -> i64 {
    Connection::open(d.join(NEW))
        .unwrap()
        .query_row("SELECT count(*) FROM sessions", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn explicit_confirmation_and_one_time_archive() {
    let d = fixture();
    let dir = d.path();
    let before = fs::read(dir.join(OLD)).unwrap();
    let target = fs::read(dir.join(NEW)).unwrap();
    let receipt = preview(dir, true);
    run(dir, true, Some("wrong"), false);
    assert_eq!(target, fs::read(dir.join(NEW)).unwrap());
    assert_eq!(fs::read_dir(dir).unwrap().count(), 3);
    let report = run(dir, true, Some(&receipt), true);
    assert_eq!(report["turns"], 1);
    assert_eq!(report["applied"], true);
    run(dir, true, Some(&receipt), false);
    assert_eq!(before, fs::read(dir.join(OLD)).unwrap());
    assert_eq!(archive_count(dir), 1);
    let db = Connection::open(dir.join(NEW)).unwrap();
    let valid: bool = db
        .query_row(
            "SELECT EXISTS(
 SELECT 1 FROM sessions s JOIN members m ON s.id=m.session AND s.project=m.project
 JOIN turns t ON s.id=t.session AND m.agent=t.agent
 JOIN agents a ON a.id=t.agent AND a.project=t.project
 WHERE s.archived AND s.paused AND s.project='VO' AND s.title='Imported' AND s.count=1
 AND t.text='visible question' AND t.answer='visible answer' AND t.status='succeeded'
 AND t.agent!='steward' AND a.engine='codex' AND t.created=1720000000001 AND t.updated=1720000000005
 AND t.author='旧版用户（身份未核验）' AND t.lease IS NULL AND t.steps='[]'
 AND m.instance IS NULL AND m.context IS NULL)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(valid);
    drop(db);
    let output = fs::read(dir.join(NEW)).unwrap();
    assert!(!output.windows(8).any(|w| w == b"private-"));
}

#[test]
fn changed_data_requires_fresh_confirmation() {
    let d = fixture();
    let dir = d.path();
    let receipt = preview(dir, true);
    change(
        dir,
        "UPDATE conversation_records SET snapshot=json_set(snapshot,'$.text','new') WHERE role='assistant'",
    );
    run(dir, true, Some(&receipt), false);
    assert_ne!(receipt, preview(dir, true));
    assert_eq!(archive_count(dir), 0);
}

#[test]
fn verified_export_never_guesses_a_pair() {
    let d = fixture();
    let dir = d.path();
    change(
        dir,
        "UPDATE sessions SET snapshot=json_set(snapshot,'$.runs[0].text','different')",
    );
    run(dir, true, None, false);
    let receipt = preview(dir, false);
    let path = dir.join("transcript.json");
    assert!(!path.exists());
    let result = run(dir, false, Some(&receipt), true);
    let text = fs::read_to_string(&path).unwrap();
    let hash = Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    assert_eq!(result["fileSha256"], hash);
    assert!(
        text.contains("visible answer") && !text.contains("private-") && !text.contains("run-1")
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        assert_eq!(fs::metadata(path).unwrap().mode() & 0o777, 0o600);
    }
    run(dir, false, Some(&receipt), false);
    assert_eq!(archive_count(dir), 0);
}

#[test]
fn refuses_partial_pending_group_and_sensitive_sources() {
    for sql in [
        "UPDATE conversation_history_state SET state='{\"complete\":false}'",
        "UPDATE conversation_history_state SET state='{\"complete\":true,\"warnings\":[\"incomplete\"]}'",
        "DELETE FROM conversation_records WHERE history_order=3",
        "UPDATE conversation_records SET pending=1 WHERE history_order=1",
        "UPDATE conversation_records SET snapshot=json_set(snapshot,'$.reconstructedFromRun',json('true')) WHERE role='user'",
        "UPDATE conversation_records SET snapshot=json_set(snapshot,'$.runId','other') WHERE role='assistant'",
        "INSERT INTO catalog(kind,id,value) VALUES('space-thread','team','{\"bindings\":{\"agent\":\"selected\"}}')",
        "UPDATE sessions SET snapshot=json_set(snapshot,'$.runs[0].files',json('[\"private\"]'))",
        "UPDATE conversation_records SET snapshot=json_set(snapshot,'$.text','OPENAI_API_KEY=dummy') WHERE role='assistant'",
    ] {
        let d = fixture();
        change(d.path(), sql);
        run(d.path(), true, None, false);
        run(d.path(), false, None, false);
        assert_eq!(archive_count(d.path()), 0);
    }
}

#[test]
fn rejects_shared_project_sidecars_and_incompatible_target() {
    let d = fixture();
    let dir = d.path();
    let receipt = preview(dir, true);
    fs::write(
        dir.join(CONFIG),
        PRIVATE.replace(
            "\"members\":[",
            "\"members\":[{\"id\":\"guest\",\"role\":\"viewer\"},",
        ),
    )
    .unwrap();
    run(dir, true, Some(&receipt), false);
    fs::write(dir.join(CONFIG), PRIVATE).unwrap();
    let sidecar = dir.join(format!("{OLD}-wal"));
    fs::write(&sidecar, b"").unwrap();
    run(dir, true, Some(&receipt), false);
    fs::remove_file(sidecar).unwrap();
    let db = Connection::open(dir.join(NEW)).unwrap();
    db.execute_batch("PRAGMA user_version=2").unwrap();
    drop(db);
    run(dir, true, Some(&receipt), false);
    assert_eq!(archive_count(dir), 0);
}

#[test]
fn failed_write_rolls_back_all_new_rows() {
    let d = fixture();
    let dir = d.path();
    let db = Connection::open(dir.join(NEW)).unwrap();
    db.execute_batch(
        "CREATE UNIQUE INDEX reject_duplicate ON turns((1));
 INSERT INTO sessions(project,id,title,updated) VALUES ('VO','other','prior',0);
 INSERT INTO members(project,session,agent,position) VALUES ('VO','other','steward',0);
 INSERT INTO turns(project,session,id,seq,agent,author,text,status,created,updated)
 VALUES('VO','other','existing',1,'steward','local','prior','cancelled',0,0);",
    )
    .unwrap();
    drop(db);
    let receipt = preview(dir, true);
    run(dir, true, Some(&receipt), false);
    assert_eq!(archive_count(dir), 1);
    let db = Connection::open(dir.join(NEW)).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM agents", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[test]
fn replacement_at_same_path_needs_new_review() {
    let d = fixture();
    let dir = d.path();
    let receipt = preview(dir, true);
    fs::rename(dir.join(NEW), dir.join("first.sqlite")).unwrap();
    fs::copy(dir.join("first.sqlite"), dir.join(NEW)).unwrap();
    run(dir, true, Some(&receipt), false);
    assert_eq!(archive_count(dir), 0);
}
