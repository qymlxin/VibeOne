#![cfg(unix)]

use rustix::process::{Pid, Signal, kill_process};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Seek, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    os::unix::fs::{FileExt, MetadataExt, PermissionsExt, symlink},
    path::Path,
    process::{Child, Command, Output, Stdio},
    thread,
    time::Duration,
};
use tempfile::TempDir;
use uuid::Uuid;

const BINARY: &str = env!("CARGO_BIN_EXE_vibeone-local");
fn init(path: &Path) -> Output {
    Command::new(BINARY)
        .env_clear()
        .arg("init")
        .arg(path)
        .output()
        .unwrap()
}
fn token(path: &Path, name: &str) -> String {
    let key = fs::read_to_string(path.join(name)).unwrap();
    let key = key.trim_end();
    assert_eq!(key.len(), 64);
    assert!(key.bytes().all(|b| b.is_ascii_hexdigit()));
    key.to_owned()
}
fn permissions(path: &Path, mode: u32) {
    assert_eq!(fs::symlink_metadata(path).unwrap().mode() & 0o7777, mode);
}
fn safe_log(out: &Output, secrets: &[&str]) {
    for key in secrets {
        assert!(!String::from_utf8_lossy(&out.stdout).contains(key));
        assert!(!String::from_utf8_lossy(&out.stderr).contains(key));
    }
}
fn socket() -> SocketAddr {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
}
struct Running {
    addr: SocketAddr,
    child: Option<Child>,
    diagnostics: fs::File,
}
impl Drop for Running {
    fn drop(&mut self) {
        if let Some(child) = self.child.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
impl Running {
    fn start(mut command: Command, ok: bool) -> Self {
        // Keep the reservation-to-bind window exclusive across this test binary.
        static START: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = START.lock().unwrap();
        let addr = socket();
        let diagnostics = tempfile::tempfile().unwrap();
        let child = command
            .env("CHAT_LISTEN", addr.to_string())
            .env("CHAT_ORIGIN", format!("http://{addr}"))
            .stdout(Stdio::piped())
            .stderr(diagnostics.try_clone().unwrap())
            .spawn()
            .unwrap();
        let mut server = Self {
            addr,
            child: Some(child),
            diagnostics,
        };
        for _ in 0..200 {
            if let Some(status) = server.child.as_mut().unwrap().try_wait().unwrap() {
                assert!(!ok, "unexpected startup failure");
                assert_eq!(status.code(), Some(1));
                let mut diagnostic = String::new();
                server.diagnostics.rewind().unwrap();
                server.diagnostics.read_to_string(&mut diagnostic).unwrap();
                assert!(
                    diagnostic
                        .lines()
                        .any(|line| line == "Personal Host private directory validation failed."),
                    "the child did not reject the unsafe personal directory"
                );
                return server;
            }
            // Never probe a port until this exact child has reported readiness.
            let mut buffer = [0u8; 512];
            let n = server.diagnostics.read_at(&mut buffer, 0).unwrap();
            if ok
                && String::from_utf8_lossy(&buffer[..n])
                    .lines()
                    .any(|s| s == format!("VibeOne local Host listening on {addr}"))
            {
                assert_eq!(server.request("/healthz", "", None, 200)["status"], "ok");
                return server;
            }
            thread::sleep(Duration::from_millis(15));
        }
        assert!(ok, "unsafe directory was accepted or validation timed out");
        panic!("local host startup timeout")
    }
    fn directory(path: &Path, ok: bool) -> Self {
        let mut c = Command::new(BINARY);
        c.env_clear()
            .arg("serve")
            .arg(path)
            .env("CHAT_CONFIG", path.join("ignored.json"))
            .env("CHAT_DB", path.join("ignored.sqlite"))
            .env("CHAT_OWNER", "x".repeat(64))
            .env("CHAT_NODE", "y".repeat(64))
            .env("UNRELATED", "z".repeat(64));
        Self::start(c, ok)
    }
    fn request(&self, route: &str, key: &str, body: Option<&str>, expected: u16) -> Value {
        let mut tcp = TcpStream::connect(self.addr).unwrap();
        tcp.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let method = if body.is_some() { "POST" } else { "GET" };
        let body = body.unwrap_or("");
        let receipt = if route.ends_with("/lookup") {
            format!("Origin: http://{}", self.addr)
        } else {
            format!("Idempotency-Key: {}", Uuid::new_v4())
        };
        let wire = format!(
            "{method} {route} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {key}\r\nContent-Type: application/json\r\n{receipt}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            self.addr,
            body.len()
        );
        tcp.write_all(wire.as_bytes()).unwrap();
        // A rejected POST can close the socket with an unread request body.
        // Validate the full framed response without requiring a clean EOF.
        let mut reader = BufReader::new(tcp);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with(&format!("HTTP/1.1 {expected} ")));
        let mut length = None;
        loop {
            line.clear();
            assert!(reader.read_line(&mut line).unwrap() > 0);
            if line == "\r\n" {
                break;
            }
            let (name, value) = line.split_once(':').unwrap();
            assert!(!name.eq_ignore_ascii_case("transfer-encoding"));
            if name.eq_ignore_ascii_case("content-length") {
                assert!(length.is_none());
                length = Some(value.trim().parse::<usize>().unwrap());
            }
        }
        let length = length.unwrap();
        assert!((1..=64 * 1024).contains(&length));
        let mut data = vec![0; length];
        reader.read_exact(&mut data).unwrap();
        serde_json::from_slice(&data).unwrap()
    }
    fn stop(mut self, secrets: &[&str]) {
        let child = self.child.take().unwrap();
        kill_process(Pid::from_raw(child.id() as i32).unwrap(), Signal::TERM).unwrap();
        let mut output = child.wait_with_output().unwrap();
        self.diagnostics.rewind().unwrap();
        self.diagnostics.read_to_end(&mut output.stderr).unwrap();
        assert!(output.status.success());
        safe_log(&output, secrets);
    }
}

#[test]
fn one_initializer_wins_without_overwriting_anything() {
    let tmp = TempDir::new().unwrap();
    let root = tmp.path().join("新目录");
    let outputs = thread::scope(|s| {
        let threads: Vec<_> = (0..8).map(|_| s.spawn(|| init(&root))).collect();
        threads
            .into_iter()
            .map(|h| h.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert_eq!(outputs.iter().filter(|o| o.status.success()).count(), 1);
    let owner = token(&root, "owner.key");
    let node = token(&root, "node.key");
    assert!(owner != node);
    for output in outputs {
        safe_log(&output, &[&owner, &node]);
    }
    permissions(&root, 0o700);
    assert_eq!(fs::read_dir(&root).unwrap().count(), 3);
    for name in ["owner.key", "node.key", "host.json"] {
        permissions(&root.join(name), 0o600);
    }
    let config = fs::read_to_string(root.join("host.json")).unwrap();
    assert!(!config.contains(&owner) && !config.contains(&node));
    assert!(!init(&root).status.success());
    assert!(token(&root, "owner.key") == owner && token(&root, "node.key") == node);
    let existing = tmp.path().join("existing");
    fs::create_dir(&existing).unwrap();
    fs::write(existing.join("sentinel"), "kept").unwrap();
    assert!(!init(&existing).status.success());
    assert_eq!(fs::read_dir(&existing).unwrap().count(), 1);
    assert_eq!(
        fs::read_to_string(existing.join("sentinel")).unwrap(),
        "kept"
    );
    let link = tmp.path().join("link");
    symlink(&root, &link).unwrap();
    assert!(!init(&link).status.success());
    Running::directory(&link, false);
}

#[test]
fn private_keys_survive_restarts_and_never_fall_back_to_environment() {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("personal");
    assert!(init(&dir).status.success());
    let a = token(&dir, "owner.key");
    let b = token(&dir, "node.key");
    let server = Running::directory(&dir, true);
    let me = server.request("/v1/me", &a, None, 200);
    assert_eq!(me["host"], "local");
    assert_eq!(me["user"]["id"], "owner");
    assert_eq!(
        me["projects"],
        json!([{"id":"VO","name":"个人工作区","role":"admin"}])
    );
    let node = "/v1/nodes/VO/poll";
    let poll = Some(r#"{"instance":"local","engines":["codex"]}"#);
    server.request("/v1/me", &b, None, 401);
    server.request("/v1/me", &"x".repeat(64), None, 401);
    server.request(node, &a, poll, 401);
    server.request(node, &"y".repeat(64), poll, 401);
    assert!(server.request(node, &b, poll, 200).is_null());
    let command = "/v1/projects/VO/commands";
    let result = server.request(
        command,
        &a,
        Some(r#"{"type":"session.create","title":"本机会话","agentIds":["steward"]}"#),
        200,
    );
    let send = json!({"id":result["id"],"type":"turn.send","text":"模拟排队"});
    server.request(command, &a, Some(&send.to_string()), 200);
    let page = server.request(
        "/v1/projects/VO/lookup",
        &a,
        Some(r#"{"query":"模拟"}"#),
        200,
    );
    assert_eq!(page["items"][0]["seq"], 1);
    server.stop(&[&a, &b]);
    // A clean sole-owner stop must leave a checkpointed database for the
    // offline importer. Never remove SQLite sidecars from application code.
    assert!(!dir.join("chat.sqlite-wal").try_exists().unwrap());
    assert!(!dir.join("chat.sqlite-shm").try_exists().unwrap());
    permissions(&dir.join("chat.sqlite"), 0o600);
    assert!(!dir.join("ignored.sqlite").exists());
    let server = Running::directory(&dir, true);
    let space = server.request("/v1/projects/VO/space", &a, None, 200);
    assert_eq!(space["sessions"][0]["id"], result["id"]);
    assert_eq!(space["sessions"][0]["queued"], 1);
    server.stop(&[&a, &b]);
}

#[test]
fn rejects_missing_keys_changed_identity_links_and_unsafe_permissions() {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("private");
    assert!(init(&dir).status.success());
    let key = dir.join("owner.key");
    let copy = dir.join("copy");
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
    Running::directory(&dir, false);
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    fs::set_permissions(&key, fs::Permissions::from_mode(0o644)).unwrap();
    Running::directory(&dir, false);
    fs::set_permissions(&key, fs::Permissions::from_mode(0o600)).unwrap();
    fs::rename(&key, &copy).unwrap();
    Running::directory(&dir, false);
    symlink(&copy, &key).unwrap();
    Running::directory(&dir, false);
    fs::remove_file(&key).unwrap();
    fs::hard_link(&copy, &key).unwrap();
    Running::directory(&dir, false);
    fs::remove_file(&copy).unwrap();
    let config = dir.join("host.json");
    let text = fs::read_to_string(&config).unwrap();
    for wrong in [
        text.replace("CHAT_OWNER", "UNRELATED"),
        text.replace("owner", "visitor"),
    ] {
        fs::write(&config, wrong).unwrap();
        Running::directory(&dir, false);
    }
    fs::write(config, text).unwrap();
    symlink(&key, dir.join("chat.sqlite")).unwrap();
    Running::directory(&dir, false);
    assert_eq!(token(&dir, "owner.key").len(), 64);
}

#[test]
fn no_argument_mode_keeps_explicit_config_and_database() {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("personal");
    assert!(init(&dir).status.success());
    let config = dir.join("host.json");
    let db = tmp.path().join("other.sqlite");
    let mut command = Command::new(BINARY);
    let a = "A".repeat(64);
    let b = "B".repeat(64);
    command
        .env_clear()
        .env("CHAT_CONFIG", config)
        .env("CHAT_DB", &db)
        .env("CHAT_OWNER", &a)
        .env("CHAT_NODE", &b);
    let server = Running::start(command, true);
    server.request("/v1/me", &a, None, 200);
    server.request("/v1/me", &token(&dir, "owner.key"), None, 401);
    server.stop(&[&a, &b]);
    assert!(db.is_file() && !dir.join("chat.sqlite").exists());
}

#[test]
fn only_an_explicit_personal_launch_uses_the_desktop_lifetime_pipe() {
    let tmp = TempDir::new().unwrap();
    let dir = tmp.path().join("profile");
    assert!(init(&dir).status.success());
    let mut cli = Command::new(BINARY);
    cli.env_clear()
        .arg("serve")
        .arg(&dir)
        .arg("--until-stdin-closes");
    // A file, terminal or inherited /dev/null cannot supervise a desktop.
    let rejected = cli.stdin(Stdio::null()).output().unwrap();
    assert_eq!(rejected.status.code(), Some(1));
    assert!(!dir.join("chat.sqlite").exists());
    for unexpected in [false, true] {
        let mut cmd = Command::new(BINARY);
        cmd.env_clear()
            .arg("serve")
            .arg(&dir)
            .arg("--until-stdin-closes")
            .stdin(Stdio::piped());
        let mut server = Running::start(cmd, true);
        let child = server.child.as_mut().unwrap();
        let mut pipe = child.stdin.take().unwrap();
        if unexpected {
            pipe.write_all(b"x").unwrap()
        } else {
            drop(pipe)
        }
        for _ in 0..200 {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }
        assert!(
            child
                .try_wait()
                .unwrap()
                .is_some_and(|status| status.success())
        );
        assert!(!dir.join("chat.sqlite-wal").exists());
        assert!(!dir.join("chat.sqlite-shm").exists());
    }
    let mut basic = Command::new(BINARY);
    basic
        .env_clear()
        .arg("serve")
        .arg(&dir)
        .stdin(Stdio::piped());
    let mut server = Running::start(basic, true);
    drop(server.child.as_mut().unwrap().stdin.take());
    assert_eq!(server.request("/healthz", "", None, 200)["status"], "ok");
    server.stop(&[]);
}

#[test]
fn unsafe_desktop_launchers_fail_before_binding_or_issuing_an_owner() {
    let root = TempDir::new().unwrap();
    let data = root.path().join("private");
    let web = root.path().join("web");
    fs::create_dir(&web).unwrap();
    fs::write(web.join("index.html"), "offline").unwrap();
    assert!(init(&data).status.success());
    let command = || {
        let mut command = Command::new(BINARY);
        command
            .env_clear()
            .arg("serve")
            .arg(&data)
            .arg("--desktop")
            .env("HOME", root.path())
            .env("CHAT_LISTEN", "127.0.0.1:4331")
            .env("CHAT_WEB", &web)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        command
    };
    let refused = |cmd: &mut Command| {
        let out = cmd.output().unwrap();
        assert_eq!(out.status.code(), Some(1));
        assert!(out.stdout.is_empty());
        assert!(!data.join("chat.sqlite").exists());
        assert!(String::from_utf8_lossy(&out.stderr).contains("Local Host could not start"));
        safe_log(&out, &["synthetic-override"]);
    };
    for key in [
        "CHAT_CONFIG",
        "CHAT_ORIGIN",
        "CHAT_DB",
        "CHAT_OWNER",
        "CHAT_NODE",
        "CHAT_PROJECT",
    ] {
        refused(command().env(key, "synthetic-override"));
    }
    for address in [
        "localhost:4331",
        "127.0.0.1:4332",
        "[::1]:4331",
        "0.0.0.0:4331",
    ] {
        refused(command().env("CHAT_LISTEN", address));
    }
    refused(command().env_remove("CHAT_WEB"));
    refused(command().env("CHAT_WEB", "relative"));
    refused(command().env("CHAT_WEB", &data));
    refused(command().env("CHAT_WEB", root.path()));
    refused(command().stdin(Stdio::null()));
    let out = tempfile::tempfile().unwrap();
    refused(command().stdout(out.try_clone().unwrap()));
    assert_eq!(out.metadata().unwrap().len(), 0);
}
