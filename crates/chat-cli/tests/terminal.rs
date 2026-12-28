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

async fn cli(args: &[&str], input: &str, replies: Vec<Value>) -> ResultPage {
    let tmp = tempfile::tempdir().unwrap();
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let key = tmp.path().join("owner.key");
    fs::write(&key, KEY).unwrap();
    fs::set_permissions(&key, fs::Permissions::from_mode(0o600)).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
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
    let output=timeout(Duration::from_secs(8),async{
        loop {
            let tcp=tokio::select! {
                output=&mut job => break output.unwrap(),
                connected=listener.accept()=>connected.unwrap().0,
            };
            let mut reader=BufReader::new(tcp);
            let mut line=String::new();
            reader.read_line(&mut line).await.unwrap();
            let mut req=Request{line:line.trim().into(),key:None,body:Value::Null,authorized:false};
            let mut size=0;
            loop {
                let mut line=String::new();
                reader.read_line(&mut line).await.unwrap();
                if line=="\r\n" {break;}
                let (key,value)=line.trim().split_once(": ").unwrap();
                match key.to_ascii_lowercase().as_str(){
                    "authorization"=>{assert!(value==format!("Bearer {KEY}"));req.authorized=true;},
                    "content-length"=>size=value.parse().unwrap(),
                    "idempotency-key"=>req.key=Some(value.into()),
                    _=>(),
                }
            }
            if size>0 {
                let mut body=vec![0u8;size];
                reader.read_exact(&mut body).await.unwrap();
                req.body=serde_json::from_slice(&body).unwrap();
            }
            let response=replies.get(requests.len()).cloned().unwrap_or(Value::Null).to_string();
            requests.push(req);
            reader.get_mut().write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",response.len()).as_bytes()).await.unwrap();
        }
    }).await.unwrap();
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
