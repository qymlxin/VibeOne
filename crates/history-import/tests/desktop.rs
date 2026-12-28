//! Synthetic 2820a8a desktop snapshots. The original indexed schema has a
//! separate fixture and assertions in import.rs.
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::{fs, path::Path, process::Command};
use tempfile::TempDir;

const ID: &str = "14ef98d0-04fc-4bfc-b9ff-f6dc479777a9";
const DB: &str = "desktop.sqlite";
const TARGET: &str = "chat.sqlite";
const TURN_IDS: [&str; 2] = [
    "64339f06-248c-4c86-921d-8ed73309f7da",
    "45f4eaa7-ee20-4d47-97e1-d7259e4d7ac2",
];

fn fixture() -> TempDir {
    let tmp = TempDir::new().unwrap();
    let path = tmp.path();
    fs::write(path.join("host.json"), r#"{"users":[{"id":"owner","name":"Local","key":"CHAT_OWNER"}],"projects":[{"id":"VO","name":"Personal","members":[{"id":"owner","role":"admin"}],"runnerKey":"CHAT_NODE"}]}"#).unwrap();
    let new = Connection::open(path.join(TARGET)).unwrap();
    new.execute_batch(include_str!("../../local-host/src/schema.sql"))
        .unwrap();
    new.execute_batch("INSERT INTO agents VALUES ('VO','steward','管家','项目协调','codex');")
        .unwrap();
    let db = Connection::open(path.join(DB)).unwrap();
    db.execute_batch(include_str!("desktop.sql")).unwrap();
    db.execute_batch("INSERT INTO workspaces VALUES ('example','/hidden-example','hidden-project',1);
      INSERT INTO kv_state VALUES ('space_agents','[{\"sessionId\":\"steward-session\"}]');
      INSERT INTO kv_state VALUES ('space_groups','[{\"masterSessionId\":null,\"messages\":[{\"sessionId\":null}]}]');
      INSERT INTO kv_state VALUES ('profiles','hidden-never-parse-this');
      INSERT INTO sessions VALUES ('other','/other','hidden-other','running',3,'{}');").unwrap();
    let mut turns = Vec::new();
    for (index, id) in TURN_IDS.iter().enumerate() {
        let start = index as i64 * 20 + 10;
        let end = start + 5;
        let question = format!("第{}问", index + 1);
        let answer = format!("答复 {}\n第二行", index + 1);
        let usage = json!({"durationMs":5,"inputTokens":12,"outputTokens":34,"toolCalls":0});
        turns.push(json!({
            "id":id,"sessionId":ID,"userMessage":question,"attachments":[],"status":"idle",
            "startedAt":start,"endedAt":end,"assistantMessage":answer,"usage":usage,"error":null,
            "steps":[{"id":"r","kind":"reasoning","title":"hidden-title","content":"hidden-thought","durationMs":1,"finished":true}],
            "changedFiles":[{"path":"hidden-name","status":"M","additions":1,"deletions":0,"diff":"hidden-patch"}]
        }));
        for (seq, at, body) in [
            (
                1,
                start,
                json!({"event":"turn_started","sessionId":ID,"turnId":id,"startedAt":start,"userMessage":question}),
            ),
            (
                2,
                start + 1,
                json!({"event":"step_upserted","sessionId":ID,"turnId":id,"step":{"input":"hidden-body"}}),
            ),
            (
                4,
                end,
                json!({"event":"turn_completed","sessionId":ID,"turnId":id,"endedAt":end,"status":"idle","assistantMessage":answer,"usage":usage,"error":null}),
            ),
        ] {
            // The runtime counter can restart and skip deltas. SQL insertion order is stable.
            let value = json!({"timestamp":at,"seq":seq,"payload":body});
            db.execute(
                "INSERT INTO events(timestamp,session_id,payload) VALUES (?1,?2,?3)",
                params![at, ID, value.to_string()],
            )
            .unwrap();
        }
    }
    let value = json!({
        "id":ID,"title":"hidden-title","workspacePath":"/hidden-example",
        "projectId":"hidden-project","profileId":"builtin-codex-acp","model":null,
        "loopPlugin":"builtin.loop.acp","pinned":true,"archived":false,"status":"idle",
        "avatarColor":"#fff","avatarShape":"circle","queuePaused":false,"queuedMessages":[],
        "artifacts":[{"id":"hidden-artifact","sessionId":ID,"turnId":null,"title":"hidden-title","path":null,"language":"text","content":"hidden-blob","createdAt":36}],
        "createdAt":1,"updatedAt":37,"turns":turns
    });
    db.execute(
        "INSERT INTO sessions VALUES (?1,'/hidden-example','hidden-title','idle',37,?2)",
        params![ID, value.to_string()],
    )
    .unwrap();
    tmp
}

fn archive(path: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    cmd.current_dir(path).env_clear().args([
        "--source",
        "desktop-v2",
        "--backup",
        DB,
        "--session",
        ID,
        "--target",
        TARGET,
        "--config",
        "host.json",
        "--owner",
        "owner",
        "--project",
        "VO",
        "--title",
        "Recovered",
    ]);
    cmd
}
fn export(path: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    cmd.current_dir(path).env_clear().args([
        "--source",
        "desktop-v2",
        "--backup",
        DB,
        "--session",
        ID,
        "--export",
        "history.json",
    ]);
    cmd
}
fn run(cmd: &mut Command, confirm: Option<&str>, success: bool) -> Value {
    if let Some(value) = confirm {
        cmd.args(["--apply", "--confirm", value]);
    }
    let output = cmd.output().unwrap();
    for body in [&output.stdout, &output.stderr] {
        let public = String::from_utf8_lossy(body);
        for secret in ["hidden-", ID, "答复", "Recovered", "builtin-", "/private/"] {
            assert!(!public.contains(secret));
        }
    }
    assert_eq!(
        output.status.success(),
        success,
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    if success {
        serde_json::from_slice(&output.stdout).unwrap()
    } else {
        Value::Null
    }
}
fn change(path: &Path, sql: &str) {
    Connection::open(path.join(DB))
        .unwrap()
        .execute_batch(sql)
        .unwrap();
}

#[test]
fn desktop_copy_is_immutable_and_future_engine_requires_consent() {
    let tmp = fixture();
    let path = tmp.path();
    let source = fs::read(path.join(DB)).unwrap();
    let before = fs::read(path.join(TARGET)).unwrap();
    let preview = run(
        archive(path).args(["--archive-engine", "claude"]),
        None,
        true,
    );
    assert_eq!(preview["source"], "desktop-v2");
    assert_eq!(preview["historicalEngineVerified"], false);
    assert_eq!(preview["archiveEngine"], "claude");
    assert_eq!(preview["turns"], 2);
    assert_eq!(preview["messages"], 4);
    assert_eq!(preview["omitted"], 5);
    let confirm = preview["confirmation"].as_str().unwrap();
    run(
        archive(path).args(["--archive-engine", "codex"]),
        Some(confirm),
        false,
    );
    assert_eq!(fs::read(path.join(TARGET)).unwrap(), before);
    run(
        archive(path).args(["--archive-engine", "claude"]),
        Some(confirm),
        true,
    );
    assert_eq!(fs::read(path.join(DB)).unwrap(), source);
    let target = Connection::open(path.join(TARGET)).unwrap();
    let valid:bool=target.query_row(
        "SELECT (SELECT count(*) FROM sessions WHERE archived=1 AND paused=1 AND count=2)=1
        AND (SELECT count(*) FROM agents WHERE name LIKE '%历史引擎未核验%' AND engine='claude')=1
        AND (SELECT count(*) FROM members WHERE context IS NULL AND instance IS NULL)=1
        AND (SELECT count(*) FROM turns WHERE status='succeeded' AND steps='[]' AND author LIKE '%未核验%' AND lease IS NULL)=2
        AND EXISTS(SELECT 1 FROM turns WHERE seq=2 AND created=30 AND updated=35 AND text='第2问' AND answer='答复 2
第二行')
        AND (SELECT count(*) FROM vo_legacy_archives)=1",[],|r|r.get(0)).unwrap();
    assert!(valid);
    drop(target);
    let body = fs::read(path.join(TARGET)).unwrap();
    for omitted in ["hidden-", "builtin-", "loop.acp", ID] {
        assert!(!String::from_utf8_lossy(&body).contains(omitted));
    }
    fs::rename(path.join(DB), path.join("other")).unwrap();
    fs::copy(path.join("other"), path.join(DB)).unwrap();
    run(
        archive(path).args(["--archive-engine", "codex"]),
        None,
        false,
    );
}

#[test]
fn desktop_export_includes_only_terminal_public_messages() {
    let tmp = fixture();
    let path = tmp.path();
    let preview = run(&mut export(path), None, true);
    assert!(!path.join("history.json").exists());
    run(&mut export(path), preview["confirmation"].as_str(), true);
    let output = fs::read_to_string(path.join("history.json")).unwrap();
    let value: Value = serde_json::from_str(&output).unwrap();
    assert_eq!(value["messages"].as_array().unwrap().len(), 4);
    assert_eq!(
        value["messages"][1],
        json!({"order":2,"role":"assistant","text":"答复 1\n第二行"})
    );
    assert!(!output.contains("hidden-") && !output.contains("builtin-"));
    run(&mut export(path), None, false);
}

#[test]
fn reject_unselected_formats_stale_snapshots_and_partial_commits() {
    let tmp = fixture();
    let path = tmp.path();
    run(&mut archive(path), None, false);
    run(
        archive(path).args(["--archive-engine", "other"]),
        None,
        false,
    );
    run(
        export(path).args(["--archive-engine", "codex"]),
        None,
        false,
    );
    let mut v1 = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    run(
        v1.current_dir(path)
            .args(["--backup", DB, "--session", ID, "--export", "history.json"]),
        None,
        false,
    );
    let preview = run(
        archive(path).args(["--archive-engine", "codex"]),
        None,
        true,
    );
    change(
        path,
        "UPDATE sessions SET payload=json_set(payload,'$.pinned',json('false')) WHERE status='idle'",
    );
    run(
        archive(path).args(["--archive-engine", "codex"]),
        preview["confirmation"].as_str(),
        false,
    );
    let target = Connection::open(path.join(TARGET)).unwrap();
    target
        .execute_batch("CREATE UNIQUE INDEX force_rollback ON turns(session)")
        .unwrap();
    let preview = run(
        archive(path).args(["--archive-engine", "codex"]),
        None,
        true,
    );
    run(
        archive(path).args(["--archive-engine", "codex"]),
        preview["confirmation"].as_str(),
        false,
    );
    let empty: bool = target
        .query_row(
            "SELECT NOT EXISTS(SELECT 1 FROM sessions) AND (SELECT count(*) FROM agents)=1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(empty);
}

#[test]
fn groups_attachments_incomplete_events_and_invalid_times_never_become_messages() {
    for sql in [
        "UPDATE kv_state SET value=json_array(json_object('sessionId',(SELECT id FROM sessions WHERE status='idle'))) WHERE key='space_agents'",
        "UPDATE kv_state SET value=json_set(value,'$[0].masterSessionId',(SELECT id FROM sessions WHERE status='idle')) WHERE key='space_groups'",
        "UPDATE kv_state SET value=json_set(value,'$[0].messages[0].sessionId',(SELECT id FROM sessions WHERE status='idle')) WHERE key='space_groups'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[0].userMessage','[来自 Agent 群组「Example」的定向协作指令]') WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.queuedMessages[0]',json('{}')) WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[1].attachments[0]',json('{}')) WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[0].steps[0].finished',json('false')) WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[1].status','running') WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[0].userMessage','Bearer fake') WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[1].startedAt',13) WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[1].id',json_extract(payload,'$.turns[0].id')) WHERE status='idle'",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[0].extraField',1) WHERE status='idle'",
        "UPDATE sessions SET workspace_path='/changed'",
        "UPDATE events SET timestamp=0 WHERE seq=1",
        "UPDATE events SET timestamp=2, payload=json_set(payload,'$.timestamp',2) WHERE seq=3",
        "UPDATE kv_state SET value='[{\"sessionId\":42}]' WHERE key='space_agents'",
        "DELETE FROM events WHERE seq=3",
        "UPDATE events SET session_id='other' WHERE seq=6",
        "UPDATE events SET payload=json_set(payload,'$.payload.assistantMessage','changed') WHERE seq=3",
        "UPDATE events SET payload=json_set(payload,'$.payload.status','error') WHERE seq=6",
        "UPDATE events SET seq=8 WHERE seq=1",
        "INSERT INTO events(timestamp,session_id,payload) SELECT timestamp,session_id,payload FROM events WHERE seq=1",
    ] {
        let tmp = fixture();
        let path = tmp.path();
        change(path, sql);
        run(
            archive(path).args(["--archive-engine", "claude"]),
            None,
            false,
        );
        run(&mut export(path), None, false);
        assert!(!path.join("history.json").exists());
    }
}

#[cfg(unix)]
#[path = "desktop/library.rs"]
mod library;
