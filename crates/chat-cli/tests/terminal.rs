//! Exercise the real binary against a short-lived VibeOne HTTP fixture.
//! No credentials, workspaces or execution nodes from the machine are used.
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    process::{Command, Stdio},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::timeout,
};

const SESSION: &str = "6001c8dd-a87e-4064-bfb2-c4380f972099";
const TURN: &str = "bcd2730e-46d5-4847-8f80-5dee6bb628da";
const NEXT: &str = "c98a027d-ec10-4b1a-be28-76eee28d1106";
const KEY: &str = "fixture-only-private-human-chat-0123456789";

struct Request {
    line: String,
    key: Option<String>,
    body: Value,
    authorized: bool,
}

struct ResultPage {
    stdout: String,
    stderr: String,
    success: bool,
    requests: Vec<Request>,
}

fn me(role: &str) -> Value {
    json!({"host":"local","user":{"id":"owner","name":"Test"},
        "projects":[{"id":"VO","name":"Draft","role":role}]})
}

fn session() -> Value {
    json!({"id":SESSION,"title":"Review","agentIds":["steward"],"queued":2,
        "turnCount":5,"pinned":true,"paused":true,"archived":false,"active":false,"updatedAt":1234})
}

async fn exchange(tcp: tokio::net::TcpStream, reply: Option<Value>) -> Request {
    let mut reader = BufReader::new(tcp);
    let mut line = String::new();
    reader.read_line(&mut line).await.unwrap();
    let mut req = Request {
        line: line.trim().into(),
        key: None,
        body: Value::Null,
        authorized: false,
    };
    let mut size = 0;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).await.unwrap();
        if line == "\r\n" {
            break;
        }
        let (key, value) = line.trim().split_once(": ").unwrap();
        match key.to_ascii_lowercase().as_str() {
            "authorization" => {
                assert!(value == format!("Bearer {KEY}"));
                req.authorized = true;
            }
            "content-length" => size = value.parse().unwrap(),
            "idempotency-key" => req.key = Some(value.into()),
            _ => (),
        }
    }
    if size > 0 {
        let mut body = vec![0u8; size];
        reader.read_exact(&mut body).await.unwrap();
        req.body = serde_json::from_slice(&body).unwrap();
    }
    if let Some(reply) = reply {
        let response = reply.to_string();
        reader
            .get_mut()
            .write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
                    response.len()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
    }
    req
}

async fn cli(args: &[&str], input: &str, replies: Vec<Value>) -> ResultPage {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    cli_at(&listener, args, input, replies).await
}

async fn cli_at(
    listener: &TcpListener,
    args: &[&str],
    input: &str,
    replies: Vec<Value>,
) -> ResultPage {
    let tmp = tempfile::tempdir().unwrap();
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let key = tmp.path().join("owner.key");
    fs::write(&key, KEY).unwrap();
    fs::set_permissions(&key, fs::Permissions::from_mode(0o600)).unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-chat"));
    cmd.env_clear()
        .env("CHAT_KEY_FILE", &key)
        .env(
            "CHAT_ORIGIN",
            format!("http://{}", listener.local_addr().unwrap()),
        )
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let data = input.as_bytes().to_vec();
    let mut job = tokio::task::spawn_blocking(move || {
        let mut child = cmd.spawn().unwrap();
        let _ = child.stdin.take().unwrap().write_all(&data);
        child.wait_with_output().unwrap()
    });
    let mut requests = Vec::new();
    let output = timeout(Duration::from_secs(8), async {
        loop {
            let tcp = tokio::select! {
                output=&mut job => break output.unwrap(),
                connected=listener.accept()=>connected.unwrap().0,
            };
            let reply = replies.get(requests.len()).cloned().unwrap_or(Value::Null);
            requests.push(exchange(tcp, Some(reply)).await);
        }
    })
    .await
    .unwrap();
    let stdout = String::from_utf8(output.stdout).unwrap();
    let stderr = String::from_utf8(output.stderr).unwrap();
    for s in [&stdout, &stderr] {
        assert!(!s.contains(KEY) && !s.contains(['\x1b', '\u{202e}']));
    }
    ResultPage {
        stdout,
        stderr,
        requests,
        success: output.status.success(),
    }
}

