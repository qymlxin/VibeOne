use super::*;
use std::os::unix::fs::PermissionsExt;
use uuid::Uuid;

fn direct() -> TempDir {
    let tmp = fixture();
    let dir = tmp.path();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    for file in [DB, TARGET, "host.json"] {
        fs::set_permissions(dir.join(file), fs::Permissions::from_mode(0o600)).unwrap();
    }
    change(
        dir,
        "UPDATE sessions SET payload=json_set(payload,'$.artifacts',json_array()) WHERE status='idle'",
    );
    tmp
}

fn command(dir: &Path, key: &str) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-history-import"));
    cmd.current_dir(dir).env_clear().args([
        "archive-desktop",
        "--backup",
        DB,
        key,
        ID,
        "--title",
        "Recovered",
        "--target",
        TARGET,
        "--config",
        "host.json",
        "--owner",
        "owner",
        "--project",
        "VO",
    ]);
    cmd
}

fn catalog(dir: &Path, key: &str, data: Value) {
    let db = Connection::open(dir.join(DB)).unwrap();
    db.execute(
        "UPDATE kv_state SET value=?1 WHERE key=?2",
        params![data.to_string(), key],
    )
    .unwrap();
}

fn personal(dir: &Path) {
    catalog(
        dir,
        "space_agents",
        json!([{"id":"master-proj-hidden-project","sessionId":ID,
        "projectId":"hidden-project","isMaster":true,"teamId":null,
        "name":"hidden-name","profileId":"hidden-legacy","systemPrompt":"hidden-system"}]),
    );
    catalog(
        dir,
        "space_groups",
        json!([{"masterSessionId":ID,"messages":[]}]),
    );
}

