use super::*;

fn app() -> Value {
    json!({"manifest":{
        "id":"com.example.notes","name":"Notes\u{001b}[31m","description":"Draft notes",
        "version":"1.2.3","author":"Team","app":"app.mjs","permissions":["selection.read"],
        "commands":[{"id":"keep","title":"Keep this"}],"panels":[]
    },"digest":"a".repeat(64)})
}

#[tokio::test]
async fn app_catalog_omits_user_authorization_and_loads_no_code() {
    let manifest = json!({"project":"VO","apps":[app()]});
    let p = cli(&["plugins", "list"], "", vec![me("viewer"), manifest]).await;
    assert!(p.success, "{}", p.stderr);
    assert_eq!(p.requests.len(), 2);
    assert!(p.requests[0].authorized);
    assert!(!p.requests[1].authorized);
    assert_eq!(p.requests[1].line, "GET /assets/apps/catalog.json HTTP/1.1");
    for marker in [
        "Notes",
        "com.example.notes",
        "1.2.3",
        "selection.read",
        "keep",
        "a".repeat(64).as_str(),
    ] {
        assert!(p.stdout.contains(marker), "{marker}");
    }
    let p = cli(
        &["plugins", "list"],
        "",
        vec![me("member"), json!({"project":"OTHER","apps":[app()]})],
    )
    .await;
    assert!(p.success && !p.stdout.contains("com.example.notes"));
}

#[tokio::test]
async fn invalid_packages_and_enable_requests_cannot_load_or_change_apps() {
    let mut bad = app();
    bad["manifest"]["app"] = json!("https://other.invalid/demo.mjs");
    let mut unsupported = app();
    unsupported["manifest"]["permissions"] = json!(["provider.read"]);
    for apps in [json!([bad]), json!([unsupported]), json!([app(), app()])] {
        let p = cli(
            &["plugins", "list"],
            "",
            vec![me("admin"), json!({"project":null,"apps":apps})],
        )
        .await;
        assert!(!p.success && p.stdout.is_empty());
        assert_eq!(p.requests.len(), 2);
        assert!(!p.requests[1].authorized);
    }
    rejected(&["plugins", "enable", "com.example.notes"], "", "admin").await;
}

#[tokio::test]
async fn personal_apps_offer_a_single_narrow_permission() {
    for (grants, accepted) in [
        (json!(["storage.local"]), true),
        (json!(["insights.read"]), true),
        (json!(["storage.local", "insights.read"]), false),
        (json!(["storage.local", "selection.read"]), false),
        (json!(["insights.write"]), false),
    ] {
        let mut bundle = app();
        bundle["manifest"]["permissions"] = grants.clone();
        let p = cli(
            &["plugins", "list"],
            "",
            vec![me("viewer"), json!({"project":"VO","apps":[bundle]})],
        )
        .await;
        assert_eq!(p.success, accepted);
        assert_eq!(p.requests.len(), 2);
        assert!(!p.requests[1].authorized);
        if accepted {
            assert!(p.stdout.contains(grants[0].as_str().unwrap()));
        } else {
            assert!(p.stdout.is_empty());
        }
    }
}
