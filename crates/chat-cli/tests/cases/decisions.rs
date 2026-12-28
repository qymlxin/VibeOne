use super::*;

fn inbox() -> Value {
    json!({"now":1000,
        "items":[{"turnId":TURN,"sessionId":SESSION,"expiresAt":61000,
            "request":{"id":NEXT,"tool":"Write","path":"docs/review.md","bytes":96,"removed":0,"all":false}
        }],
        "recent":[{"id":SESSION,"turnId":TURN,"sessionId":SESSION,"updatedAt":600,"tool":"Edit","state":"cancelled"}]})
}

#[tokio::test]
async fn listing_requests_only_reads_safe_pending_and_recent_summaries() {
    let p = cli(&["inbox", "VO"], "", vec![me("member"), inbox()]).await;
    assert!(p.success, "{}", p.stderr);
    for item in [
        NEXT,
        "Write",
        "docs/review.md",
        "96 bytes",
        "60s",
        "cancelled",
    ] {
        assert!(p.stdout.contains(item), "{item}");
    }
    assert_eq!(p.requests.len(), 2);
    assert_eq!(
        p.requests[1].line,
        "GET /v1/projects/VO/resources/inbox/current HTTP/1.1"
    );
    assert!(p.requests[1].authorized && p.requests[1].body.is_null());
    rejected(&["inbox", "VO"], "", "viewer").await;
}

#[tokio::test]
async fn reject_unknown_fields_unsafe_paths_ambiguous_and_untrusted_questions() {
    let question = json!({"question":"Review?","multiSelect":false,"options":[
        {"label":"One","description":"Option"},{"label":"Two","description":""}
    ]});
    let mut form = inbox();
    form["items"][0]["request"] =
        json!({"id":NEXT,"tool":"AskUserQuestion","questions":[question]});
    let p = cli(&["inbox", "VO"], "", vec![me("admin"), form.clone()]).await;
    assert!(p.success && p.stdout.contains("AskUserQuestion") && !p.stdout.contains("Review?"));
    let mut bad = Vec::new();
    for path in [
        "../private",
        "/tmp/hidden",
        "./test",
        "C:\\test",
        ".env",
        "root/credentials.json",
        "private.pem",
        "bad\u{202e}path",
    ] {
        let mut i = inbox();
        i["items"][0]["request"]["path"] = json!(path);
        bad.push(i);
    }
    for (field, value) in [
        ("all", json!(true)),
        ("tool", json!("Bash")),
        ("removed", json!(1)),
        ("bytes", json!(1048577)),
        ("content", json!("never disclose")),
    ] {
        let mut i = inbox();
        i["items"][0]["request"][field] = value;
        bad.push(i);
    }
    let mut duplicate = form.clone();
    duplicate["items"][0]["request"]["questions"] = json!([question, question]);
    bad.push(duplicate);
    let mut repeated = form.clone();
    repeated["items"][0]["request"]["questions"][0]["options"][1]["label"] = json!("One");
    bad.push(repeated);
    form["items"][0]["request"]["questions"][0]["question"] = json!("bad\u{001b}control");
    bad.push(form);
    for item in bad {
        let p = cli(&["inbox", "VO"], "", vec![me("admin"), item]).await;
        assert!(!p.success && p.stdout.is_empty());
        assert!(p.requests.iter().all(|r| r.body.is_null()));
    }
}

#[tokio::test]
async fn review_never_accepts_decisions_from_standard_input_pipes_or_arguments() {
    for args in [
        vec!["review", "VO", NEXT],
        vec!["review", "VO", NEXT, "allow"],
        vec!["review", "VO", TURN, NEXT],
        vec!["--retry", TURN, "review", "VO", NEXT],
        vec!["approve", "VO", TURN],
    ] {
        let p = cli(
            &args,
            "allow\nallow 01234567\n",
            vec![me("member"), inbox()],
        )
        .await;
        assert!(!p.success && p.stdout.is_empty());
        assert!(p.requests.len() <= 1);
        assert!(p.requests.iter().all(|r| r.body.is_null()));
        if args == ["review", "VO", NEXT] {
            assert!(p.stderr.contains("terminal"));
        }
    }
    rejected(&["review", "VO", NEXT], "deny\n", "viewer").await;
}

async fn prompt(terminal: &mut pty_process::Pty) -> String {
    let mut output = Vec::new();
    while !output.ends_with(b" > ") {
        assert!(output.len() < 32768);
        output.push(terminal.read_u8().await.unwrap());
    }
    let text = String::from_utf8(output).unwrap();
    assert!(!text.contains(KEY));
    text
}

async fn confirm(terminal: &mut pty_process::Pty, operation: &str, wrong: bool) {
    let prompt = prompt(terminal).await;
    let phrase = prompt
        .split("Type \"")
        .last()
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    let code = phrase.strip_prefix(&format!("{operation} ")).unwrap();
    assert_eq!(code.len(), 12);
    assert!(code.chars().all(|c| c.is_ascii_hexdigit()));
    let response = if wrong { "mismatch" } else { phrase };
    terminal
        .write_all(format!("{response}\n").as_bytes())
        .await
        .unwrap();
}