fn entries(dir: &Path) -> Vec<(String, String, i64, String, i64)> {
    let db = Connection::open(dir.join(TARGET)).unwrap();
    assert_eq!(
        db.query_one("SELECT count(*) FROM turns", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(db.query_one("SELECT count(*) FROM vo_library WHERE kind='conversation' AND owner='owner' AND project='VO' AND title='Recovered'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
    let mut stmt = db
        .prepare("SELECT kind,sender,sender_index,text,bytes FROM vo_library_entries ORDER BY seq")
        .unwrap();
    stmt.query_map([], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
    })
    .unwrap()
    .collect::<rusqlite::Result<Vec<_>>>()
    .unwrap()
}

fn no_leaks(dir: &Path) {
    let bytes = fs::read(dir.join(TARGET)).unwrap();
    for marker in [
        "hidden-",
        ID,
        TURN_IDS[0],
        TURN_IDS[1],
        "builtin-",
        "来自 Agent 群组",
    ] {
        assert!(
            !bytes.windows(marker.len()).any(|w| w == marker.as_bytes()),
            "{marker}"
        );
    }
}

#[test]
fn direct_and_executable_archives_share_deduplication_in_both_directions() {
    for executable_first in [false, true] {
        let tmp = direct();
        let dir = tmp.path();
        let mut executable = archive(dir);
        executable.args(["--archive-engine", "codex"]);
        let mut library = command(dir, "--session");
        run(&mut command(dir, "--agent-session"), None, false);
        let (first, second) = if executable_first {
            (&mut executable, &mut library)
        } else {
            (&mut library, &mut executable)
        };
        let plan = run(first, None, true);
        assert_eq!(plan["messages"], 4);
        assert_eq!(plan["omitted"], 4);
        run(first, plan["confirmation"].as_str(), true);
        run(second, None, false);
        if !executable_first {
            assert_eq!(entries(dir).len(), 4);
            no_leaks(dir);
        }
    }
}

#[test]
fn explicit_agent_selection_omits_routed_rounds_including_deleted_groups() {
    for with_link in [false, true] {
        let tmp = direct();
        let dir = tmp.path();
        personal(dir);
        if with_link {
            catalog(
                dir,
                "space_groups",
                json!([{"masterSessionId":ID,"messages":[{"sessionId":ID,"turnId":TURN_IDS[1]}]}]),
            );
        } else {
            change(dir,"DELETE FROM kv_state WHERE key='space_groups';
                UPDATE sessions SET payload=json_set(payload,'$.turns[1].userMessage','[来自 Agent 群组「hidden-roles」] hidden-text') WHERE status='idle';
                UPDATE events SET payload=json_set(payload,'$.payload.userMessage','[来自 Agent 群组「hidden-roles」] hidden-text') WHERE seq=4;");
        }
        run(&mut command(dir, "--session"), None, false);
        run(&mut export(dir), None, false);
        let mut review = command(dir, "--agent-session");
        let plan = run(&mut review, None, true);
        assert_eq!(plan["messages"], 2);
        assert_eq!(plan["omitted"], 6);
        run(&mut review, plan["confirmation"].as_str(), true);
        let rows = entries(dir);
        assert_eq!(rows.len(), 2);
        assert_eq!(
            rows[0],
            ("user".into(), "旧版用户".into(), 1, "第1问".into(), 7)
        );
        assert_eq!(rows[1].3, "答复 1\n第二行");
        assert_eq!(rows[1].1, "旧版助手");
        no_leaks(dir);
    }
}

#[test]
fn ambiguous_bindings_stale_journal_and_unsettled_sessions_are_rejected() {
    let tmp = direct();
    let dir = tmp.path();
    personal(dir);
    let agent = json!({"id":Uuid::new_v4().to_string(),"projectId":"hidden-project","sessionId":ID,"teamId":null,"isMaster":false});
    let mut other = agent.clone();
    other["id"] = json!(Uuid::new_v4().to_string());
    let mut team = agent.clone();
    team["teamId"] = json!("hidden-team");
    let mut project = agent.clone();
    project["projectId"] = json!("hidden-other");
    for bad in [
        json!([agent, other]),
        json!([agent, agent]),
        json!([team]),
        json!([project]),
        json!([]),
    ] {
        catalog(dir, "space_agents", bad);
        run(&mut command(dir, "--agent-session"), None, false);
    }
    catalog(dir, "space_agents", json!([agent]));
    run(&mut command(dir, "--agent-session"), None, true);
    catalog(
        dir,
        "space_groups",
        json!([{"masterSessionId":ID,"messages":[{"sessionId":ID,"turnId":null}]}]),
    );
    run(&mut command(dir, "--agent-session"), None, false);
    personal(dir);
    change(
        dir,
        "UPDATE events SET payload=json_set(payload,'$.payload.assistantMessage','changed') WHERE seq=3",
    );
    run(&mut command(dir, "--agent-session"), None, false);
    change(
        dir,
        "UPDATE sessions SET payload=json_set(payload,'$.queuedMessages',json_array(1)) WHERE status='idle'",
    );
    run(&mut command(dir, "--agent-session"), None, false);
}

fn assets(dir: &Path, mutate: impl FnOnce(&mut Value)) {
    let db = Connection::open(dir.join(DB)).unwrap();
    let original: String = db
        .query_one("SELECT payload FROM sessions WHERE id=?1", [ID], |r| {
            r.get(0)
        })
        .unwrap();
    let mut record: Value = serde_json::from_str(&original).unwrap();
    record["turns"][0]["attachments"] = json!([{
        "id":Uuid::new_v4().to_string(),"name":"some/hidden-path/参考.txt","mimeType":"text/plain",
        "size":982,"kind":"text","previewText":"hidden-private-preview"
    }]);
    record["artifacts"] = json!([{
        "id":Uuid::new_v4().to_string(),"sessionId":ID,"turnId":TURN_IDS[0],"title":"计划.md",
        "path":"/hidden-must-not-open/hidden.md","language":"markdown","content":"# 计划\n前置检查","createdAt":36
    }]);
    mutate(&mut record);
    db.execute(
        "UPDATE sessions SET payload=?1 WHERE id=?2",
        params![record.to_string(), ID],
    )
    .unwrap();
    let event =
        json!({"seq":4,"timestamp":40,"payload":{"event":"session_updated","session":record}});
    db.execute(
        "INSERT INTO events(timestamp,session_id,payload) VALUES (40,?1,?2)",
        params![ID, event.to_string()],
    )
    .unwrap();
}

#[test]
fn assets_keep_only_verified_saved_text_and_attachment_labels() {
    for only_file in [true, false] {
        let tmp = direct();
        let dir = tmp.path();
        assets(dir, |doc| {
            if only_file {
                doc["turns"][0]["userMessage"] = json!("");
            }
        });
        if only_file {
            change(
                dir,
                "UPDATE events SET payload=json_set(payload,'$.payload.userMessage','') WHERE seq=1",
            );
        }
        run(&mut export(dir), None, false);
        let mut review = command(dir, "--session");
        let plan = run(&mut review, None, true);
        assert_eq!(plan["attachments"], 1);
        assert_eq!(plan["messages"], if only_file { 3 } else { 4 });
        assert_eq!(plan["artifacts"], 1);
        assert_eq!(plan["omitted"], 4);
        run(&mut review, plan["confirmation"].as_str(), true);
        let rows = entries(dir);
        assert_eq!(
            rows[usize::from(!only_file)],
            (
                "attachment".into(),
                "参考.txt".into(),
                0,
                String::new(),
                982
            )
        );
        let last = rows.last().unwrap();
        assert_eq!(last.0, "artifact");
        assert_eq!(last.1, "计划.md");
        assert_eq!(last.2, 0);
        assert_eq!(last.3, "# 计划\n前置检查");
        assert_eq!(last.4, last.3.len() as i64);
        no_leaks(dir);
    }
}

#[test]
fn scope_excludes_material_from_routed_or_unattributed_agent_rounds() {
    let tmp = direct();
    let dir = tmp.path();
    personal(dir);
    catalog(
        dir,
        "space_groups",
        json!([{"masterSessionId":ID,"messages":[{"sessionId":ID,"turnId":TURN_IDS[0]}]}]),
    );
    assets(dir, |doc| {
        let mut orphan = doc["artifacts"][0].clone();
        orphan["id"] = json!(Uuid::new_v4().to_string());
        orphan["turnId"] = Value::Null;
        orphan["content"] = json!("hidden-orphan");
        doc["artifacts"].as_array_mut().unwrap().push(orphan);
    });
    let mut review = command(dir, "--agent-session");
    let plan = run(&mut review, None, true);
    assert_eq!(plan["attachments"], 0);
    assert_eq!(plan["artifacts"], 0);
    assert_eq!(plan["messages"], 2);
    assert_eq!(plan["omitted"], 9);
    run(&mut review, plan["confirmation"].as_str(), true);
    let rows = entries(dir);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].3, "第2问");
    no_leaks(dir);
}

#[test]
fn missing_final_snapshot_or_ambiguous_assets_fail_closed() {
    for change_sql in [
        "DELETE FROM events WHERE timestamp=40",
        "UPDATE events SET timestamp=42 WHERE timestamp=40",
        "UPDATE events SET payload=json_set(payload,'$.payload.session.artifacts[0].title','changed') WHERE timestamp=40",
        "UPDATE sessions SET payload=json_set(payload,'$.turns[0].attachments[0].name','changed') WHERE status='idle'",
        "UPDATE events SET payload=json_set(payload,'$.seq',0) WHERE timestamp=40",
    ] {
        let tmp = direct();
        let dir = tmp.path();
        assets(dir, |_| ());
        change(dir, change_sql);
        run(&mut command(dir, "--session"), None, false);
    }
    for (field, bad) in [
        ("/turns/0/attachments/0/size", json!(4194305)),
        ("/turns/0/attachments/0/name", json!("bad\u{202e}txt")),
        ("/turns/0/attachments/0/name", json!("..")),
        ("/turns/0/attachments/0/kind", json!("unknown")),
        ("/artifacts/0/content", json!("Bearer synthetic-test-only")),
        (
            "/artifacts/0/content",
            json!(r#"{"accessToken": "synthetic-test-only"}"#),
        ),
        (
            "/artifacts/0/content",
            json!("REFRESH_TOKEN=synthetic-test-only"),
        ),
        ("/artifacts/0/content", json!("a".repeat(131073))),
        ("/artifacts/0/sessionId", json!(Uuid::new_v4().to_string())),
        ("/artifacts/0/turnId", json!(Uuid::new_v4().to_string())),
        ("/artifacts/0/createdAt", json!(39)),
    ] {
        let tmp = direct();
        let dir = tmp.path();
        assets(dir, |doc| *doc.pointer_mut(field).unwrap() = bad);
        run(&mut command(dir, "--session"), None, false);
    }
}
