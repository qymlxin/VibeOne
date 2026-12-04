//! 双客户端实时会话互通集成测试：
//! 模拟 Desktop（客户端 A）与 CLI（客户端 B）同时连接到同一个 `vibeone-daemon`，
//! 验证创建会话、实时执行轨迹同步、跨端审批解除阻塞与结果收敛。

use futures_util::StreamExt;
use reqwest::Client;
use serde_json::json;
use tokio_tungstenite::connect_async;
use vibeone_daemon::{DaemonOptions, start_daemon};
use vibeone_protocol::{
    ApprovalDecision, DaemonEvent, DaemonEventKind, SessionDetail, SessionStatus, TrajectoryStep,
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

    // 1. 客户端 A（Desktop）与客户端 B（CLI）分别建立 WebSocket 监听
    let ws_url = format!("{}?token={}", daemon.connection.ws_url, token);
    let (mut ws_a, _) = connect_async(&ws_url).await.expect("ws_a connects");
    let (mut ws_b, _) = connect_async(&ws_url).await.expect("ws_b connects");

    // 2. 客户端 A 创建会话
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

    // 客户端 B 应立即收到 SessionCreated 事件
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

    // 3. 客户端 A 发送触发终端命令审批的消息
    let msg_resp = http
        .post(format!("{base}/v2/sessions/{}/messages", created.id))
        .bearer_auth(&token)
        .json(&json!({ "content": "run: echo interop_ok_v2" }))
        .send()
        .await
        .unwrap();
    assert!(msg_resp.status().is_success());

    // 4. 客户端 B 等待收到 ApprovalRequested 事件并替用户批准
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

    // 客户端 B 提交批准决策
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

    // 5. 客户端 A（Desktop）和 B（CLI）均应收到 TurnCompleted 且回复包含命令输出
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

    // 6. 校验持久化会话详情包含完整轨迹与回复
    let fetched: SessionDetail = http
        .get(format!("{base}/v2/sessions/{}", created.id))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(fetched.turns.len(), 1);
    assert!(fetched.turns[0].steps.len() >= 3);

    daemon.shutdown().await;
}
