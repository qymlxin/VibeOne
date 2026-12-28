//! All listeners, certificates and user keys here are ephemeral loopback fixtures.
use rcgen::generate_simple_self_signed;
use serde_json::json;
use std::{
    fs, os::unix::fs::PermissionsExt, path::Path, process::Command, sync::Arc, time::Duration,
};
use tempfile::TempDir;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::timeout,
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{ServerConfig, pki_types::PrivatePkcs8KeyDer},
};

const KEY: &str = "fixture-personal-server-user-0123456789";

fn profile(tmp: &TempDir, origin: &str, ca: Option<String>) -> std::path::PathBuf {
    let file = tmp.path().join("server.json");
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(
        &file,
        json!({"origin":origin,"key":KEY,"caPem":ca}).to_string(),
    )
    .unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    file
}

fn client(file: &Path, origin: &str) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vibeone-chat"));
    cmd.env_clear()
        .env("CHAT_ORIGIN", origin)
        .env("CHAT_SERVER_FILE", file)
        .env("HTTPS_PROXY", "http://127.0.0.1:1")
        .arg("projects");
    cmd
}

#[derive(Clone, Copy, PartialEq)]
enum Case {
    Ok,
    Redirect,
    UnknownCa,
    WrongName,
}

async fn exchange(case: Case) {
    let tmp = TempDir::new().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let authority = listener.local_addr().unwrap().to_string();
    let origin = format!("https://{authority}");
    let san = if case == Case::WrongName {
        "other.example.invalid"
    } else {
        "127.0.0.1"
    };
    let identity = generate_simple_self_signed(vec![san.to_string()]).unwrap();
    let pem = (case != Case::UnknownCa).then(|| identity.cert.pem());
    let pem_file = profile(&tmp, &origin, pem);
    let tls = ServerConfig::builder_with_provider(Arc::new(
        tokio_rustls::rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(
        vec![identity.cert.der().clone()],
        PrivatePkcs8KeyDer::from(identity.signing_key.serialize_der()).into(),
    )
    .unwrap();
    let mut cmd = client(&pem_file, &origin);
    let handle = tokio::task::spawn_blocking(move || cmd.output().unwrap());
    let (tcp, _) = listener.accept().await.unwrap();
    let stream = TlsAcceptor::from(Arc::new(tls)).accept(tcp).await;
    if matches!(case, Case::UnknownCa | Case::WrongName) {
        assert!(stream.is_err());
    } else {
        let mut stream = stream.unwrap();
        let mut bytes = Vec::new();
        while !bytes.ends_with(b"\r\n\r\n") {
            assert!(bytes.len() < 4096);
            bytes.push(stream.read_u8().await.unwrap());
        }
        let req = String::from_utf8(bytes).unwrap().to_lowercase();
        assert!(req.starts_with("get /v1/me http/1.1\r\n"));
        assert!(req.contains(&format!("\r\nhost: {authority}\r\n")));
        assert!(req.contains(&format!("\r\norigin: {origin}\r\n")));
        assert!(req.contains(&format!("\r\nauthorization: bearer {KEY}\r\n")));
        let body = r#"{"host":"server","projects":[{"id":"VO","name":"Draft","role":"viewer"}]}"#;
        let status = if case == Case::Redirect {
            "302 Found\r\nLocation: http://127.0.0.1:1/"
        } else {
            "200 OK"
        };
        stream
            .write_all(
                format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        stream.shutdown().await.unwrap();
    }
    let output = handle.await.unwrap();
    assert_eq!(
        output.status.success(),
        case == Case::Ok,
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    for bytes in [&output.stdout, &output.stderr] {
        let s = String::from_utf8_lossy(bytes);
        assert!(!s.contains(KEY) && !s.contains("BEGIN CERTIFICATE"));
    }
    if case == Case::Redirect {
        assert!(String::from_utf8_lossy(&output.stderr).contains("redirect"));
    }
}

#[tokio::test]
async fn verified_https_only_including_origin_and_name() {
    for case in [Case::Ok, Case::Redirect, Case::UnknownCa, Case::WrongName] {
        timeout(Duration::from_secs(5), exchange(case))
            .await
            .unwrap();
    }
}

#[test]
fn server_profiles_require_exact_origin_and_separate_files() {
    let tmp = TempDir::new().unwrap();
    let origin = "https://127.0.0.1:1";
    let file = profile(&tmp, origin, None);
    let rejected = |cmd: &mut Command| {
        let output = cmd.output().unwrap();
        let err = String::from_utf8_lossy(&output.stderr);
        assert!(!output.status.success() && output.stdout.is_empty() && !err.contains(KEY));
        assert!(!err.contains("unavailable"));
    };
    rejected(&mut client(&file, "https://127.0.0.1:2"));
    rejected(&mut client(&file, "http://127.0.0.1:1"));
    rejected(client(&file, origin).env("CHAT_KEY_FILE", &file));
    rejected(
        client(&file, origin)
            .env_remove("CHAT_SERVER_FILE")
            .env("CHAT_KEY_FILE", &file),
    );
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    rejected(&mut client(&file, origin));
    for name in ["owner.key", "node.key"] {
        let path = tmp.path().join(name);
        fs::rename(profile(&tmp, origin, None), &path).unwrap();
        rejected(&mut client(&path, origin));
    }
}
