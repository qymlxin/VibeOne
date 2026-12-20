use super::*;
use axum::{
    body::Body,
    http::{Request as HttpRequest, header::CONTENT_TYPE},
};
use serde_json::Value;
use std::path::Path;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

const ORIGIN: &str = "http://127.0.0.1:4320";
const CONFIG: &str = r#"{"users":[{"id":"a","name":"Amy","key":"ADMIN"},{"id":"m","name":"Ming","key":"MEMBER"},{"id":"v","name":"Victor","key":"VIEWER"}],"projects":[{"id":"VO","name":"本地","members":[{"id":"a","role":"admin"},{"id":"m","role":"member"},{"id":"v","role":"viewer"}],"runnerKey":"NODE"},{"id":"X","name":"其他","members":[{"id":"a","role":"admin"}],"runnerKey":"OTHER"}]}"#;
const COMMAND: &str = "/v1/projects/VO/commands";
const SPACE: &str = "/v1/projects/VO/space";
const POLL: &str = "/v1/nodes/VO/poll";
const BEAT: &str = "/v1/nodes/VO/heartbeat";
const FINISH: &str = "/v1/nodes/VO/finish";
fn policy() -> Policy {
    Policy::load(
        CONFIG.as_bytes(),
        ORIGIN.into(),
        "127.0.0.1:4320".parse().unwrap(),
        |s| Some(s.repeat(9)),
    )
    .unwrap()
}
fn host(dir: &Path) -> Arc<Host> {
    let policy = policy();
    let db = Mutex::new(store::open(&dir.join("test.sqlite"), &policy).unwrap());
    let web = Some(Web::open(dir).unwrap());
    Arc::new(Host { policy, db, web })
}
fn fresh() -> (TempDir, Arc<Host>) {
    let tmp = TempDir::new().unwrap();
    let h = host(tmp.path());
    (tmp, h)
}
fn key() -> String {
    Uuid::new_v4().to_string()
}
fn request(path: &str, token: &str, body: &str, id: &str) -> Request {
    let mut r = HttpRequest::builder()
        .method(if body.is_empty() { "GET" } else { "POST" })
        .uri(path)
        .header("host", "127.0.0.1:4320")
        .header("origin", ORIGIN)
        .header("content-type", "application/json");
    if !token.is_empty() {
        r = r.header("authorization", format!("Bearer {}", token.repeat(9)));
    }
    if !id.is_empty() {
        r = r.header("idempotency-key", id);
    }
    r.body(Body::from(body.to_owned())).unwrap()
}
async fn raw(host: &Arc<Host>, request: Request, want: u16) -> Response {
    let response = app(host.clone()).oneshot(request).await.unwrap();
    assert_eq!(response.status().as_u16(), want);
    assert!(
        !response
            .headers()
            .contains_key("access-control-allow-origin")
    );
    response
}
async fn response(host: &Arc<Host>, r: Request, status: u16) -> Value {
    let result = raw(host, r, status).await;
    let body = to_bytes(result.into_body(), 16 << 20).await.unwrap();
    let value: Value = serde_json::from_slice(&body).unwrap();
    if status != 200 {
        assert_eq!(value.as_object().unwrap().len(), 2);
        assert!(value["code"].is_string());
        assert!(value["message"].is_string());
    }
    value
}
async fn get(host: &Arc<Host>, path: &str) -> Value {
    response(host, request(path, "MEMBER", "", ""), 200).await
}
async fn post(host: &Arc<Host>, path: &str, token: &str, b: Value, status: u16) -> Value {
    let id = if path == COMMAND {
        key()
    } else {
        String::new()
    };
    response(host, request(path, token, &b.to_string(), &id), status).await
}
async fn cmd(host: &Arc<Host>, v: Value) -> String {
    post(host, COMMAND, "ADMIN", v, 200).await["id"]
        .as_str()
        .unwrap()
        .to_owned()
}
async fn session(host: &Arc<Host>, agents: Value) -> String {
    cmd(
        host,
        json!({"type":"session.create","agentIds":agents,"title":"新会话"}),
    )
    .await
}
async fn detail(host: &Arc<Host>, sid: &str) -> Value {
    get(host, &format!("/v1/projects/VO/sessions/{sid}")).await
}
fn send(sid: &str, text: &str) -> Value {
    json!({"type":"turn.send","id":sid,"text":text})
}
fn poll(instance: &str) -> Value {
    json!({"instance":instance,"engines":["codex","claude"]})
}
async fn claim(host: &Arc<Host>) -> Value {
    post(host, POLL, "NODE", poll("desk"), 200).await
}
fn finish(order: &Value) -> Value {
    json!({"id":order["id"],"lease":order["lease"],"status":"succeeded","answer":"完成","steps":[],"usage":{"input":100,"output":5}})
}

