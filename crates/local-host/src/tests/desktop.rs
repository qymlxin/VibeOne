use super::*;
use crate::{desktop::INSTANCE, personal};
use rusqlite::params;

const OWNER: &str = "desktop-owner";
const ADDRESS: &str = "127.0.0.1:4331";
const SITE: &str = "http://127.0.0.1:4331";

fn desktop(dir: &Path) -> Arc<Host> {
    let (policy, path) = personal::load_as(
        dir,
        SITE.to_owned(),
        ADDRESS.parse().unwrap(),
        Some(&OWNER.repeat(9)),
    )
    .unwrap();
    let db = store::open(&path, &policy).unwrap();
    Arc::new(Host::new(policy, db, None).unwrap())
}

fn fixture() -> (TempDir, Arc<Host>) {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("personal");
    personal::init(&dir).unwrap();
    let host = desktop(&dir);
    (tmp, host)
}

fn local(path: &str, token: &str, data: &str, receipt: &str) -> Request {
    let mut r = request(path, token, data, receipt);
    r.headers_mut().insert("host", ADDRESS.parse().unwrap());
    r.headers_mut().insert("origin", SITE.parse().unwrap());
    r
}
async fn action(h: &Arc<Host>, data: Value, receipt: &str, status: u16) -> Value {
    response(h, local(COMMAND, OWNER, &data.to_string(), receipt), status).await
}
async fn create(h: &Arc<Host>, agents: Value) -> String {
    action(
        h,
        json!({"type":"session.create","title":"Synthetic","agentIds":agents}),
        &key(),
        200,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_owned()
}
async fn available(h: &Arc<Host>) -> Value {
    response(h, local(SPACE, OWNER, "", ""), 200).await
}

// Populate only the writer's temporary admission state. No Node or SDK.
fn activation(h: &Host, engines: Value, announced: bool) {
    h.transaction(|db, now| {
        db.execute("DELETE FROM temp.vo_desktop_grant", [])?;
        db.execute(
            "INSERT INTO temp.vo_desktop_grant VALUES (1,'VO',?1,zeroblob(32),?2,?3)",
            params![key(), engines.to_string(), announced],
        )?;
        db.execute(
            "INSERT OR REPLACE INTO nodes VALUES ('VO',?1,?2,?3)",
            params![INSTANCE, engines.to_string(), now],
        )?;
        db.execute(
            "INSERT INTO vo_node_inputs VALUES ('VO',?1,?2,0,0)",
            params![INSTANCE, now],
        )?;
        Ok(())
    })
    .unwrap();
}

#[tokio::test]
async fn desktop_rejects_devices_and_requires_the_private_owner_and_origin() {
    let (tmp, h) = fixture();
    for persistent in ["owner.key", "node.key"] {
        let disk = std::fs::read_to_string(tmp.path().join("personal").join(persistent)).unwrap();
        let mut req = local("/v1/me", "", "", "");
        req.headers_mut().insert(
            "authorization",
            format!("Bearer {}", disk.trim()).parse().unwrap(),
        );
        response(&h, req, 401).await;
    }
    for path in [
        "/v1/projects/VO/devices",
        "/v1/devices/state",
        "/v1/devices/claim",
    ] {
        response(&h, local(path, OWNER, "", ""), 403).await;
    }
    for origin in [None, Some("http://localhost:4331")] {
        let mut req = local(COMMAND, OWNER, "{}", &key());
        req.headers_mut().remove("origin");
        if let Some(value) = origin {
            req.headers_mut().insert("origin", value.parse().unwrap());
        }
        response(&h, req, 403).await;
    }
    assert_eq!(
        response(&h, local("/v1/me", OWNER, "", ""), 200).await["user"]["id"],
        "owner"
    );
}

#[tokio::test]
async fn desktop_requires_a_live_grant_for_the_whole_batch_and_preserves_receipts() {
    let (tmp, h) = fixture();
    let agent = action(
        &h,
        json!({"type":"agent.create","engine":"claude","name":"Test","role":"Review"}),
        &key(),
        200,
    )
    .await;
    let sid = create(&h, json!(["steward", agent["id"]])).await;
    let message =
        json!({"type":"turn.dispatch","id":sid,"agentIds":["steward",agent["id"]],"text":"Both"});
    let receipt = key();
    for state in [
        None,
        Some((json!(["codex", "claude"]), false)),
        Some((json!(["codex"]), true)),
    ] {
        if let Some((engines, announced)) = state {
            activation(&h, engines, announced);
        }
        let result = action(&h, message.clone(), &receipt, 412).await;
        assert_eq!(result["code"], "worker_required");
        assert_eq!(available(&h).await["sessions"][0]["turnCount"], 0);
    }
    activation(&h, json!(["codex", "claude"]), true);
    let mut effort = message.clone();
    effort["effort"] = json!("high");
    action(&h, effort, &receipt, 412).await;
    assert_eq!(available(&h).await["sessions"][0]["queued"], 0);
    let accepted = action(&h, message.clone(), &receipt, 200).await;
    assert_eq!(available(&h).await["sessions"][0]["queued"], 2);
    h.transaction(|db, now| {
        assert_eq!(
            db.query_row("SELECT count(*) FROM temp.vo_desktop_turns", [], |r| r
                .get::<_, i64>(0))?,
            2
        );
        db.execute("UPDATE nodes SET seen=?1", [now - 45_000])?;
        Ok(())
    })
    .unwrap();
    action(&h, send(&sid, "late"), &key(), 412).await;
    assert_eq!(action(&h, message.clone(), &receipt, 200).await, accepted);
    drop(h);
    let h = desktop(&tmp.path().join("personal"));
    assert_eq!(available(&h).await["engines"], json!([]));
    assert_eq!(action(&h, message.clone(), &receipt, 200).await, accepted);
    activation(&h, json!(["codex", "claude"]), true);
    assert_eq!(action(&h, message, &receipt, 200).await, accepted);
    action(&h, send(&sid, "different"), &receipt, 409).await;
    h.transaction(|db, _| {
        assert_eq!(
            db.query_row("SELECT count(*) FROM temp.vo_desktop_turns", [], |r| r
                .get::<_, i64>(0))?,
            0
        );
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM main.sqlite_schema WHERE name LIKE 'vo_desktop_%'",
                [],
                |r| r.get::<_, i64>(0)
            )?,
            0
        );
        Ok(())
    })
    .unwrap();
}

#[tokio::test]
async fn a_delayed_request_cannot_cross_activation_boundaries() {
    let (_tmp, h) = fixture();
    let sid = create(&h, json!(["steward"])).await;
    for _ in 0..2 {
        let admission = crate::desktop::Admission::capture(&h, "VO").unwrap();
        activation(&h, json!(["codex"]), true);
        let user = h
            .policy
            .user(&config::hash(OWNER.repeat(9).as_bytes()))
            .unwrap();
        let result = h.transaction(|db, now| {
            let scope = commands::Scope {
                same_origin: true,
                project: "VO",
                user,
                role: config::Role::Admin,
                admission,
            };
            commands::apply(
                db,
                scope,
                &key(),
                send(&sid, "delayed").to_string().as_bytes(),
                now,
            )
        });
        assert_eq!(result, Err(Error::WorkerRequired));
    }
    assert_eq!(available(&h).await["sessions"][0]["queued"], 0);
}
