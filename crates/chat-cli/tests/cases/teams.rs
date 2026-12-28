use super::*;

#[test]
fn presets_are_visible_offline_without_keys_or_a_host() {
    let output = Command::new(env!("CARGO_BIN_EXE_vibeone-chat"))
        .env_clear()
        .args(["team", "list"])
        .output()
        .unwrap();
    assert!(output.status.success() && output.stderr.is_empty());
    let data: Value = serde_json::from_slice(&output.stdout).unwrap();
    let original: Value =
        serde_json::from_str(include_str!("../../../../packages/chat-presets/teams.json")).unwrap();
    assert_eq!(data, original);
    assert_eq!(data[0]["id"], "fullstack-squad");
    assert_eq!(data[1]["id"], "dev-test");
    assert_eq!(data[0]["members"][0]["name"], "架构师");
    assert_eq!(data[1]["members"][1]["role"], "编写并执行自动化回归测试");
}

#[tokio::test]
async fn preview_then_apply_one_atomic_team_command_and_retry_exactly() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let args = ["team", "VO", "fullstack-squad", "codex,claude,codex"];
    let preview = cli_at(&listener, &args, "", vec![me("admin")]).await;
    assert!(preview.success, "{}", preview.stderr);
    assert_eq!(preview.requests.len(), 1);
    let plan: Value = serde_json::from_str(&preview.stdout).unwrap();
    assert_eq!(plan["applied"], false);
    assert_eq!(plan["project"], "VO");
    assert_eq!(plan["actor"], "owner");
    assert_eq!(
        plan["origin"],
        format!("http://{}", listener.local_addr().unwrap())
    );
    assert_eq!(plan["defaultRecipient"], "架构师");
    let digest = plan["confirmation"].as_str().unwrap();
    assert_eq!(digest.len(), 64);
    let command = json!({"type":"team.create","title":"全栈协同研发群","members":[
        {"name":"架构师","role":"负责技术方案拆解、接口设计与风险评估","engine":"codex"},
        {"name":"全栈开发","role":"负责前后端功能编码与测试验证","engine":"claude"},
        {"name":"代码审查","role":"负责代码质量审查、安全检查与性能建议","engine":"codex"}
    ]});
    assert_eq!(plan["command"], command);
    let mut apply = args.to_vec();
    apply.extend(["--apply", "--confirm", digest]);
    let replies = vec![me("admin"), json!({"id":SESSION})];
    let result = cli_at(&listener, &apply, "", replies.clone()).await;
    assert!(result.success, "{}", result.stderr);
    assert_eq!(result.stdout.trim(), SESSION);
    assert_eq!(result.requests.len(), 2);
    assert_eq!(
        result.requests[1].line,
        "POST /v1/projects/VO/commands HTTP/1.1"
    );
    assert_eq!(result.requests[1].body, command);
    let key = result.requests[1].key.as_deref().unwrap();
    let mut retry = vec!["--retry", key];
    retry.extend(apply.iter().copied());
    let second = cli_at(&listener, &retry, "", replies).await;
    assert!(second.success && second.requests.len() == 2);
    assert_eq!(second.requests[1].body, command);
    assert_eq!(second.requests[1].key.as_deref(), Some(key));
    // Unknown Host command or incomplete response never causes fallback writes.
    let unsupported = cli_at(&listener, &apply, "", vec![me("admin"), Value::Null]).await;
    assert!(!unsupported.success && unsupported.requests.len() == 2);
}

#[tokio::test]
async fn confirmations_are_scoped_to_origin_actor_project_and_exact_team() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let args = ["team", "VO", "dev-test", "claude"];
    let preview = cli_at(&listener, &args, "", vec![me("admin")]).await;
    assert!(preview.success, "{}", preview.stderr);
    let plan: Value = serde_json::from_str(&preview.stdout).unwrap();
    for member in plan["command"]["members"].as_array().unwrap() {
        assert_eq!(member["engine"], "claude");
    }
    let digest = plan["confirmation"].as_str().unwrap();
    let mut apply = args.to_vec();
    apply.extend(["--apply", "--confirm", digest]);
    let mut other_actor = me("admin");
    other_actor["user"]["id"] = json!("other-user");
    let mut other_project = me("admin");
    other_project["projects"][0]["id"] = json!("Other");
    for (i, change, access) in [
        (1, "VO", other_actor),
        (1, "Other", other_project),
        (2, "fullstack-squad", me("admin")),
        (3, "codex", me("admin")),
        (3, "claude,codex", me("admin")),
        (6, "wrong", me("admin")),
        (1, "VO", me("viewer")),
        (1, "VO", me("member")),
    ] {
        let mut altered = apply.clone();
        altered[i] = change;
        let result = cli_at(&listener, &altered, "", vec![access]).await;
        assert!(!result.success && result.requests.len() == 1 && result.stdout.is_empty());
    }
    let changed_origin = cli(&apply, "", vec![me("admin")]).await;
    assert!(!changed_origin.success && changed_origin.requests.len() == 1);
}

#[tokio::test]
async fn reject_unknown_templates_bad_engines_partial_confirmation_and_retry_of_preview() {
    for args in [
        vec!["team", "VO", "unknown", "codex"],
        vec!["team", "VO", "dev-test", "other"],
        vec!["team", "VO", "fullstack-squad", "claude,codex"],
        vec!["team", "VO", "dev-test", "codex,"],
        vec!["team", "VO", "dev-test", "claude", "--apply"],
        vec!["team", "VO", "dev-test", "claude", "--confirm", "digest"],
        vec!["--retry", TURN, "team", "VO", "dev-test", "claude"],
        vec!["--retry", TURN, "team", "list"],
    ] {
        let result = cli(&args, "", vec![me("admin")]).await;
        assert!(!result.success && result.requests.len() <= 1 && result.stdout.is_empty());
    }
}
