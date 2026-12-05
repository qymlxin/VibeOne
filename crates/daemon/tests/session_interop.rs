//! 双客户端实时会话互通与全功能后端集成测试：
//! 1. Desktop + CLI 实时会话互通与跨端审批；
//! 2. 消息排队与结构化补充输入 (`ask:` 触发 `InputRequest` 表单并提交恢复)；
//! 3. 项目空间、多 Agent 群聊与远程一次性配对码交换。

use futures_util::StreamExt;
use reqwest::Client;
use serde_json::json;
use tokio_tungstenite::connect_async;
use vibeone_daemon::{DaemonOptions, start_daemon};
use vibeone_protocol::{
    ApprovalDecision, DaemonEvent, DaemonEventKind, PairedDevice, RemoteStatus, SessionDetail,
    SessionStatus, SpaceGroup, TrajectoryStep,
};

#[tokio::test]
async fn desktop_and_cli_share_session_and_sync_approvals() {
    let data_dir = tempfile::tempdir().unwrap();
    let workspace_dir = tempfile::tempdir().unwrap();
    std::fs::write(workspace_dir.path().join("README.md"), "# Interop Test").unwrap();

    let daemon = start_daemon(DaemonOptions {
        data_dir: data_dir.path().to_path_buf(),
        initial_workspace: Some(workspace_dir.path().to_path_buf()),
        port: 0,
        write_discovery: true,
    })
    .await
    .expect("daemon starts");

    let base = daemon.connection.url.clone();
    let token = daemon.connection.token.clone();
    let http = Client::new();

    let ws_url = format!("{}?token={}", daemon.connection.ws_url, token);
    let (mut ws_a, _) = connect_async(&ws_url).await.expect("ws_a connects");
    let (mut ws_b, _) = connect_async(&ws_url).await.expect("ws_b connects");

    let create_resp = http
        .post(format!("{base}/v2/sessions"))
        .bearer_auth(&token)
        .json(&json!({
            "workspacePath": workspace_dir.path(),
            "title": "跨端互通测试会话"
        }))
        .send()
        .await
        .unwrap();
    assert!(create_resp.status().is_success());
    let created: SessionDetail = create_resp.json().await.unwrap();

    let mut saw_created_on_b = false;
    while let Some(Ok(msg)) = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        ws_b.next(),
    )
    .await
    .ok()
    .flatten()
    {
        if let Ok(txt) = msg.into_text()
            && let Ok(evt) = serde_json::from_str::<DaemonEvent>(&txt)
            && matches!(evt.payload, DaemonEventKind::SessionCreated { ref session } if session.id == created.id)
        {
            saw_created_on_b = true;
            break;
        }
    }
    assert!(saw_created_on_b, "CLI 端未收到 Desktop 创建会话的实时通知");

    let msg_resp = http
        .post(format!("{base}/v2/sessions/{}/messages", created.id))
        .bearer_auth(&token)
        .json(&json!({ "content": "run: echo interop_ok_v2" }))
        .send()
        .await
        .unwrap();
    assert!(msg_resp.status().is_success());

    let mut approval_id = None;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(Ok(msg))) = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            ws_b.next(),
        )
        .await
        {
            if let Ok(txt) = msg.into_text()
                && let Ok(evt) = serde_json::from_str::<DaemonEvent>(&txt)
                && let DaemonEventKind::ApprovalRequested {
                    approval: TrajectoryStep::Approval { id, .. },
                    ..
                } = evt.payload
            {
                approval_id = Some(id);
                break;
            }
        }
    }
    let approval_id = approval_id.expect("CLI 端未收到审批请求事件");

    let approve_resp = http
        .post(format!(
            "{base}/v2/sessions/{}/approvals/{approval_id}",
            created.id
        ))
        .bearer_auth(&token)
        .json(&json!({ "decision": ApprovalDecision::ApproveOnce }))
        .send()
        .await
        .unwrap();
    assert!(approve_resp.status().is_success());

    let mut completed_a = None;
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(Ok(msg))) = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            ws_a.next(),
        )
        .await
        {
            if let Ok(txt) = msg.into_text()
                && let Ok(evt) = serde_json::from_str::<DaemonEvent>(&txt)
                && let DaemonEventKind::TurnCompleted {
                    status,
                    assistant_message,
                    ..
                } = evt.payload
            {
                completed_a = Some((status, assistant_message));
                break;
            }
        }
    }
    let (status, reply) = completed_a.expect("Desktop 端未收到 TurnCompleted");
    assert_eq!(status, SessionStatus::Idle);
    assert!(reply.unwrap_or_default().contains("interop_ok_v2"));

    daemon.shutdown().await;
}

