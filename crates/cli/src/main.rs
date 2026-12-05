//! `vibeone` CLI 入口：与 Tauri 桌面端共享同一个本地 Daemon，支持会话同步、实时轨迹输出与跨端审批。

use clap::{Parser, Subcommand};
use std::{
    io::{self, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::io::{AsyncBufReadExt, BufReader};
use vibeone_cli::DaemonClient;
use vibeone_daemon::{DaemonOptions, default_data_dir, start_daemon};
use vibeone_protocol::{
    ApprovalDecision, ApprovalStatus, DaemonEventKind, SessionStatus, StepStatus, TrajectoryStep,
};

#[derive(Parser)]
#[command(name = "vibeone", about = "VibeOne CLI — 共享核心与桌面实时互通的终端客户端")]
struct Cli {
    /// 指定数据目录（默认 ~/.vibeone）
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// 前台运行共享 Daemon 服务
    Serve {
        #[arg(long, default_value_t = 0)]
        port: u16,
        #[arg(long)]
        workspace: Option<PathBuf>,
    },
    /// 查看共享 Daemon、会话与插件状态
    Status,
    /// 列出全部会话
    List,
    /// 创建新会话
    New {
        #[arg(long)]
        workspace: Option<PathBuf>,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        plugin: Option<String>,
    },
    /// 向指定会话发送消息并实时流式渲染轨迹
    Send {
        session_id: String,
        message: Vec<String>,
    },
    /// 实时附着到任意会话（支持桌面端创建的会话同步交互与审批）
    Attach { session_id: String },
    /// 插件管理
    Plugins {
        #[command(subcommand)]
        action: PluginAction,
    },
}

#[derive(Subcommand)]
enum PluginAction {
    List,
    Enable { id: String },
    Disable { id: String },
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    if let Err(err) = run(cli).await {
        eprintln!("\x1b[31m错误:\x1b[0m {err}");
        std::process::exit(1);
    }
}

async fn run(cli: Cli) -> Result<(), String> {
    match cli.command {
        Commands::Serve { port, workspace } => {
            let data_dir = cli.data_dir.unwrap_or_else(default_data_dir);
            let running = start_daemon(DaemonOptions {
                data_dir,
                initial_workspace: workspace,
                port,
                write_discovery: true,
            })
            .await?;
            println!(
                "\x1b[32m✓ VibeOne Daemon 已启动\x1b[0m\n  HTTP : {}\n  WS   : {}\n  PID  : {}",
                running.connection.url, running.connection.ws_url, running.connection.pid
            );
            let _ = tokio::signal::ctrl_c().await;
            running.shutdown().await;
            Ok(())
        }
        Commands::Status => {
            let client = DaemonClient::connect_or_spawn(cli.data_dir).await?;
            let snap = client.snapshot().await?;
            println!("\x1b[1mVibeOne Daemon 状态\x1b[0m");
            println!("  地址     : {}", client.connection.url);
            println!("  PID      : {}", client.connection.pid);
            println!("  数据目录 : {}", snap.data_dir);
            println!("  工作区数 : {}", snap.workspaces.len());
            println!("  会话数   : {}", snap.sessions.len());
            println!("  插件数   : {}", snap.plugins.len());
            println!("  默认引擎 : {}", snap.config.active_loop_plugin);
            Ok(())
        }
        Commands::List => {
            let client = DaemonClient::connect_or_spawn(cli.data_dir).await?;
            let sessions = client.list_sessions().await?;
            if sessions.is_empty() {
                println!("暂无会话。可使用 `vibeone new` 创建或直接在桌面端发起会话。");
                return Ok(());
            }
            println!(
                "{:<38} {:<16} {:<20} {}",
                "SESSION ID", "状态", "引擎", "标题"
            );
            for s in sessions {
                println!(
                    "{:<38} {:<16} {:<20} {} ({})",
                    s.id,
                    format_status(s.status),
                    s.loop_plugin,
                    s.title,
                    s.workspace_path
                );
            }
            Ok(())
        }
        Commands::New {
            workspace,
            title,
            plugin,
        } => {
            let client = DaemonClient::connect_or_spawn(cli.data_dir).await?;
            let ws = match workspace {
                Some(p) => p,
                None => std::env::current_dir().map_err(|e| e.to_string())?,
            };
            let detail = client.create_session(&ws, title, plugin).await?;
            println!("\x1b[32m✓ 已创建会话\x1b[0m");
            println!("  ID     : {}", detail.id);
            println!("  标题   : {}", detail.title);
            println!("  工作区 : {}", detail.workspace_path);
            println!("  附着   : vibeone attach {}", detail.id);
            Ok(())
        }
        Commands::Send {
            session_id,
            message,
        } => {
            let client = DaemonClient::connect_or_spawn(cli.data_dir).await?;
            let content = message.join(" ");
            let mut rx = client.subscribe_events(Some(&session_id)).await?;
            let turn = client.send_message(&session_id, &content).await?;
            println!("\x1b[36m▶ 已发送消息，等待执行 ({})\x1b[0m", turn.id);

            while let Some(evt) = rx.recv().await {
                print_event(&evt.payload);
                if let DaemonEventKind::TurnCompleted { ref turn_id, .. } = evt.payload
                    && turn_id == &turn.id
                {
                    break;
                }
            }
            Ok(())
        }
        Commands::Attach { session_id } => attach_session(cli.data_dir, &session_id).await,
        Commands::Plugins { action } => {
            let client = DaemonClient::connect_or_spawn(cli.data_dir).await?;
            match action {
                PluginAction::List => {
                    for p in client.list_plugins().await? {
                        println!(
                            "{:<28} [{:<8}] [{:<7}] {}",
                            p.manifest.id, p.source, p.status, p.manifest.name
                        );
                    }
                    Ok(())
                }
                PluginAction::Enable { id } => {
                    let p = client.toggle_plugin(&id, true).await?;
                    println!("✓ 已启用插件: {}", p.manifest.id);
                    Ok(())
                }
                PluginAction::Disable { id } => {
                    let p = client.toggle_plugin(&id, false).await?;
                    println!("✓ 已禁用插件: {}", p.manifest.id);
                    Ok(())
                }
            }
        }
    }
}

async fn attach_session(data_dir: Option<PathBuf>, session_id: &str) -> Result<(), String> {
    let client = DaemonClient::connect_or_spawn(data_dir).await?;
    let detail = client.get_session(session_id).await?;
    println!(
        "\x1b[1;34m=== VibeOne 实时会话互通 ===\x1b[0m\n会话: {} ({})\n工作区: {}\n指令: 直接输入消息发送 | /approve [id] | /always [id] | /deny [id] | /cancel | /quit\n",
        detail.title, detail.id, detail.workspace_path
    );

    let last_pending_approval = Arc::new(Mutex::new(None::<String>));
    for turn in &detail.turns {
        println!("\x1b[1m> 用户:\x1b[0m {}", turn.user_message);
        for step in &turn.steps {
            print_step(step);
            if let TrajectoryStep::Approval {
                id,
                status: ApprovalStatus::Pending,
                ..
            } = step
            {
                *last_pending_approval.lock().unwrap() = Some(id.clone());
            }
        }
        if let Some(reply) = &turn.assistant_message {
            println!("\n\x1b[32m助手:\x1b[0m\n{reply}\n");
        }
    }

    let mut rx = client.subscribe_events(Some(session_id)).await?;
    let approval_holder = Arc::clone(&last_pending_approval);
    let event_task = tokio::spawn(async move {
        while let Some(evt) = rx.recv().await {
            if let DaemonEventKind::ApprovalRequested {
                approval: TrajectoryStep::Approval { ref id, .. },
                ..
            } = evt.payload
            {
                *approval_holder.lock().unwrap() = Some(id.clone());
            }
            print_event(&evt.payload);
        }
    });

    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed == "/quit" || trimmed == "/exit" {
            break;
        }
        if trimmed == "/cancel" {
            if let Err(err) = client.cancel_turn(session_id).await {
                eprintln!("\x1b[31m取消失败:\x1b[0m {err}");
            }
            continue;
        }
        let (cmd, rest) = trimmed.split_once(' ').unwrap_or((trimmed, ""));
        if matches!(cmd, "/approve" | "/always" | "/deny")
        {
            let target_id: Option<String> = if rest.trim().is_empty() {
                last_pending_approval.lock().unwrap().clone()
            } else {
                Some(rest.trim().to_string())
            };
            let Some(aid) = target_id else {
                println!("当前没有待处理的审批 ID。");
                continue;
            };
            let decision = match cmd {
                "/approve" => ApprovalDecision::ApproveOnce,
                "/always" => ApprovalDecision::ApproveAlways,
                _ => ApprovalDecision::Deny,
            };
            match client.resolve_approval(session_id, &aid, decision).await {
                Ok(_) => println!("\x1b[32m✓ 已提交审批决策 ({aid})\x1b[0m"),
                Err(err) => eprintln!("\x1b[31m审批提交失败:\x1b[0m {err}"),
            }
            continue;
        }
        if let Err(err) = client.send_message(session_id, trimmed).await {
            eprintln!("\x1b[31m发送失败:\x1b[0m {err}");
        }
    }

    event_task.abort();
    Ok(())
}

fn format_status(status: SessionStatus) -> &'static str {
    match status {
        SessionStatus::Idle => "idle",
        SessionStatus::Running => "running",
        SessionStatus::WaitingApproval => "waiting_approval",
        SessionStatus::Error => "error",
        SessionStatus::Cancelled => "cancelled",
    }
}