#[tokio::test]
async fn authentication_project_scope_and_validation() {
    let (_tmp, h) = fresh();
    let me = get(&h, "/v1/me").await;
    assert_eq!(
        me,
        json!({"user":{"id":"m","name":"Ming"},"projects":[{"id":"VO","name":"本地","role":"member"}],"host":"local"})
    );
    assert_eq!(
        get(&h, SPACE).await,
        json!({"agents":[{"id":"steward","name":"管家","role":"项目协调","engine":"codex","fixed":true}],"sessions":[],"engines":[]})
    );
    for token in ["", "NODE", "unknown"] {
        response(&h, request(SPACE, token, "", ""), 401).await;
    }
    response(&h, request("/v1/projects/X/space", "MEMBER", "", ""), 403).await;
    for token in ["OTHER", "ADMIN"] {
        post(&h, POLL, token, poll("fake"), 401).await;
    }
    let create = json!({"type":"agent.create","engine":"claude","name":"QA","role":"质量"});
    for token in ["VIEWER", "MEMBER"] {
        post(&h, COMMAND, token, create.clone(), 403).await;
    }
    let id = cmd(&h, create.clone()).await;
    post(&h, COMMAND, "ADMIN", create, 409).await;
    cmd(
        &h,
        json!({"type":"agent.edit","id":id,"name":"测试","role":"QA"}),
    )
    .await;
    cmd(&h, json!({"type":"agent.remove","id":id})).await;
    for body in [
        json!({"type":"agent.create","engine":"acp","name":"QA","role":"质量"}),
        json!({"type":"agent.create","engine":"codex","name":"猫".repeat(22),"role":"质量"}),
        json!({"type":"session.create","agentIds":["steward","steward"],"title":"x"}),
        json!({"type":"session.create","agentIds":["steward"],"title":" "}),
        json!({"type":"session.create","agentIds":["steward"],"title":"ok","secret":true}),
        json!({"type":"session.create","agentIds":["steward"],"title":null}),
    ] {
        post(&h, COMMAND, "ADMIN", body, 400).await;
    }
    for action in [
        json!({"type":"agent.remove","id":"steward"}),
        json!({"type":"agent.edit","id":"steward","name":"QA","role":"QA"}),
    ] {
        post(&h, COMMAND, "ADMIN", action, 409).await;
    }
    response(
        &h,
        request(
            COMMAND,
            "ADMIN",
            r#"{"type":"session.create","title":"one","title":"two","agentIds":["steward"]}"#,
            &key(),
        ),
        400,
    )
    .await;
    response(&h, request(COMMAND, "ADMIN", "{}", ""), 400).await;
    response(
        &h,
        request(COMMAND, "ADMIN", &"a".repeat((2 << 20) + 1), &key()),
        413,
    )
    .await;
    post(
        &h,
        POLL,
        "NODE",
        json!({"instance":"runner","engines":["codex","codex"]}),
        400,
    )
    .await;
    assert_eq!(get(&h, SPACE).await["sessions"], json!([]));
}

#[tokio::test]
async fn offline_commands_pages_and_restart() {
    let (tmp, h) = fresh();
    let sid = session(&h, json!(["steward"])).await;
    cmd(&h, json!({"type":"session.pin","id":sid,"value":true})).await;
    cmd(
        &h,
        json!({"type":"session.rename","id":sid,"title":"按版本回溯"}),
    )
    .await;
    post(&h, COMMAND, "MEMBER", send(&sid, &"x".repeat(32001)), 400).await;
    post(&h, COMMAND, "VIEWER", send(&sid, "private"), 403).await;
    let mut ids = vec![];
    for n in 1..=20 {
        ids.push(cmd(&h, send(&sid, &format!("问题 {n}"))).await);
    }
    post(&h, COMMAND, "ADMIN", send(&sid, "overflow"), 429).await;
    post(
        &h,
        COMMAND,
        "ADMIN",
        json!({"type":"session.archive","id":sid,"value":true}),
        409,
    )
    .await;
    post(
        &h,
        COMMAND,
        "ADMIN",
        json!({"type":"session.reset","id":sid}),
        409,
    )
    .await;
    drop(h);
    let h = host(tmp.path());
    let route = format!("/v1/projects/VO/sessions/{sid}");
    let page = get(&h, &format!("{route}?before=10&limit=2")).await;
    assert_eq!(page["turns"][0]["seq"], 8);
    assert_eq!(page["turns"][1]["seq"], 9);
    assert_eq!(page["session"]["title"], "按版本回溯");
    assert_eq!(page["session"]["pinned"], true);
    assert_eq!(page["session"]["queued"], 20);
    assert_eq!(page["hasMore"], true);
    for suffix in [
        "limit=101",
        "limit=0",
        "foo=1",
        "limit=1&limit=1",
        "before=-1",
    ] {
        response(
            &h,
            request(&format!("{route}?{suffix}"), "ADMIN", "", ""),
            400,
        )
        .await;
    }
    for id in ids {
        cmd(&h, json!({"type":"turn.cancel","id":id})).await;
    }
    assert_eq!(detail(&h, &sid).await["session"]["paused"], false);
    cmd(&h, json!({"type":"session.archive","id":sid,"value":true})).await;
    post(&h, COMMAND, "ADMIN", send(&sid, "archived"), 409).await;
    cmd(&h, json!({"type":"session.archive","id":sid,"value":false})).await;
    cmd(&h, json!({"type":"session.reset","id":sid})).await;
    assert_eq!(detail(&h, &sid).await["session"]["turnCount"], 20);
}

