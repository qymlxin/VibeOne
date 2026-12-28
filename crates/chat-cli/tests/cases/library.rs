use super::*;

#[tokio::test]
async fn private_documents_use_explicit_local_read_only_routes() {
    let listing = json!({"items":[{"id":TURN,"kind":"group","count":15,"updated":19,
        "title":"Plan\u{001b}[31m\u{202e}","source_hash":"hidden-source"}],"more":false});
    let p = cli(&["library", "VO", "32"], "", vec![me("admin"), listing]).await;
    assert!(p.success, "{}", p.stderr);
    assert!(
        p.stdout.contains(TURN) && p.stdout.contains("Plan") && !p.stdout.contains("hidden-source")
    );
    assert_eq!(
        p.requests[1].line,
        "GET /v1/projects/VO/resources/library/32 HTTP/1.1"
    );
    let page = json!({"items":[
        {"seq":13,"kind":"user","sender":"A","senderIndex":1,"timestamp":1,"bytes":5,"text":"hello"},
        {"seq":14,"kind":"agent","sender":"A","senderIndex":2,"timestamp":2,"bytes":2,"text":"ok"},
        {"seq":15,"kind":"attachment","sender":"test.txt","senderIndex":0,"timestamp":3,"bytes":234,
            "text":"","previewText":"hidden-preview"}
    ],"more":false});
    let p = cli(&["document", "VO", TURN, "12"], "", vec![me("admin"), page]).await;
    assert!(p.success, "{}", p.stderr);
    for marker in [
        "unverified",
        "A (1)",
        "A (2)",
        "hello",
        "test.txt",
        "234 bytes",
    ] {
        assert!(p.stdout.contains(marker), "{marker}");
    }
    assert!(!p.stdout.contains("hidden-preview"));
    assert_eq!(
        p.requests[1].line,
        format!("GET /v1/projects/VO/resources/archive/{TURN}.12 HTTP/1.1")
    );
    assert_eq!(p.requests.len(), 2);
    assert!(
        p.requests
            .iter()
            .all(|r| r.key.is_none() && r.body.is_null())
    );
}

#[tokio::test]
async fn private_records_refuse_remote_roles_paths_and_invalid_offsets() {
    for args in [
        vec!["document", "VO", "../example"],
        vec!["library", "VO", "01"],
        vec!["library", "VO", "1000001"],
        vec!["document", "VO", TURN, "-1"],
    ] {
        rejected(&args, "", "admin").await;
    }
    rejected(&["library", "VO"], "", "member").await;
    rejected(&["document", "VO", TURN], "", "viewer").await;
    let mut server = me("admin");
    server["host"] = json!("server");
    let p = cli(&["library", "VO"], "", vec![server]).await;
    assert!(!p.success && p.requests.len() == 1);
}