fn print_event(kind: &DaemonEventKind) {
    match kind {
        DaemonEventKind::TurnStarted { user_message, .. } => {
            println!("\n\x1b[1m> 用户:\x1b[0m {user_message}");
        }
        DaemonEventKind::StepUpserted { step, .. } => print_step(step),
        DaemonEventKind::ApprovalRequested {
            approval:
                TrajectoryStep::Approval {
                    id,
                    title,
                    command_or_target,
                    ..
                },
            ..
        } => {
            println!(
                "\x1b[33m⚠ 需要审批 [{id}]: {title} — `{command_or_target}`\n  输入 `/approve {id}` 允许或 `/deny {id}` 拒绝\x1b[0m"
            );
        }
        DaemonEventKind::ApprovalResolved {
            approval_id,
            decision,
            ..
        } => {
            println!("\x1b[32m✓ 审批已同步完成 [{approval_id}]: {decision:?}\x1b[0m");
        }
        DaemonEventKind::AssistantDelta { delta, .. } => {
            print!("{delta}");
            let _ = io::stdout().flush();
        }
        DaemonEventKind::TurnCompleted {
            status,
            assistant_message,
            error,
            ..
        } => {
            if let Some(err) = error {
                println!("\n\x1b[31m✗ 轮次异常 ({status:?}): {err}\x1b[0m");
            } else if assistant_message.is_some() {
                println!("\n\x1b[90m--- 轮次完成 ({status:?}) ---\x1b[0m");
            }
        }
        _ => {}
    }
}

