use super::*;

fn hit() -> Value {
    json!({"sessionId":SESSION,"title":"Study\u{001b}[2J","seq":9,"updatedAt":100,
     "source":"answer","snippet":"…星_%?ab\u{202e}\nmore…"})
}

#[tokio::test]
async fn viewer_literal_lookup_is_a_private_read_with_history_navigation() {
    let first = json!({"items":[],"scanned":51,"before":TURN});
    let second = json!({"items":[hit()],"scanned":3,"before":NEXT});
    let out = cli(
        &["lookup", "VO"],
        " 星_%?Ab \r\n",
        vec![me("viewer"), first, second],
    )
    .await;
    assert!(out.success, "{}", out.stderr);
    assert_eq!(out.requests.len(), 3);
    for request in &out.requests[1..] {
        assert_eq!(request.line, "POST /v1/projects/VO/lookup HTTP/1.1");
        assert!(request.key.is_none() && request.authorized);
    }
    assert_eq!(out.requests[1].body, json!({"query":"星_%?Ab"}));
    assert_eq!(
        out.requests[2].body,
        json!({"query":"星_%?Ab","before":TURN})
    );
    for marker in [
        "#9",
        "answer",
        "Study",
        "星_%?ab",
        "Scanned 54 turns",
        NEXT,
        &format!("vibeone-chat history VO {SESSION} 10"),
    ] {
        assert!(
            out.stdout.contains(marker),
            "{marker} missing in {}",
            out.stdout
        );
    }
    assert!(!out.stdout.contains(['\u{001b}', '\u{202e}']));
    assert!(!out.stdout.contains("星_%?Ab") && out.stderr.is_empty());
}

#[tokio::test]
async fn empty_windows_stop_at_eight_and_can_be_resumed() {
    let mut replies = vec![me("admin")];
    let mut cursor = String::new();
    for _ in 0..8 {
        cursor = uuid::Uuid::new_v4().to_string();
        replies.push(json!({"items":[],"scanned":4096,"before":cursor}));
    }
    let out = cli(&["lookup", "VO", TURN], "search term", replies).await;
    assert!(out.success, "{}", out.stderr);
    assert_eq!(out.requests.len(), 9);
    assert_eq!(
        out.requests[1].body,
        json!({"query":"search term","before":TURN})
    );
    assert!(out.stdout.contains(&format!("Continue before {cursor}")));
    assert!(out.stdout.contains("32768") && !out.stdout.contains("search term"));
    assert!(!out.stdout.contains("No matching"));
    let done = cli(
        &["lookup", "VO", &cursor],
        "search term",
        vec![me("admin"), json!({"items":[],"scanned":0})],
    )
    .await;
    assert!(done.success && done.stdout.contains("No matching"));
    assert!(!done.stdout.contains("Continue") && !done.stdout.contains("search term"));
}

#[tokio::test]
async fn refuses_bad_input_before_post_and_malformed_results_before_output() {
    for (args, text) in [
        (
            vec!["lookup", "VO", "argument-is-not-a-cursor"],
            "valid".to_string(),
        ),
        (vec!["lookup", "VO"], " \r\n ".to_string()),
        (vec!["lookup", "VO"], "a\nb".to_string()),
        (vec!["lookup", "VO"], "私".repeat(81)),
        (vec!["lookup", "VO"], "a\u{202e}b".to_string()),
        (vec!["lookup", "VO"], " ".repeat(1025) + "ok"),
    ] {
        let out = cli(&args, &text, vec![me("admin")]).await;
        assert!(!out.success && out.requests.len() == 1 && out.stdout.is_empty());
        assert!(!out.stderr.contains("argument-is-not-a-cursor"));
    }
    let mut source = hit();
    source["source"] = json!("private");
    let mut wrong = hit();
    wrong["snippet"] = json!("hidden");
    for page in [
        json!({"items":[hit()],"scanned":0}),
        json!({"items":[hit()],"scanned":4097}),
        json!({"items":[hit()],"scanned":1,"before":TURN}),
        json!({"items":[],"scanned":0,"before":NEXT}),
        json!({"items":[hit(),source],"scanned":2}),
        json!({"items":[hit(),wrong],"scanned":2}),
        json!({"items":[hit(),hit()],"scanned":2}),
        json!({"items":[hit()],"scanned":1,"before":"unsafe"}),
    ] {
        let out = cli(&["lookup", "VO", TURN], "星", vec![me("member"), page]).await;
        assert!(!out.success && out.requests.len() == 2 && out.stdout.is_empty());
        assert!(!out.stderr.contains("hidden") && !out.stderr.contains('星'));
    }
}
