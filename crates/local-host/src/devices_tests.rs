use super::*;
use axum::{body::Body, http::Request};
use serde_json::Value;
use std::{path::Path, sync::Arc};
use tempfile::TempDir;
use tower::ServiceExt;

const ORIGIN: &str = "http://127.0.0.1:4320";
const OWNER: &str = "Bearer ADMIN-TEST-000000000000000000000000";
const READER: &str = "Bearer READER-TEST-000000000000000000000000";
const LIST: &str = "/v1/projects/VO/devices";
const CLAIM: &str = "/v1/devices/claim";
const STATE: &str = "/v1/devices/state";
const SPACE: &str = "/v1/devices/space";
const CFG: &[u8] = br#"{
 "users":[{"id":"a","name":"Alice","key":"ADMIN"},{"id":"b","name":"Bob","key":"READER"}],
 "projects":[{"id":"VO","name":"Demo","members":[{"id":"a","role":"admin"},{"id":"b","role":"viewer"}]},
 {"id":"X","name":"Other","members":[{"id":"a","role":"admin"}]}]
}"#;

fn host(dir: &Path, owner: &str) -> Arc<Host> {
    let policy = Policy::load(
        CFG,
        ORIGIN.into(),
        "127.0.0.1:4320".parse().unwrap(),
        |name| Some((if name == "ADMIN" { owner } else { READER })[7..].to_owned()),
    )
    .unwrap();
    let db = crate::store::open(&dir.join("test.sqlite"), &policy).unwrap();
    Arc::new(Host::new(policy, db, None).unwrap())
}
fn req(who: &str, path: &str, data: Value) -> Request<Body> {
    let mut b = Request::builder()
        .uri(path)
        .header("host", "127.0.0.1:4320")
        .header("origin", ORIGIN)
        .header("content-type", "application/json");
    if !who.is_empty() {
        b = b.header("authorization", who);
    }
    if data.is_null() {
        return b.body(Body::empty()).unwrap();
    }
    if path.starts_with("/v1/projects/") {
        b = b.header("idempotency-key", Uuid::new_v4().to_string());
    }
    b.method("POST").body(Body::from(data.to_string())).unwrap()
}
async fn send(h: &Arc<Host>, r: Request<Body>, want: u16) -> Value {
    let res = crate::app(h.clone()).oneshot(r).await.unwrap();
    assert_eq!(res.status().as_u16(), want);
    assert_eq!(res.headers()["cache-control"], "no-store");
    serde_json::from_slice(&to_bytes(res.into_body(), 1 << 20).await.unwrap()).unwrap()
}
async fn call(h: &Arc<Host>, who: &str, path: &str, data: Value, status: u16) -> Value {
    send(h, req(who, path, data), status).await
}
async fn pair(h: &Arc<Host>) -> (Value, Value, String) {
    let issue = call(h, OWNER, LIST, json!({"action":"start"}), 200).await;
    let pending = call(
        h,
        "",
        CLAIM,
        json!({"code":issue["code"],"name":"我的手机"}),
        200,
    )
    .await;
    let auth = format!("Device {}", pending["token"].as_str().unwrap());
    (issue, pending, auth)
}

