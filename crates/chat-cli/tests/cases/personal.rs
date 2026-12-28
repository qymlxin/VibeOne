use super::*;

const PROJECT: &str = "P0123456789abcdef0123456789abcdef";

fn owner() -> Value {
    let mut result = me("admin");
    result["personalProjects"] = json!(true);
    result
}

#[tokio::test]
async fn local_project_actions_use_exact_reviewed_revisions_and_request_keys() {
    let list = json!({"projects":[{"id":PROJECT,"name":"Example","archived":false,"revision":5,
        "runnerKey":"hidden-never-shown"}]});
    let page = cli(&["personal", "list"], "", vec![owner(), list]).await;
    assert!(page.success, "{}", page.stderr);
    assert!(
        page.stdout.contains("revision=5")
            && page.stdout.contains(PROJECT)
            && !page.stdout.contains("hidden")
    );
    assert_eq!(page.requests[1].line, "GET /v1/personal/projects HTTP/1.1");
    for (args, body) in [
        (
            vec!["create", "New"],
            json!({"action":"create","name":"New"}),
        ),
        (
            vec!["rename", PROJECT, "5", "Updated"],
            json!({"action":"rename","id":PROJECT,"revision":5,"name":"Updated"}),
        ),
        (
            vec!["archive", PROJECT, "6"],
            json!({"action":"archive","id":PROJECT,"revision":6}),
        ),
        (
            vec!["restore", PROJECT, "7"],
            json!({"action":"restore","id":PROJECT,"revision":7}),
        ),
    ] {
        let mut command = vec!["--retry", TURN, "personal"];
        command.extend(args);
        let p = cli(&command, "", vec![owner(), json!({"id":PROJECT})]).await;
        assert!(p.success, "{}", p.stderr);
        assert_eq!(p.requests[1].line, "POST /v1/personal/projects HTTP/1.1");
        assert_eq!(p.requests[1].key.as_deref(), Some(TURN));
        assert_eq!(p.requests[1].body, body);
        assert_eq!(p.stdout.trim(), PROJECT);
    }
}

#[tokio::test]
async fn old_server_and_malformed_personal_operations_never_mutate() {
    rejected(&["personal", "list"], "", "admin").await;
    let mut server = owner();
    server["host"] = json!("server");
    let mut other = owner();
    other["user"]["id"] = json!("other");
    for me in [server, other, me("viewer")] {
        let out = cli(&["personal", "create", "New"], "", vec![me]).await;
        assert!(!out.success && out.requests.len() == 1);
    }
    for args in [
        vec!["personal", "archive", "VO", "1"],
        vec!["personal", "archive", PROJECT, "0"],
        vec!["personal", "restore", PROJECT, "01"],
        vec!["personal", "rename", PROJECT, "2", " leading"],
        vec!["--retry", TURN, "personal", "list"],
        vec!["personal", "create", "hidden\u{202e}"],
    ] {
        let p = cli(&args, "", vec![owner()]).await;
        assert!(!p.success && p.requests.len() <= 1 && p.stdout.is_empty());
    }
}