#[tokio::test]
async fn reports_roles_queue_counts_and_uses_only_host_reads() {
    let space = json!({"sessions":[session()],"agents":[{"id":"steward","name":"Test","engine":"codex"}],"engines":["claude"]});
    let p = cli(&["status", "VO"], "", vec![me("viewer"), space.clone()]).await;
    assert!(p.success, "{}", p.stderr);
    assert!(
        p.stdout.contains("host=local")
            && p.stdout.contains("role=viewer")
            && p.stdout.contains("queued=2")
            && p.stdout.contains("claude")
    );
    assert_eq!(p.requests.len(), 2);
    assert!(p.requests.iter().all(|r| r.line.starts_with("GET ")
        && r.authorized
        && r.key.is_none()
        && r.body.is_null()));
    let p = cli(&["list", "VO"], "", vec![me("member"), space]).await;
    assert!(p.success);
    assert!(
        p.stdout.contains("turns=5") && p.stdout.contains("pinned") && p.stdout.contains("paused")
    );
    let p = cli(&["status"], "", vec![me("member")]).await;
    assert!(p.success && p.stdout.contains("projects=1"));
}

#[tokio::test]
async fn history_handles_old_and_new_turns_without_exposing_private_state() {
    let mut old = json!({"id":TURN,"seq":3,"author":"A","text":"Hi","status":"succeeded",
        "agentId":"steward","answer":"OK","steps":[{"kind":"notice","text":"\u{001b}[31mnote"}],
        "usage":{"input":7,"output":9},"context":"fixture-context-never-print"});
    let mut new = old.clone();
    old["error"] = json!("cancelled");
    new["id"] = json!(NEXT);
    new["seq"] = json!(4);
    new["dispatch"] = json!({"id":NEXT,"index":1,"total":2,"images":1,"effort":"medium"});
    let page = json!({"session":session(),"turns":[old,new],"hasMore":true});
    let p = cli(
        &["history", "VO", SESSION, "5"],
        "",
        vec![me("viewer"), page],
    )
    .await;
    assert!(p.success, "{}", p.stderr);
    for expected in [
        TURN,
        NEXT,
        "note",
        "medium",
        "1/2",
        "images=1",
        "input=7",
        "output=9",
        "cancelled",
        "before 3",
    ] {
        assert!(p.stdout.contains(expected), "{expected}");
    }
    assert!(!p.stdout.contains("fixture-context"));
    assert!(p.requests[1].line.ends_with("?limit=32&before=5 HTTP/1.1"));
}

async fn submitted(args: &[&str], input: &str, body: Value) {
    let p = cli(args, input, vec![me("admin"), json!({"id":TURN})]).await;
    assert!(p.success, "{}", p.stderr);
    assert_eq!(p.stdout.trim(), TURN);
    assert_eq!(p.requests.len(), 2);
    let req = &p.requests[1];
    assert!(req.authorized);
    assert_eq!(req.line, "POST /v1/projects/VO/commands HTTP/1.1");
    let token = req.key.as_deref().unwrap();
    assert!(uuid::Uuid::parse_str(token).is_ok());
    assert!(p.stderr.contains(token));
    assert_eq!(req.body, body);
    if !input.is_empty() {
        assert!(!p.stdout.contains(input) && !p.stderr.contains(input));
    }
    if args.first() == Some(&"--retry") {
        assert_eq!(args[1], token);
    }
}

async fn rejected(args: &[&str], input: &str, role: &str) {
    let p = cli(args, input, vec![me(role)]).await;
    assert!(!p.success && p.stdout.is_empty(), "{args:?}");
    assert!(
        p.requests
            .iter()
            .all(|r| r.line == "GET /v1/me HTTP/1.1" && r.body.is_null())
    );
}