#[tokio::test]
async fn queue_heads_private_context_and_cancellation() {
    let (_tmp, h) = fresh();
    let a = cmd(
        &h,
        json!({"type":"agent.create","name":"规划","role":"做计划","engine":"claude"}),
    )
    .await;
    let group = session(&h, json!([a, "steward"])).await;
    let private = session(&h, json!([a])).await;
    let sid = session(&h, json!(["steward"])).await;
    post(
        &h,
        COMMAND,
        "ADMIN",
        json!({"type":"agent.remove","id":a}),
        409,
    )
    .await;
    post(
        &h,
        COMMAND,
        "ADMIN",
        json!({"type":"turn.send","id":sid,"agentId":a,"text":"x"}),
        409,
    )
    .await;
    let lead = cmd(&h, send(&group, "先做规划")).await;
    let second = cmd(
        &h,
        json!({"type":"turn.send","id":group,"text":"再由管家审阅","agentId":"steward"}),
    )
    .await;
    let other = cmd(&h, send(&sid, "独立处理")).await;
    let job = post(
        &h,
        POLL,
        "NODE",
        json!({"instance":"desk","engines":["codex"]}),
        200,
    )
    .await;
    assert_eq!(job["id"], other);
    assert_eq!(get(&h, SPACE).await["engines"], json!(["codex"]));
    post(&h, FINISH, "NODE", finish(&job), 200).await;
    let job = claim(&h).await;
    assert_eq!(job["id"], lead);
    assert_eq!(job["agentId"], a);
    post(
        &h,
        COMMAND,
        "ADMIN",
        json!({"type":"agent.edit","id":a,"name":"分析","role":"拆解"}),
        409,
    )
    .await;
    let mut beat = json!({"id":lead,"lease":job["lease"],"context":"sdk-private","answer":"first","steps":[{"kind":"plan","text":"草稿"}]});
    post(&h, BEAT, "NODE", beat.clone(), 200).await;
    beat["answer"] = json!("替换");
    beat["steps"] = json!([]);
    post(&h, BEAT, "NODE", beat.clone(), 200).await;
    let snapshot = detail(&h, &group).await;
    assert_eq!(snapshot["turns"][0]["answer"], "替换");
    assert_eq!(snapshot["turns"][0]["steps"], json!([]));
    assert!(!snapshot.to_string().contains("sdk-private"));
    assert!(
        !snapshot
            .to_string()
            .contains(job["lease"].as_str().unwrap())
    );
    beat["context"] = json!("other-sdk");
    post(&h, BEAT, "NODE", beat, 409).await;
    post(&h, FINISH, "NODE", finish(&job), 200).await;
    post(&h, FINISH, "NODE", finish(&job), 409).await;
    let job = claim(&h).await;
    assert_eq!(job["id"], second);
    assert!(job.get("context").is_none());
    cmd(&h, json!({"type":"turn.cancel","id":second})).await;
    let cancel = post(
        &h,
        BEAT,
        "NODE",
        json!({"id":second,"lease":job["lease"]}),
        200,
    )
    .await;
    assert_eq!(cancel["cancel"], true);
    assert_eq!(
        post(&h, FINISH, "NODE", finish(&job), 200).await["status"],
        "cancelled"
    );
    assert_eq!(detail(&h, &group).await["session"]["paused"], true);
    cmd(&h, send(&group, "继续")).await;
    cmd(&h, send(&private, "单独规划")).await;
    let job = claim(&h).await;
    assert_eq!(job["sessionId"], private);
    assert!(job.get("context").is_none());
    post(&h, FINISH, "NODE", finish(&job), 200).await;
    cmd(&h, json!({"type":"session.pause","id":group,"value":false})).await;
    let job = claim(&h).await;
    assert_eq!(job["context"], "sdk-private");
    post(&h, FINISH, "NODE", finish(&job), 200).await;
    cmd(&h, json!({"type":"session.reset","id":group})).await;
    cmd(&h, send(&group, "重新开始")).await;
    assert!(claim(&h).await.get("context").is_none());
}

