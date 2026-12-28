use super::*;

#[tokio::test]
async fn queue_uses_execution_order_and_quotes_the_exact_previous_text() {
    let text = "quoted \"hello\"\nagain\u{202e}\u{001b}";
    let queue = json!({"items":[
        {"id":NEXT,"agentId":"steward","seq":3,"text":text,"editable":true},
        {"id":TURN,"agentId":"steward","seq":1,"text":"first","editable":false},
    ]});
    let p = cli(&["queue", "VO", SESSION], "", vec![me("member"), queue]).await;
    assert!(p.success, "{}", p.stderr);
    let mut lines = p.stdout.lines();
    let first = lines.next().unwrap();
    assert!(first.starts_with(&format!("1  {NEXT}  #3  steward  editable  ")));
    let quoted = first.split_once("editable  ").unwrap().1;
    assert_eq!(serde_json::from_str::<String>(quoted).unwrap(), text);
    assert!(
        lines
            .next()
            .unwrap()
            .starts_with(&format!("2  {TURN}  #1  steward  locked  "))
    );
    assert_eq!(
        p.requests[1].line,
        format!("GET /v1/projects/VO/resources/queue/{SESSION} HTTP/1.1")
    );
    assert_eq!(p.requests.len(), 2);
}

#[tokio::test]
async fn dispatch_and_changes_use_one_atomic_command_each() {
    let recipients = format!("steward,{NEXT}");
    submitted(
        &["dispatch", "VO", SESSION, &recipients],
        "Draft",
        json!({"type":"turn.dispatch","id":SESSION,
        "text":"Draft","agentIds":["steward",NEXT]}),
    )
    .await;
    submitted(&["--retry",TURN,"dispatch","VO",SESSION,&recipients,"medium"],"Draft",json!({
        "type":"turn.dispatch","id":SESSION,"agentIds":["steward",NEXT],"effort":"medium","text":"Draft"
    })).await;
    submitted(
        &[
            "order",
            "VO",
            SESSION,
            &format!("{TURN},{NEXT}"),
            &format!("{NEXT},{TURN}"),
        ],
        "",
        json!({
            "type":"session.order","id":SESSION,"previous":[TURN,NEXT],"turnIds":[NEXT,TURN]
        }),
    )
    .await;
    let input = json!({"previous":"Draft\nfor review","text":"Edited\n"}).to_string();
    submitted(
        &["revise", "VO", TURN],
        &input,
        json!({"type":"turn.revise","id":TURN,"previous":"Draft\nfor review","text":"Edited\n"}),
    )
    .await;
}

#[tokio::test]
async fn reject_ambiguous_order_edits_and_unsupported_dispatch() {
    let original = format!("{TURN},{NEXT}");
    for new in [
        NEXT,
        "steward",
        &format!("{NEXT},{NEXT}"),
        &format!("{SESSION},{NEXT}"),
    ] {
        rejected(&["order", "VO", SESSION, &original, new], "", "member").await;
    }
    for input in [
        r#"{"previous":"old","text":"new","other":true}"#,
        r#"{"previous":"old","text":"x","text":"new"}"#,
        r#"{"previous":"old","text":" "}"#,
        r#"{"text":"new"}"#,
    ] {
        rejected(&["revise", "VO", TURN], input, "member").await;
    }
    rejected(
        &["dispatch", "VO", SESSION, "steward,steward"],
        "test",
        "member",
    )
    .await;
    rejected(
        &["dispatch", "VO", SESSION, "steward", "unknown"],
        "test",
        "member",
    )
    .await;
    rejected(&["dispatch", "VO", SESSION, "steward"], "test", "viewer").await;
    rejected(&["queue", "VO", "../secrets"], "", "member").await;
}