async fn foreground(case: &str) {
    let tmp = tempfile::tempdir().unwrap();
    fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let key = tmp.path().join("owner.key");
    fs::write(&key, KEY).unwrap();
    fs::set_permissions(&key, fs::Permissions::from_mode(0o600)).unwrap();
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (mut tty, pts) = pty_process::open().unwrap();
    let mut cmd = pty_process::Command::new(env!("CARGO_BIN_EXE_vibeone-chat"))
        .env_clear()
        .env(
            "CHAT_ORIGIN",
            format!("http://{}", server.local_addr().unwrap()),
        )
        .env("CHAT_KEY_FILE", &key)
        .args(["review", "VO", NEXT])
        .kill_on_drop(true);
    if case == "ssh" {
        cmd = cmd.env("SSH_TTY", "synthetic");
    }
    let mut child = cmd.spawn(pts).unwrap();
    let request = exchange(server.accept().await.unwrap().0, Some(me("member"))).await;
    assert_eq!(request.line, "GET /v1/me HTTP/1.1");

    let mut pending = inbox();
    if case == "answer" {
        let options =
            json!([{"label":"A","description":"First"},{"label":"B","description":"Second"}]);
        pending["items"][0]["request"] = json!({"id":NEXT,"tool":"AskUserQuestion","questions":[
            {"question":"Pick several","multiSelect":true,"options":options},
            {"question":"Pick one","multiSelect":false,"options":options}
        ]});
    }
    if case == "expiry" {
        pending["items"][0]["expiresAt"] = json!(2000);
    }
    if case != "ssh" {
        let request = exchange(server.accept().await.unwrap().0, Some(pending.clone())).await;
        assert!(request.line.contains("resources/inbox/current"));
        let text = prompt(&mut tty).await;
        assert!(text.contains("Project VO") && text.contains(TURN));
    }
    let operation = match case {
        "answer" => "answer",
        "deny" => "deny",
        "blank" => "",
        _ => "allow",
    };
    if !matches!(case, "ssh" | "expiry") {
        tty.write_all(format!("{operation}\n").as_bytes())
            .await
            .unwrap();
        if case == "answer" {
            for line in ["2,1\n", "text Private answer\n"] {
                assert!(prompt(&mut tty).await.contains("YOUR_ANSWER"));
                tty.write_all(line.as_bytes()).await.unwrap();
            }
        }
        if case != "blank" {
            confirm(&mut tty, operation, case == "mismatch").await;
        }
    }
    if case == "stale" {
        pending["items"][0]["request"]["bytes"] = json!(99);
    }
    if !matches!(case, "mismatch" | "blank" | "ssh" | "expiry") {
        let reread = exchange(server.accept().await.unwrap().0, Some(pending)).await;
        assert_eq!(
            reread.line,
            "GET /v1/projects/VO/resources/inbox/current HTTP/1.1"
        );
    }
    let should_submit = matches!(case, "allow" | "deny" | "answer" | "retry");
    if should_submit {
        let receipt = json!({"id":TURN});
        let answer = exchange(
            server.accept().await.unwrap().0,
            (case != "retry").then_some(receipt.clone()),
        )
        .await;
        let mut expected =
            json!({"type":"turn.respond","id":TURN,"requestId":NEXT,"allow":case!="deny"});
        if case == "answer" {
            expected["answers"] = json!([{"choices":[1,0]},{"text":"Private answer"}]);
        }
        assert!(answer.authorized && answer.key.is_some());
        assert_eq!(answer.body, expected);
        if case == "retry" {
            confirm(&mut tty, "retry", false).await;
            let retry = exchange(server.accept().await.unwrap().0, Some(receipt)).await;
            assert_eq!(retry.key, answer.key);
            assert_eq!(retry.body, answer.body);
        }
    }
    // Drain echoed terminal output while the child exits, including on Darwin.
    let mut buffer = [0u8; 1024];
    loop {
        tokio::select! {
            output=child.wait()=>{assert_eq!(output.unwrap().success(),should_submit,"{case}");break;}
            read=tty.read(&mut buffer)=>{
                if !matches!(read,Ok(1..)){
                    assert_eq!(child.wait().await.unwrap().success(),should_submit,"{case}");
                    break;
                }
            }
            extra=server.accept()=>panic!("A terminal review made an extra request: {}",extra.is_ok()),
        }
    }
}

#[tokio::test]
async fn only_the_confirmed_foreground_decision_can_reach_the_synthetic_host() {
    for case in [
        "ssh", "expiry", "blank", "mismatch", "stale", "deny", "allow", "answer", "retry",
    ] {
        timeout(Duration::from_secs(6), foreground(case))
            .await
            .unwrap_or_else(|_| panic!("terminal fixture timed out on {case}"));
    }
}