#[tokio::test]
async fn owner_expiry_and_failure_never_replay() {
    let (tmp, h) = fresh();
    let sid = session(&h, json!(["steward"])).await;
    cmd(&h, send(&sid, "first")).await;
    cmd(&h, send(&sid, "second")).await;
    let job = claim(&h).await;
    let id = job["id"].clone();
    let lease = job["lease"].clone();
    let mut partial = json!({"id":id,"lease":lease,"context":"first-binding","answer":"partial"});
    post(&h, BEAT, "NODE", partial.clone(), 200).await;
    partial["answer"] = json!("a".repeat(131073));
    post(&h, BEAT, "NODE", partial.clone(), 400).await;
    partial["answer"] = json!("");
    partial["steps"] = json!(vec![json!({"kind":"plan","text":"x"}); 81]);
    post(&h, BEAT, "NODE", partial, 400).await;
    let mut fake = finish(&job);
    fake["lease"] = json!("0".repeat(64));
    post(&h, FINISH, "NODE", fake, 409).await;
    h.db.lock()
        .unwrap()
        .execute("UPDATE nodes SET seen=1", [])
        .unwrap();
    post(&h, POLL, "NODE", poll("spare"), 409).await;
    h.db.lock()
        .unwrap()
        .execute("UPDATE turns SET expires=1 WHERE lease IS NOT NULL", [])
        .unwrap();
    drop(h);
    let h = host(tmp.path());
    post(&h, FINISH, "NODE", finish(&job), 409).await;
    let snap = detail(&h, &sid).await;
    assert_eq!(snap["turns"][0]["status"], "interrupted");
    assert_eq!(snap["turns"][0]["answer"], "partial");
    assert_eq!(snap["session"]["paused"], true);
    assert_eq!(snap["session"]["active"], false);
    assert_eq!(snap["session"]["queued"], 1);
    assert_eq!(get(&h, SPACE).await["engines"], json!([]));
    cmd(&h, json!({"type":"session.pause","id":sid,"value":false})).await;
    assert!(post(&h, POLL, "NODE", poll("spare"), 200).await.is_null());
    post(&h, POLL, "NODE", poll("desk"), 409).await;
    h.db.lock()
        .unwrap()
        .execute("UPDATE nodes SET seen=1", [])
        .unwrap();
    let next = claim(&h).await;
    assert_eq!(next["text"], "second");
    assert_eq!(next["context"], "first-binding");
    let mut failed = finish(&next);
    failed["status"] = json!("failed");
    failed["error"] = json!("raw provider error");
    post(&h, FINISH, "NODE", failed.clone(), 400).await;
    failed["error"] = json!("sdk_error");
    post(&h, FINISH, "NODE", failed, 200).await;
    let state = detail(&h, &sid).await;
    assert_eq!(state["session"]["paused"], true);
    assert_eq!(state["turns"][1]["error"], "sdk_error");
    assert_eq!(state["turns"][1]["usage"], json!({"input":100,"output":5}));
}

// Two independent SQLite connections process requests on separate threads as
// a stronger race fixture than the normal single-thread local Host.
fn race(
    hosts: &[Arc<Host>; 2],
    path: &'static str,
    token: &'static str,
    body: &str,
    id: &str,
) -> Vec<Value> {
    let gate = std::sync::Barrier::new(8);
    std::thread::scope(|s| {
        let mut work = vec![];
        for i in 0..8 {
            let h = hosts[i % 2].clone();
            let gate = &gate;
            work.push(s.spawn(move || {
                let rt = tokio::runtime::Builder::new_current_thread()
                    .enable_time()
                    .build()
                    .unwrap();
                gate.wait();
                rt.block_on(response(&h, request(path, token, body, id), 200))
            }));
        }
        work.into_iter().map(|w| w.join().unwrap()).collect()
    })
}
#[tokio::test]
async fn transactional_replay_and_concurrent_claims() {
    let (tmp, h) = fresh();
    let hosts = [h.clone(), host(tmp.path())];
    let sid = session(&h, json!(["steward"])).await;
    let body = send(&sid, "exact bytes").to_string();
    let id = key();
    let receipts = race(&hosts, COMMAND, "MEMBER", &body, &id);
    assert!(receipts.iter().all(|v| v == &receipts[0]));
    assert_eq!(detail(&h, &sid).await["session"]["turnCount"], 1);
    response(
        &h,
        request(COMMAND, "MEMBER", &format!("{body} "), &id),
        409,
    )
    .await;
    let second = response(&h, request(COMMAND, "ADMIN", &body, &id), 200).await;
    assert_ne!(receipts[0], second);
    let jobs = race(&hosts, POLL, "NODE", &poll("desk").to_string(), "");
    assert_eq!(jobs.iter().filter(|job| !job.is_null()).count(), 1);
    assert_eq!(
        jobs.iter().find(|j| !j.is_null()).unwrap()["id"],
        receipts[0]["id"]
    );
    drop(hosts);
    drop(h);
    let fresh = host(tmp.path());
    assert_eq!(
        response(&fresh, request(COMMAND, "MEMBER", &body, &id), 200).await,
        receipts[0]
    );
    assert!(claim(&fresh).await.is_null());
}