#[tokio::test]
async fn queue_input_request_spaces_and_remote_pairing_work() {
    let data_dir = tempfile::tempdir().unwrap();
    let workspace_dir = tempfile::tempdir().unwrap();
    std::fs::write(workspace_dir.path().join("Cargo.toml"), "[package]\nname=\"demo\"\n").unwrap();

    let daemon = start_daemon(DaemonOptions {
        data_dir: data_dir.path().to_path_buf(),
        initial_workspace: Some(workspace_dir.path().to_path_buf()),
        port: 0,
        write_discovery: false,
    })
    .await
    .unwrap();

    let base = daemon.connection.url.clone();
    let token = daemon.connection.token.clone();
    let http = Client::new();

    // 1. 获取快照检查自动创建的项目与默认 Profile
    let snap: vibeone_protocol::AppSnapshot = http
        .get(format!("{base}/v2/snapshot"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(!snap.projects.is_empty());
    assert!(snap.profiles.len() >= 3);
    let project_id = snap.projects[0].id.clone();

    // 2. 创建会话并发送 ask: 触发结构化补充输入，同时排队第二条消息
    let created: SessionDetail = http
        .post(format!("{base}/v2/sessions"))
        .bearer_auth(&token)
        .json(&json!({ "workspacePath": workspace_dir.path(), "projectId": project_id }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    let ws_url = format!("{}?token={}", daemon.connection.ws_url, token);
    let (mut ws, _) = connect_async(&ws_url).await.unwrap();

    http.post(format!("{base}/v2/sessions/{}/messages", created.id))
        .bearer_auth(&token)
        .json(&json!({ "content": "ask: 确认运行参数" }))
        .send()
        .await
        .unwrap();

    let mut input_id = None;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(6);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(Ok(msg))) = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            ws.next(),
        )
        .await
        {
            if let Ok(txt) = msg.into_text()
                && let Ok(evt) = serde_json::from_str::<DaemonEvent>(&txt)
                && let DaemonEventKind::InputRequested {
                    input: TrajectoryStep::InputRequest { id, .. },
                    ..
                } = evt.payload
            {
                input_id = Some(id);
                break;
            }
        }
    }
    let input_id = input_id.expect("应触发 InputRequest 事件");

    // 运行/等待输入期间再次发消息应自动进入队列
    http.post(format!("{base}/v2/sessions/{}/messages", created.id))
        .bearer_auth(&token)
        .json(&json!({ "content": "排队跟进任务" }))
        .send()
        .await
        .unwrap();
    let mid_state: SessionDetail = http
        .get(format!("{base}/v2/sessions/{}", created.id))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(mid_state.queued_messages.len(), 1);

    // 提交补充输入表单，首轮完成后应自动消费队列执行第二轮
    http.post(format!(
        "{base}/v2/sessions/{}/inputs/{input_id}",
        created.id
    ))
    .bearer_auth(&token)
    .json(&json!({ "cancelled": false, "values": { "environment": "本地开发环境" } }))
    .send()
    .await
    .unwrap();

    let mut completed_count = 0;
    let queue_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);
    while tokio::time::Instant::now() < queue_deadline && completed_count < 2 {
        if let Ok(Some(Ok(msg))) = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            ws.next(),
        )
        .await
        {
            if let Ok(txt) = msg.into_text()
                && let Ok(evt) = serde_json::from_str::<DaemonEvent>(&txt)
                && matches!(evt.payload, DaemonEventKind::TurnCompleted { .. })
            {
                completed_count += 1;
            }
        }
    }
    assert_eq!(completed_count, 2, "队列中的消息应在第1轮完成后自动执行");

    // 3. 测试 Agent 群组预设：由单 Agent 成员组成（3 名成员），默认指定群负责人 ownerAgentId，并关联项目唯一受保护 Leader
    let group: SpaceGroup = http
        .post(format!("{base}/v2/spaces/presets"))
        .bearer_auth(&token)
        .json(&json!({ "projectId": project_id, "presetId": "fullstack-squad" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(group.member_agent_ids.len(), 3);
    let master_agent_id = group.master_agent_id.clone().expect("群组应关联项目唯一 Leader Agent");
    let master_session_id = group.master_session_id.clone().expect("项目 Leader 必须绑定专属持久会话");
    let initial_owner_id = group.owner_agent_id.clone().expect("Agent 群组必须默认指定群负责人");
    assert_eq!(group.member_agent_ids[0], initial_owner_id);

    // 尝试删除项目唯一 Leader Agent 与 Leader 会话都必须被后端拦截拒绝
    let del_master_agent = http
        .delete(format!("{base}/v2/spaces/agents/{master_agent_id}"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(del_master_agent.status(), reqwest::StatusCode::BAD_REQUEST);

    let del_master_session = http
        .delete(format!("{base}/v2/sessions/{master_session_id}"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(del_master_session.status(), reqwest::StatusCode::BAD_REQUEST);

    // 将单聊会话转为带预设的 Agent，加入 Agent 群组并切换群负责人
    let promoted: serde_json::Value = http
        .post(format!("{base}/v2/sessions/{}/promote-agent", created.id))
        .bearer_auth(&token)
        .json(&json!({
            "projectId": project_id,
            "name": "安全专家",
            "role": "负责权限模型与边界审计",
            "avatarColor": "#208768",
            "avatarShape": "diamond"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let promoted_id = promoted["id"].as_str().unwrap().to_string();
    assert_eq!(promoted["sessionId"].as_str(), Some(created.id.as_str()));

    let updated_team: SpaceGroup = http
        .put(format!("{base}/v2/spaces/groups/{}/members", group.id))
        .bearer_auth(&token)
        .json(&json!({ "memberAgentIds": [initial_owner_id.clone(), promoted_id.clone()] }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(updated_team.member_agent_ids.contains(&promoted_id));
    assert_eq!(updated_team.owner_agent_id.as_deref(), Some(initial_owner_id.as_str()));

    let switched_owner: SpaceGroup = http
        .put(format!("{base}/v2/spaces/groups/{}/owner", group.id))
        .bearer_auth(&token)
        .json(&json!({ "ownerAgentId": promoted_id.clone() }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(switched_owner.owner_agent_id.as_deref(), Some(promoted_id.as_str()));

    // 验证实时多引擎能力扫描接口 (/v2/workspace/capabilities) 正常返回 skills 与 mcpServers
    let caps: serde_json::Value = http
        .get(format!("{base}/v2/workspace/capabilities"))
        .query(&[("path", workspace_dir.path().to_string_lossy().as_ref())])
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(caps["skills"].is_array());
    assert!(caps["mcpServers"].is_array());

    // 验证：1) 项目默认已存在受保护的项目级 Master（teamId 为 null 且不可删除）；2) 新建群专属 Agent 可通过 joinTeamId 自动入群并保留默认模型
    let snap_after: serde_json::Value = http
        .get(format!("{base}/v2/snapshot"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let project_master_id = snap_after["spaceAgents"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| {
            a["projectId"].as_str() == Some(project_id.as_str())
                && a["isMaster"].as_bool() == Some(true)
                && a["teamId"].is_null()
        })
        .and_then(|a| a["id"].as_str())
        .expect("每个项目默认必须自动拥有受保护的项目级 Master 指挥官")
        .to_string();
    let del_proj_master = http
        .delete(format!("{base}/v2/spaces/agents/{project_master_id}"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(del_proj_master.status(), reqwest::StatusCode::BAD_REQUEST);

    let team_exclusive_agent: serde_json::Value = http
        .post(format!("{base}/v2/spaces/agents"))
        .bearer_auth(&token)
        .json(&json!({
            "projectId": project_id,
            "name": "群专属架构助手",
            "role": "负责群内方案细化",
            "model": "gpt-4.1-mini",
            "joinTeamId": group.id
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(team_exclusive_agent["model"].as_str(), Some("gpt-4.1-mini"));
    let joined_agent_id = team_exclusive_agent["id"].as_str().unwrap().to_string();
    let snap_joined: serde_json::Value = http
        .get(format!("{base}/v2/snapshot"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let team_members_now = snap_joined["spaceGroups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|g| g["id"].as_str() == Some(group.id.as_str()))
        .and_then(|g| g["memberAgentIds"].as_array())
        .unwrap();
    assert!(
        team_members_now.iter().any(|v| v.as_str() == Some(joined_agent_id.as_str())),
        "带 joinTeamId 创建的群专属 Agent 应自动加入目标 Agent Team"
    );

    // 4. 测试远程配对码生成 -> 移动设备领取 -> 桌面端批准
    let remote_status: RemoteStatus = http
        .post(format!("{base}/v2/remote/pairing-code"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let code = remote_status.pairing_code.expect("应生成6位配对码");
    let claimed: PairedDevice = http
        .post(format!("{base}/v2/remote/claim"))
        .json(&json!({ "code": code, "deviceName": "测试手机" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(claimed.status, "pending");

    http.post(format!("{base}/v2/remote/devices/{}/approve", claimed.id))
        .bearer_auth(&token)
        .json(&json!({ "role": "operator" }))
        .send()
        .await
        .unwrap();

    // 审批后该设备 Token 可正常访问受保护 API
    let authed_check = http
        .get(format!("{base}/v2/sessions"))
        .bearer_auth(&claimed.token)
        .send()
        .await
        .unwrap();
    assert!(authed_check.status().is_success());

    daemon.shutdown().await;
}
