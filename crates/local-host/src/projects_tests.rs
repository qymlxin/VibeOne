use super::*;
use crate::{app, personal, store};
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    sync::Arc,
};
use tempfile::TempDir;
use tower::ServiceExt;

const ADDRESS: &str = "127.0.0.1:4320";
const ORIGIN: &str = "http://127.0.0.1:4320";
const MANAGE: &str = "/v1/personal/projects";

struct Personal {
    _tmp: TempDir,
    dir: PathBuf,
    owner: String,
    host: Arc<Host>,
}
fn secret(path: &Path) -> String {
    fs::read_to_string(path).unwrap().trim_end().to_string()
}
fn open(dir: &Path) -> Arc<Host> {
    let (policy, path) = personal::load(dir, ORIGIN.to_owned(), ADDRESS.parse().unwrap()).unwrap();
    let db = store::open(&path, &policy).unwrap();
    Arc::new(Host::new(policy, db, None).unwrap())
}
impl Personal {
    fn new() -> Self {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("personal space");
        personal::init(&dir).unwrap();
        let host = open(&dir);
        Self {
            owner: secret(&dir.join("owner.key")),
            _tmp: tmp,
            dir,
            host,
        }
    }
    async fn owner(&self, path: &str, data: Value, want: u16) -> Value {
        call(&self.host, &self.owner, path, data, want).await
    }
    async fn create(&self, name: &str) -> String {
        let result = self
            .owner(MANAGE, json!({"action":"create","name":name}), 200)
            .await;
        assert_eq!(result.as_object().unwrap().len(), 1);
        let id = result["id"].as_str().unwrap();
        assert!(valid_id(id));
        id.into()
    }
    fn key_path(&self, project: &str) -> PathBuf {
        self.dir.join(format!("node.{project}.key"))
    }
    fn key_count(&self) -> usize {
        fs::read_dir(&self.dir)
            .unwrap()
            .flatten()
            .filter(|f| f.file_name().to_string_lossy().starts_with("node."))
            .count()
    }
}
fn request(token: &str, path: &str, data: Value) -> Request<Body> {
    let mut builder = Request::builder()
        .uri(path)
        .header("host", ADDRESS)
        .header("origin", ORIGIN)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json");
    if data.is_null() {
        return builder.body(Body::empty()).unwrap();
    }
    if !path.starts_with("/v1/nodes/") && !path.ends_with("/lookup") {
        builder = builder.header("idempotency-key", Uuid::new_v4().to_string())
    }
    builder
        .method("POST")
        .body(Body::from(data.to_string()))
        .unwrap()
}
async fn send(host: &Arc<Host>, r: Request<Body>, status: u16) -> Value {
    let response = app(host.clone()).oneshot(r).await.unwrap();
    assert_eq!(response.status().as_u16(), status);
    serde_json::from_slice(&to_bytes(response.into_body(), 1 << 20).await.unwrap()).unwrap()
}
async fn call(host: &Arc<Host>, token: &str, path: &str, data: Value, status: u16) -> Value {
    send(host, request(token, path, data), status).await
}

