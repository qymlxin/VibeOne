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