fn print_step(step: &TrajectoryStep) {
    match step {
        TrajectoryStep::Reasoning {
            title,
            duration_ms,
            finished,
            ..
        } => {
            if *finished {
                println!("\x1b[90m  [思考] {title} ({duration_ms}ms)\x1b[0m");
            } else {
                println!("\x1b[90m  [思考中] {title}...\x1b[0m");
            }
        }
        TrajectoryStep::ToolCall {
            tool_name,
            summary,
            status,
            exit_code,
            duration_ms,
            ..
        } => {
            let tag = match status {
                StepStatus::Running => "…",
                StepStatus::Completed => "✓",
                StepStatus::Failed => "✗",
                StepStatus::WaitingApproval => "?",
                StepStatus::Cancelled => "!",
            };
            if let Some(code) = exit_code {
                println!("  \x1b[34m[{tag} {tool_name}]\x1b[0m {summary} (exit={code}, {duration_ms}ms)");
            } else {
                println!("  \x1b[34m[{tag} {tool_name}]\x1b[0m {summary} ({duration_ms}ms)");
            }
        }
        TrajectoryStep::FileDiff {
            path,
            additions,
            deletions,
            ..
        } => {
            println!("  \x1b[35m[Diff]\x1b[0m {path} (+{additions}/-{deletions})");
        }
        TrajectoryStep::Approval {
            id,
            title,
            command_or_target,
            status,
            ..
        } => {
            println!("  \x1b[33m[审批 {status:?}]\x1b[0m {title} `{command_or_target}` ({id})");
        }
        TrajectoryStep::InputRequest {
            id, title, status, ..
        } => {
            println!("  \x1b[36m[补充输入 {status}]\x1b[0m {title} ({id})");
        }
        TrajectoryStep::AssistantMessage {
            content, finished, ..
        } => {
            if *finished && !content.is_empty() {
                println!("{content}");
            }
        }
        TrajectoryStep::Plan { items, markdown, .. } => {
            if !items.is_empty() {
                println!("  \x1b[36m[执行计划]\x1b[0m");
                for item in items {
                    let mark = match item.status.as_str() {
                        "completed" => "✓",
                        "in_progress" => "●",
                        _ => "○",
                    };
                    println!("    {mark} {}", item.content);
                }
            } else if let Some(md) = markdown {
                println!("  \x1b[36m[执行计划]\x1b[0m\n{md}");
            }
        }
        TrajectoryStep::Notice { level, message, .. } => {
            println!("  [{level}] {message}");
        }
    }
}