#[tokio::test]
async fn origin_static_files_and_credential_boundary() {
    let (tmp, h) = fresh();
    fs::create_dir_all(tmp.path().join("assets/apps")).unwrap();
    let module = format!("assets/apps/{}.mjs", "a".repeat(64));
    for (file, mime) in [
        ("index.html", "text/html"),
        ("assets/chunk.js", "text/javascript"),
        ("assets/style.css", "text/css"),
        ("assets/core.wasm", "application/wasm"),
        ("favicon.svg", "image/svg+xml"),
        ("assets/apps/catalog.json", "application/json"),
        (&module, "text/javascript"),
    ] {
        fs::write(tmp.path().join(file), b"fixture").unwrap();
        let path = if file == "index.html" {
            "/".into()
        } else {
            format!("/{file}")
        };
        let r = raw(&h, request(&path, "", "", ""), 200).await;
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert!(
            r.headers()[CONTENT_TYPE]
                .to_str()
                .unwrap()
                .starts_with(mime)
        );
        assert!(
            r.headers()["content-security-policy"]
                .to_str()
                .unwrap()
                .contains("'wasm-unsafe-eval'")
        );
    }
    for path in [
        "/test.sqlite",
        "/assets/.env",
        "/assets/../index.html",
        "/assets/%2E%2E/index.html",
        "/assets/file.sql",
        "/assets//chunk.js",
    ] {
        response(&h, request(path, "", "", ""), 404).await;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink("../test.sqlite", tmp.path().join("assets/symlink.js")).unwrap();
        symlink("apps", tmp.path().join("assets/links")).unwrap();
        fs::hard_link(
            tmp.path().join("index.html"),
            tmp.path().join("assets/hard.js"),
        )
        .unwrap();
        for path in [
            "/assets/symlink.js",
            "/assets/links/catalog.json",
            "/assets/hard.js",
        ] {
            response(&h, request(path, "", "", ""), 404).await;
        }
    }
    for (key, value) in [
        ("host", "other.example"),
        ("origin", "https://other.example"),
    ] {
        let mut r = request(SPACE, "ADMIN", "", "");
        r.headers_mut().insert(key, value.parse().unwrap());
        response(&h, r, 403).await;
    }
    let mut r = request(SPACE, "ADMIN", "", "");
    r.headers_mut()
        .append("authorization", "Bearer extra".parse().unwrap());
    response(&h, r, 400).await;
}
#[test]
fn no_foreign_databases_or_unsafe_configuration() {
    let tmp = TempDir::new().unwrap();
    let path = tmp.path().join("foreign.sqlite");
    Connection::open(&path)
        .unwrap()
        .execute("CREATE TABLE unrelated(id INTEGER)", [])
        .unwrap();
    let contents = fs::read(&path).unwrap();
    assert!(store::open(&path, &policy()).is_err());
    assert_eq!(fs::read(&path).unwrap(), contents);
    for (addr, url) in [
        ("0.0.0.0:4320", ORIGIN),
        ("127.0.0.1:4320", "http://remote.example"),
        ("127.0.0.1:4320", "https://danger@other.example"),
    ] {
        assert!(
            Policy::load(CONFIG.as_bytes(), url.into(), addr.parse().unwrap(), |s| {
                Some(s.repeat(9))
            })
            .is_err()
        );
    }
    assert!(
        Policy::load(
            CONFIG.as_bytes(),
            ORIGIN.into(),
            "127.0.0.1:4320".parse().unwrap(),
            |_| Some("x".repeat(64))
        )
        .is_err()
    );
}