#[tokio::test]
async fn owner_creates_an_isolated_steward_and_replays_without_another_file() {
    let f = Personal::new();
    let profile = f.owner("/v1/me", Value::Null, 200).await;
    assert_eq!(profile["personalProjects"], true);
    assert_eq!(profile["projects"].as_array().unwrap().len(), 1);
    let config = fs::read(f.dir.join("host.json")).unwrap();
    let start = json!({"action":"create","name":"Platform"});
    let original = request(&f.owner, MANAGE, start.clone());
    let key = original.headers()["idempotency-key"].clone();
    let first = send(&f.host, original, 200).await;
    let id = first["id"].as_str().unwrap();
    assert!(valid_id(id));
    let mut retry = request(&f.owner, MANAGE, start);
    retry.headers_mut().insert("idempotency-key", key.clone());
    let second = open(&f.dir);
    assert_eq!(send(&second, retry, 200).await, first);
    let mut mismatch = request(
        &f.owner,
        MANAGE,
        json!({"action":"create","name":"Different"}),
    );
    mismatch.headers_mut().insert("idempotency-key", key);
    send(&second, mismatch, 409).await;
    for name in ["platform", "个人工作区"] {
        f.owner(MANAGE, json!({"action":"create","name":name}), 409)
            .await;
    }
    assert_eq!(f.key_count(), 2);
    assert_eq!(config, fs::read(f.dir.join("host.json")).unwrap());
    assert_eq!(
        fs::metadata(f.key_path(id)).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let key = secret(&f.key_path(id));
    assert!(key != f.owner && key != secret(&f.dir.join("node.key")));
    let list = f.owner(MANAGE, Value::Null, 200).await;
    assert_eq!(
        list,
        json!({"projects":[{"id":id,"name":"Platform","archived":false,"revision":1}]})
    );
    let me = call(&second, &f.owner, "/v1/me", Value::Null, 200).await;
    assert_eq!(me["projects"][1]["id"], id);
    assert!(!me.to_string().contains(&key));
    let space = f
        .owner(&format!("/v1/projects/{id}/space"), Value::Null, 200)
        .await;
    assert_eq!(space["agents"][0]["id"], "steward");
    assert_eq!(space["agents"][0]["fixed"], true);
    assert_eq!(space["sessions"], json!([]));
    let rename = json!({"action":"rename","id":id,"name":"New","revision":1});
    f.owner(MANAGE, rename.clone(), 200).await;
    call(&second, &f.owner, MANAGE, rename, 409).await;
    assert_eq!(
        f.owner("/v1/me", Value::Null, 200).await["projects"][1]["name"],
        "New"
    );
    assert!(key == secret(&f.key_path(id)));
}

#[tokio::test]
async fn nodes_history_and_devices_stay_in_one_active_project() {
    let f = Personal::new();
    let a = f.create("A").await;
    let b = f.create("B").await;
    let ka = secret(&f.key_path(&a));
    let kb = secret(&f.key_path(&b));
    assert!(ka != kb);
    let path = |p: &str, op: &str| format!("/v1/projects/{p}/{op}");
    let poll = |p: &str| format!("/v1/nodes/{p}/poll");
    let work = json!({"instance":"test","engines":["codex"]});
    for key in [&f.owner, &kb, &secret(&f.dir.join("node.key"))] {
        call(&f.host, key, &poll(&a), work.clone(), 401).await;
    }
    call(&f.host, &ka, MANAGE, Value::Null, 401).await;
    call(&f.host, &ka, &poll("VO"), work.clone(), 401).await;
    call(&f.host, &ka, &poll(&b), work.clone(), 401).await;
    let create = json!({"type":"session.create","title":"Private","agentIds":["steward"]});
    let s = f.owner(&path(&a, "commands"), create.clone(), 200).await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let send_a = json!({"id":s,"type":"turn.send","text":"work"});
    f.owner(&path(&a, "commands"), send_a.clone(), 200).await;
    f.owner(&path(&b, "commands"), send_a.clone(), 404).await;
    let history = format!("sessions/{s}");
    f.owner(&path(&b, &history), Value::Null, 404).await;
    let archive = json!({"action":"archive","id":a,"revision":1});
    f.owner(MANAGE, archive.clone(), 409).await;
    let job = call(&f.host, &ka, &poll(&a), work.clone(), 200).await;
    f.owner(MANAGE, archive.clone(), 409).await;
    let done = json!({"id":job["id"],"lease":job["lease"],"status":"succeeded","steps":[],"answer":"complete","context":"first-context"});
    call(&f.host, &ka, &format!("/v1/nodes/{a}/finish"), done, 200).await;
    let sb = f.owner(&path(&b, "commands"), create, 200).await;
    f.owner(
        &path(&b, "commands"),
        json!({"id":sb["id"],"type":"turn.send","text":"separate"}),
        200,
    )
    .await;
    let other = call(&f.host, &kb, &poll(&b), work.clone(), 200).await;
    assert!(other.get("context").is_none());
    let invitation = f
        .owner(&path(&a, "devices"), json!({"action":"start"}), 200)
        .await;
    let peer = open(&f.dir);
    let report = path(&a, "resources/insights/current");
    let records = path(&a, "resources/records/notes");
    let save = json!({"type":"record.save","collection":"notes","id":Uuid::new_v4().to_string(),"previous":"","value":"belongs to A"});
    f.owner(&path(&a, "commands"), save.clone(), 200).await;
    assert_eq!(
        f.owner(&path(&b, "resources/records/notes"), Value::Null, 200)
            .await,
        json!({"items":[]})
    );
    let metrics = f.owner(&report, Value::Null, 200).await;
    assert_eq!(metrics["members"], 1);
    assert_eq!(metrics["total"]["turns"], 1);
    let lookup = path(&a, "lookup");
    let result = f.owner(&lookup, json!({"query":"complete"}), 200).await;
    assert_eq!(result["items"][0]["sessionId"], s);
    f.owner(MANAGE, archive, 200).await;
    call(&peer, &f.owner, &records, Value::Null, 403).await;
    call(&peer, &f.owner, &path(&a, "commands"), save, 403).await;
    call(&peer, &f.owner, &lookup, json!({"query":"complete"}), 403).await;
    call(&peer, &f.owner, &report, Value::Null, 403).await;
    call(&peer, &ka, &poll(&a), work.clone(), 401).await;
    for op in ["space", &history, "resources/library/0", "devices"] {
        call(&peer, &f.owner, &path(&a, op), Value::Null, 403).await;
    }
    call(&peer, &f.owner, &path(&a, "commands"), send_a.clone(), 403).await;
    f.owner(MANAGE, json!({"action":"create","name":"A"}), 409)
        .await;
    f.owner(MANAGE, json!({"action":"restore","id":a,"revision":2}), 200)
        .await;
    let mut req = request(
        "",
        "/v1/devices/claim",
        json!({"code":invitation["code"],"name":"test"}),
    );
    req.headers_mut().remove("authorization");
    req.headers_mut().remove("idempotency-key");
    send(&peer, req, 401).await;
    let old = call(&peer, &f.owner, &path(&a, &history), Value::Null, 200).await;
    assert_eq!(
        call(&peer, &f.owner, &records, Value::Null, 200).await["items"][0]["value"],
        "belongs to A"
    );
    assert_eq!(old["turns"][0]["answer"], "complete");
    let state = f.owner(&path(&a, "space"), Value::Null, 200).await;
    assert_eq!(state["engines"], json!([]));
    f.owner(&path(&a, "commands"), send_a, 200).await;
    let resume = call(&peer, &ka, &poll(&a), work, 200).await;
    assert_eq!(resume["context"], "first-context");
}

#[tokio::test]
async fn reject_bad_registration_and_insecure_project_keys() {
    let f = Personal::new();
    let start = json!({"action":"create","name":"A"});
    for name in ["", " foo", "foo ", "x\nx", "a\u{202e}foo", &"x".repeat(121)] {
        f.owner(MANAGE, json!({"action":"create","name":name}), 400)
            .await;
    }
    for field in ["owner", "key", "root", "project"] {
        let mut data = start.clone();
        data[field] = json!("attacker");
        f.owner(MANAGE, data, 400).await;
    }
    for (header, target) in [("origin", 403), ("idempotency-key", 400)] {
        let mut req = request(&f.owner, MANAGE, start.clone());
        req.headers_mut().remove(header);
        send(&f.host, req, target).await;
    }
    f.owner(
        MANAGE,
        json!({"action":"archive","id":"VO","revision":1}),
        400,
    )
    .await;
    f.owner(&format!("{MANAGE}?query"), Value::Null, 400).await;
    assert_eq!(f.key_count(), 1);
    let id = f.create("A").await;
    let path = f.key_path(&id);
    let key = secret(&path);
    let poll = format!("/v1/nodes/{id}/poll");
    let work = json!({"instance":"test","engines":["codex"]});
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    call(&f.host, &key, &poll, work.clone(), 401).await;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    let copy = f.dir.join("moved");
    fs::hard_link(&path, &copy).unwrap();
    call(&f.host, &key, &poll, work.clone(), 401).await;
    fs::remove_file(&path).unwrap();
    symlink(&copy, &path).unwrap();
    call(&f.host, &key, &poll, work.clone(), 401).await;
    fs::remove_file(&path).unwrap();
    call(&f.host, &key, &poll, work.clone(), 401).await;
    fs::rename(copy, path).unwrap();
    call(&f.host, &key, &poll, work, 200).await;
}

#[tokio::test]
async fn identical_explicit_configuration_cannot_manage_registered_projects() {
    let f = Personal::new();
    let id = f.create("Managed").await;
    let cfg = fs::read(f.dir.join("host.json")).unwrap();
    let policy = Policy::load(&cfg, ORIGIN.into(), ADDRESS.parse().unwrap(), |name| {
        Some(secret(&f.dir.join(if name == "CHAT_OWNER" {
            "owner.key"
        } else {
            "node.key"
        })))
    })
    .unwrap();
    let db = store::open(&f.dir.join("chat.sqlite"), &policy).unwrap();
    let explicit = Arc::new(Host::new(policy, db, None).unwrap());
    let profile = call(&explicit, &f.owner, "/v1/me", Value::Null, 200).await;
    assert!(profile.get("personalProjects").is_none());
    assert_eq!(profile["projects"].as_array().unwrap().len(), 1);
    call(&explicit, &f.owner, MANAGE, Value::Null, 403).await;
    call(
        &explicit,
        &f.owner,
        MANAGE,
        json!({"action":"create","name":"Elsewhere"}),
        403,
    )
    .await;
    call(
        &explicit,
        &f.owner,
        &format!("/v1/projects/{id}/space"),
        Value::Null,
        403,
    )
    .await;
}

#[tokio::test]
async fn a_project_node_key_must_never_become_a_primary_or_default_key() {
    let f = Personal::new();
    let id = f.create("One").await;
    let project = f.key_path(&id);
    for target in ["owner.key", "node.key"] {
        let file = f.dir.join(target);
        let original = fs::read(&file).unwrap();
        fs::copy(&project, &file).unwrap();
        let (policy, path) =
            personal::load(&f.dir, ORIGIN.to_string(), ADDRESS.parse().unwrap()).unwrap();
        let db = store::open(&path, &policy).unwrap();
        assert_eq!(install(&db, &policy), Err(Error::Invalid));
        fs::write(file, original).unwrap();
    }
}