#[tokio::test]
async fn session_controls_are_explicit_and_replayable() {
    for (cmd, property, value) in [
        ("pin", "session.pin", true),
        ("unpin", "session.pin", false),
        ("archive", "session.archive", true),
        ("restore", "session.archive", false),
        ("pause", "session.pause", true),
        ("resume", "session.pause", false),
    ] {
        submitted(
            &["--retry", NEXT, cmd, "VO", SESSION],
            "",
            json!({"type":property,"value":value,"id":SESSION}),
        )
        .await;
    }
    submitted(
        &["rename", "VO", SESSION, "Roadmap"],
        "",
        json!({"type":"session.rename","id":SESSION,"title":"Roadmap"}),
    )
    .await;
    submitted(&["members","VO",SESSION,"steward",&format!("{NEXT},steward")],"",json!({"type":"session.members","id":SESSION,"previous":["steward"],"agentIds":[NEXT,"steward"]})).await;
    submitted(
        &["reset", "VO", SESSION, "--forget-context"],
        "",
        json!({"type":"session.reset","id":SESSION}),
    )
    .await;
    submitted(
        &["clear", "VO", SESSION, "5"],
        "",
        json!({"type":"session.clear","id":SESSION,"turnCount":5}),
    )
    .await;
    submitted(
        &["cancel", "VO", TURN],
        "",
        json!({"type":"turn.cancel","id":TURN}),
    )
    .await;
    submitted(
        &["new", "VO", "steward", "Title"],
        "",
        json!({"type":"session.create","title":"Title","agentIds":["steward"]}),
    )
    .await;
    submitted(
        &["send", "VO", SESSION, "steward"],
        "A\nB\n",
        json!({"type":"turn.send","id":SESSION,"text":"A\nB\n","agentId":"steward"}),
    )
    .await;
}

#[tokio::test]
async fn unsafe_session_commands_never_post() {
    rejected(&["pause", "VO", SESSION], "", "viewer").await;
    rejected(&["clear", "VO", SESSION, "-1"], "", "member").await;
    rejected(&["clear", "VO", SESSION, "0x10"], "", "admin").await;
    rejected(&["reset", "VO", SESSION], "", "member").await;
    rejected(
        &["members", "VO", SESSION, "steward", "steward,steward"],
        "",
        "member",
    )
    .await;
    rejected(&["rename", "VO", SESSION, "title\u{202e}"], "", "member").await;
    rejected(&["--retry", NEXT, "status", "VO"], "", "member").await;
    rejected(&["cancel", "VO", "steward"], "", "member").await;
    rejected(
        &["send", "VO", SESSION, "steward"],
        &"x".repeat(32001),
        "admin",
    )
    .await;
}

#[tokio::test]
async fn administrators_manage_only_supported_nonfixed_agents() {
    submitted(
        &["agent-new", "VO", "codex", "Reviewer"],
        "Review carefully",
        json!({"type":"agent.create","name":"Reviewer","engine":"codex","role":"Review carefully"}),
    )
    .await;
    submitted(
        &["agent-edit", "VO", NEXT, "Reviewer"],
        "Review carefully",
        json!({"type":"agent.edit","name":"Reviewer","id":NEXT,"role":"Review carefully"}),
    )
    .await;
    submitted(
        &["agent-remove", "VO", NEXT, "--confirm-remove"],
        "",
        json!({"type":"agent.remove","id":NEXT}),
    )
    .await;
    rejected(
        &["agent-new", "VO", "codex", "Reviewer"],
        "Sample role",
        "member",
    )
    .await;
    rejected(
        &["agent-new", "VO", "unknown", "Reviewer"],
        "Sample role",
        "admin",
    )
    .await;
    rejected(
        &["agent-new", "VO", "claude", "Reviewer"],
        &"x".repeat(2049),
        "admin",
    )
    .await;
    rejected(
        &["agent-edit", "VO", "steward", "Updated"],
        "Sample role",
        "admin",
    )
    .await;
    rejected(&["agent-remove", "VO", NEXT], "", "admin").await;
}

#[path = "cases/queue.rs"]
mod queue;

#[path = "cases/library.rs"]
mod library;

#[path = "cases/catalog.rs"]
mod catalog;

#[path = "cases/personal.rs"]
mod personal;

#[path = "cases/decisions.rs"]
mod decisions;

#[path = "cases/lookup.rs"]
mod lookup;

#[path = "cases/teams.rs"]
mod teams;
