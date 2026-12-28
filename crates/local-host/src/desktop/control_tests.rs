use super::*;
use crate::store;
use std::{os::unix::net::UnixListener, sync::Arc};
use tokio::io::{AsyncBufReadExt, BufReader, duplex};

fn fixture() -> (tempfile::TempDir, Arc<Host>) {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("data");
    personal::init(&dir).unwrap();
    let (policy, path) = personal::load_as(
        &dir,
        "http://127.0.0.1:4331".into(),
        "127.0.0.1:4331".parse().unwrap(),
        Some(&"owner".repeat(12)),
    )
    .unwrap();
    let db = store::open(&path, &policy).unwrap();
    (tmp, Arc::new(Host::new(policy, db, None).unwrap()))
}

fn enable(project: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({"action":"enable","project":project,"engines":["codex"]})).unwrap()
}

#[tokio::test]
async fn refuses_named_endpoints_and_file_redirection() {
    let (a, b) = UnixStream::pair().unwrap();
    assert!(matches!(pipe(&a), Ok(Pipe::Socket(_))));
    assert!(matches!(pipe(&b), Ok(Pipe::Socket(_))));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("socket");
    let listener = UnixListener::bind(&path).unwrap();
    let client = UnixStream::connect(&path).unwrap();
    let (peer, _) = listener.accept().unwrap();
    assert!(pipe(&client).is_err());
    assert!(pipe(peer).is_err());
    assert!(pipe(tempfile::tempfile().unwrap()).is_err());
}

#[tokio::test]
async fn start_has_exact_output_and_bounded_lines_in_both_directions() {
    let (_dir, host) = fixture();
    let (input, mut write) = duplex(128);
    let (output, read) = duplex(256);
    let mut replies = BufReader::new(read).lines();
    let mut channel = Control {
        input: Box::new(input),
        output: Box::new(output),
        owner: personal::session_key().unwrap(),
    };
    channel.ready().await.unwrap();
    assert!(channel.owner.is_empty());
    let task = tokio::spawn(async move { channel.listen(&host).await });
    let read = |line: String| serde_json::from_str::<Value>(&line).unwrap();
    let ready = read(replies.next_line().await.unwrap().unwrap());
    assert_eq!(ready.as_object().unwrap().len(), 2);
    assert_eq!(ready["type"], "ready");
    let owner = ready["owner"].as_str().unwrap();
    assert_eq!(owner.len(), 64);
    let mut oversized = vec![b' '; MAX_LINE];
    oversized.extend(enable("VO"));
    oversized.push(b'\n');
    write.write_all(&oversized).await.unwrap();
    assert_eq!(
        read(replies.next_line().await.unwrap().unwrap()),
        json!({"type":"error","reason":"invalid"})
    );
    let mut frames = enable("VO");
    frames.extend(b"\n{\"action\":\"disable\"}\n");
    write.write_all(&frames[..4]).await.unwrap();
    write.write_all(&frames[4..]).await.unwrap();
    let enabled = read(replies.next_line().await.unwrap().unwrap());
    assert_eq!(enabled.as_object().unwrap().len(), 2);
    assert_eq!(enabled["type"], "enabled");
    let worker = enabled["worker"].as_str().unwrap();
    assert!(worker.len() == 64 && worker != owner);
    assert!(
        worker
            .bytes()
            .chain(owner.bytes())
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    );
    assert_eq!(
        read(replies.next_line().await.unwrap().unwrap()),
        json!({"type":"disabled"})
    );
    write.write_all(&enable("VO")).await.unwrap(); // EOF must discard an incomplete command.
    drop(write);
    task.await.unwrap().unwrap();
    assert!(replies.next_line().await.unwrap().is_none());
}

#[tokio::test]
async fn invalid_input_and_competing_registration_never_issue_a_grant() {
    let (_dir, h) = fixture();
    for value in [
        json!({"action":"enable","project":"VO","engines":[]}),
        json!({"action":"enable","project":"VO","engines":["other"]}),
        json!({"action":"enable","project":"VO","engines":["claude","codex"]}),
        json!({"action":"enable","project":"VO","engines":["codex","codex"]}),
        json!({"action":"enable","project":"VO","engines":["codex"],"directory":"unknown"}),
        json!({"action":"disable","project":"VO"}),
        json!({"action":"enable","project":"VO","engines":null}),
    ] {
        assert!(matches!(
            command(&h, value.to_string().as_bytes()),
            Err(Error::Invalid)
        ));
    }
    assert!(matches!(
        command(&h, br#"{"action":"disable","action":"enable"}"#),
        Err(Error::Invalid)
    ));
    for project in ["other", "P", "P00000000000000000000000000000000"] {
        assert!(matches!(
            command(&h, &enable(project)),
            Err(Error::Forbidden)
        ));
    }
    h.transaction(|db, now| {
        db.execute("INSERT INTO nodes VALUES('VO','other','[]',?1)", [now])?;
        assert!(!h.runner_visible(db, "VO")?);
        Ok(())
    })
    .unwrap();
    assert!(matches!(command(&h, &enable("VO")), Err(Error::Conflict)));
    h.transaction(|db, now| {
        db.execute("UPDATE nodes SET seen=?1", [now - 45_000])?;
        Ok(())
    })
    .unwrap();
    let first = command(&h, &enable("VO")).unwrap();
    assert!(matches!(command(&h, &enable("VO")), Err(Error::Conflict)));
    for _ in 0..2 {
        assert_eq!(
            command(&h, br#"{"action":"disable"}"#).unwrap(),
            json!({"type":"disabled"})
        );
    }
    let second = command(&h, &enable("VO")).unwrap();
    assert!(first["worker"] != second["worker"]);
}