#[tokio::test]
async fn approval_restricts_reads_to_one_project_until_revoked() {
    let dir = TempDir::new().unwrap();
    let h = host(dir.path(), OWNER);
    call(
        &h,
        READER,
        "/v1/projects/VO/resources/inbox/current",
        Value::Null,
        403,
    )
    .await;
    let (issue, pending, auth) = pair(&h).await;
    assert_eq!(issue["expiresAt"], pending["expiresAt"]);
    assert_eq!(
        issue["expiresAt"].as_i64().unwrap() - issue["now"].as_i64().unwrap(),
        PAIR_MS
    );
    call(
        &h,
        "",
        CLAIM,
        json!({"code":issue["code"],"name":"Other"}),
        401,
    )
    .await;
    let pre = call(&h, &auth, STATE, Value::Null, 200).await;
    assert_eq!(pre["state"], "pending");
    assert!(pre.get("project").is_none());
    call(&h, &auth, SPACE, Value::Null, 403).await;
    let list = call(&h, OWNER, LIST, Value::Null, 200).await;
    assert_eq!(list["devices"][0].as_object().unwrap().len(), 4);
    assert_eq!(list["devices"][0]["state"], "pending");
    assert!(
        call(&h, READER, LIST, Value::Null, 200).await["devices"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    let approve =
        json!({"action":"approve","id":issue["id"],"verification":pending["verification"]});
    call(&h, READER, LIST, approve.clone(), 404).await;
    call(&h, OWNER, "/v1/projects/X/devices", approve.clone(), 404).await;
    assert_eq!(
        call(&h, OWNER, LIST, approve.clone(), 200).await["confirmed"],
        true
    );
    call(&h, OWNER, LIST, approve, 409).await;
    let active = call(&h, &auth, STATE, Value::Null, 200).await;
    assert_eq!(active["project"]["id"], "VO");
    call(
        &h,
        &auth,
        "/v1/projects/VO/resources/records/notes",
        Value::Null,
        401,
    )
    .await;
    call(&h, &auth, "/v1/projects/VO/commands", json!({
        "type":"record.save","collection":"notes","id":Uuid::new_v4().to_string(),"previous":"","value":"private"
    }), 401).await;
    assert!(active["expiresAt"].as_i64().unwrap() - active["now"].as_i64().unwrap() <= VIEW_MS);
    for path in [
        "/v1/me",
        LIST,
        "/v1/projects/VO/resources/library/0",
        "/v1/nodes/VO/poll",
        "/v1/projects/VO/commands",
    ] {
        call(&h, &auth, path, json!({}), 401).await;
    }
    call(
        &h,
        &auth.replace("Device ", "Bearer "),
        "/v1/me",
        Value::Null,
        401,
    )
    .await;
    call(&h, OWNER, STATE, Value::Null, 401).await;
    let command = "/v1/projects/VO/commands";
    let new = json!({"type":"session.create","title":"Read me","agentIds":["steward"]});
    let id = call(&h, OWNER, command, new.clone(), 200).await["id"].clone();
    let foreign = call(&h, OWNER, "/v1/projects/X/commands", new, 200).await["id"].clone();
    let path = |id: &Value| format!("/v1/devices/sessions/{}", id.as_str().unwrap());
    call(&h, &auth, &path(&foreign), Value::Null, 404).await;
    call(
        &h,
        OWNER,
        command,
        json!({"type":"session.archive","id":id,"value":true}),
        200,
    )
    .await;
    call(&h, &auth, &path(&id), Value::Null, 404).await;
    call(
        &h,
        OWNER,
        command,
        json!({"type":"session.archive","id":id,"value":false}),
        200,
    )
    .await;
    call(
        &h,
        OWNER,
        command,
        json!({"type":"turn.send","id":id,"text":"Hello","agentId":"steward"}),
        200,
    )
    .await;
    let sessions = call(&h, &auth, SPACE, Value::Null, 200).await;
    assert_eq!(sessions["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(sessions["sessions"][0]["queued"], 1);
    assert_eq!(sessions["sessions"][0].as_object().unwrap().len(), 7);
    let detail = call(&h, &auth, &path(&id), Value::Null, 200).await;
    assert_eq!(detail["turns"][0]["text"], "Hello");
    assert_eq!(detail["turns"][0].as_object().unwrap().len(), 5);
    let rotated = host(dir.path(), "Bearer ROTATED-TEST-0000000000000000000000000");
    call(&rotated, &auth, STATE, Value::Null, 401).await;
    let reboot = host(dir.path(), OWNER);
    assert_eq!(
        call(&reboot, &auth, STATE, Value::Null, 200).await["expiresAt"],
        active["expiresAt"]
    );
    let revoke = json!({"action":"revoke","id":issue["id"]});
    call(&reboot, READER, LIST, revoke.clone(), 404).await;
    call(&reboot, OWNER, LIST, revoke, 200).await;
    call(&h, &auth, SPACE, Value::Null, 401).await;
}

#[tokio::test]
async fn wrong_verification_expiry_and_leave_burn_the_credential() {
    let dir = TempDir::new().unwrap();
    let h = host(dir.path(), OWNER);
    let (issue, pending, auth) = pair(&h).await;
    let wrong = if pending["verification"] == "00000000" {
        "00000001"
    } else {
        "00000000"
    };
    let reject = json!({"action":"approve","id":issue["id"],"verification":wrong});
    assert_eq!(call(&h, OWNER, LIST, reject, 200).await["confirmed"], false);
    call(&h, &auth, STATE, Value::Null, 401).await;
    let (_, _, auth) = pair(&h).await;
    call(&h, &auth, "/v1/devices/leave", json!({"unknown":true}), 400).await;
    call(&h, &auth, "/v1/devices/leave", json!({}), 200).await;
    call(&h, &auth, STATE, Value::Null, 401).await;
    let (issue, pending, auth) = pair(&h).await;
    h.db.lock()
        .unwrap()
        .execute("UPDATE vo_devices SET expires=0", [])
        .unwrap();
    call(&h, &auth, STATE, Value::Null, 401).await;
    call(
        &h,
        OWNER,
        LIST,
        json!({"action":"approve","id":issue["id"],"verification":pending["verification"]}),
        404,
    )
    .await;
    assert_eq!(
        call(&h, OWNER, LIST, Value::Null, 200).await["devices"],
        json!([])
    );
}

#[tokio::test]
async fn strict_enrollment_and_bounded_live_codes() {
    let dir = TempDir::new().unwrap();
    let h = host(dir.path(), OWNER);
    let start = json!({"action":"start"});
    let mut missing_origin = req(OWNER, LIST, start.clone());
    missing_origin.headers_mut().remove("origin");
    send(&h, missing_origin, 403).await;
    call(&h, OWNER, LIST, json!({"action":"start","owner":"b"}), 400).await;
    call(
        &h,
        OWNER,
        LIST,
        json!({"action":"start","value":"x".repeat(1024)}),
        413,
    )
    .await;
    call(&h, OWNER, &format!("{LIST}?secret"), Value::Null, 400).await;
    call(&h, READER, "/v1/projects/X/devices", start.clone(), 403).await;
    let mut r = req(OWNER, LIST, start.clone());
    let key = r.headers()["idempotency-key"].clone();
    let issue = send(&h, r, 200).await;
    for name in ["", " ", "abc\n", "xx\u{202e}abc", &"x".repeat(65)] {
        call(
            &h,
            "",
            CLAIM,
            json!({"code":issue["code"],"name":name}),
            400,
        )
        .await;
    }
    r = req(OWNER, LIST, start.clone());
    r.headers_mut().insert("idempotency-key", key);
    send(&h, r, 409).await;
    for _ in 1..5 {
        call(&h, OWNER, LIST, start.clone(), 200).await;
    }
    call(&h, OWNER, LIST, start.clone(), 409).await;
    call(&h, READER, LIST, start.clone(), 200).await;
    h.db.lock()
        .unwrap()
        .execute("UPDATE vo_devices SET expires=0", [])
        .unwrap();
    call(
        &h,
        "",
        CLAIM,
        json!({"code":issue["code"],"name":"New"}),
        401,
    )
    .await;
    call(&h, OWNER, LIST, start, 200).await;
    assert_eq!(
        h.db.lock()
            .unwrap()
            .query_row("SELECT count(*) FROM vo_devices", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn two_connections_can_claim_one_invitation_only_once() {
    let dir = TempDir::new().unwrap();
    let h = host(dir.path(), OWNER);
    let peer = host(dir.path(), OWNER);
    let issue = call(&h, OWNER, LIST, json!({"action":"start"}), 200).await;
    let code = issue["code"].as_str().unwrap();
    let gate = std::sync::Barrier::new(2);
    let race = |h: &Host| {
        gate.wait();
        h.transaction(|db, now| {
            claim(
                &h.policy,
                db,
                now,
                Claim {
                    code: code.to_owned(),
                    name: "Second".into(),
                },
            )
        })
    };
    let (one, two) = std::thread::scope(|s| {
        let other = s.spawn(|| race(&peer));
        (race(&h), other.join().unwrap())
    });
    assert!(matches!(
        (&one, &two),
        (Ok(_), Err(Error::Unauthorized)) | (Err(Error::Unauthorized), Ok(_))
    ));
    let granted = one.or(two).unwrap();
    let db = h.db.lock().unwrap();
    let (device, verification): (Vec<u8>, Vec<u8>) = db
        .query_row(
            "SELECT device,verification FROM vo_devices WHERE invitation IS NULL",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(device, hash(granted["token"].as_str().unwrap().as_bytes()));
    assert_eq!(
        verification,
        hash(granted["verification"].as_str().unwrap().as_bytes())
    );
}
