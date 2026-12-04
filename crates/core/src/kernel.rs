//! VibeOne 无头核心调度器 (`VibeOneKernel`)。
//! 协调会话生命周期、插件执行总线、阻塞式审批门控及广播事件流。

use crate::{
    registry::PluginRegistry,
    store::{V2Store, now_millis},
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};
use tokio::sync::{broadcast, oneshot};
use vibeone_plugins_builtin::{
    BoxFuture, LoopRunResult, PluginContext, PluginHostBridge, ToolDescriptor,
    tools_workspace::{inspect_git_summary, scan_tree},
};
use vibeone_protocol::{
    AppSnapshot, ApprovalDecision, ApprovalStatus, DaemonEvent, DaemonEventKind, PluginInfo,
    RiskLevel, RuntimeConfig, RuntimeConfigPatch, SessionDetail, SessionStatus, SessionSummary,
    TrajectoryStep, Turn, Workspace, WorkspaceGitSummary, WorkspaceTreeEntry,
};

struct PendingApproval {
    session_id: String,
    turn_id: String,
    command_or_target: String,
    tx: oneshot::Sender<ApprovalDecision>,
}

/// 无头核心微内核。通过 `Arc<VibeOneKernel>` 被 Daemon / Tauri / 测试直接持有。
pub struct VibeOneKernel {
    data_dir: PathBuf,
    store: V2Store,
    registry: Arc<PluginRegistry>,
    workspaces: RwLock<Vec<Workspace>>,
    sessions: RwLock<HashMap<String, SessionDetail>>,
    config: RwLock<RuntimeConfig>,
    pending_approvals: Mutex<HashMap<String, PendingApproval>>,
    always_approved: Mutex<HashSet<(String, String)>>,
    active_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    events_tx: broadcast::Sender<DaemonEvent>,
    seq: AtomicU64,
}

impl VibeOneKernel {
    /// 打开或恢复内核实例，并加载默认工作区与内置/外部插件。
    pub async fn open(data_dir: PathBuf, initial_workspace: Option<PathBuf>) -> Result<Arc<Self>, String> {
        let store = V2Store::open(&data_dir).await.map_err(|e| e.to_string())?;
        let mut workspaces = store.list_workspaces().await.map_err(|e| e.to_string())?;
        if let Some(ws_path) = initial_workspace {
            let canonical = ws_path
                .canonicalize()
                .unwrap_or(ws_path)
                .to_string_lossy()
                .to_string();
            if !workspaces.iter().any(|w| w.path == canonical) {
                let name = Path::new(&canonical)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Workspace".into());
                let ws = Workspace {
                    id: uuid::Uuid::new_v4().to_string(),
                    path: canonical,
                    name,
                    added_at: now_millis(),
                };
                store.upsert_workspace(&ws).await.map_err(|e| e.to_string())?;
                workspaces.push(ws);
            }
        }

        let recovered_sessions = store.recover_sessions().await.map_err(|e| e.to_string())?;
        let mut session_map = HashMap::new();
        for s in recovered_sessions {
            session_map.insert(s.id.clone(), s);
        }

        let config = store.load_config().await.map_err(|e| e.to_string())?;
        let plugin_state = store.load_plugin_state().await.map_err(|e| e.to_string())?;
        let registry = Arc::new(PluginRegistry::new(plugin_state));
        let ws_dirs: Vec<PathBuf> = workspaces.iter().map(|w| PathBuf::from(&w.path)).collect();
        registry.discover(&data_dir, &ws_dirs).await;

        let (events_tx, _) = broadcast::channel(512);
        Ok(Arc::new(Self {
            data_dir,
            store,
            registry,
            workspaces: RwLock::new(workspaces),
            sessions: RwLock::new(session_map),
            config: RwLock::new(config),
            pending_approvals: Mutex::new(HashMap::new()),
            always_approved: Mutex::new(HashSet::new()),
            active_cancels: Mutex::new(HashMap::new()),
            events_tx,
            seq: AtomicU64::new(1),
        }))
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// 订阅内核实时广播事件（供 WebSocket、CLI 与测试监听）。
    pub fn subscribe(&self) -> broadcast::Receiver<DaemonEvent> {
        self.events_tx.subscribe()
    }

    async fn emit_event(&self, session_id: Option<&str>, kind: DaemonEventKind) {
        let evt = DaemonEvent {
            seq: self.seq.fetch_add(1, Ordering::SeqCst),
            timestamp: now_millis(),
            payload: kind,
        };
        let _ = self.store.append_event(session_id, &evt).await;
        let _ = self.events_tx.send(evt);
    }

    /// 返回前端与 CLI 首屏初始化所需的全量快照。
    pub fn snapshot(&self) -> AppSnapshot {
        AppSnapshot {
            version: env!("CARGO_PKG_VERSION").into(),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            workspaces: self.workspaces.read().expect("ws poisoned").clone(),
            sessions: self.list_sessions(),
            plugins: self.registry.list_plugins(),
            config: self.config.read().expect("config poisoned").clone(),
        }
    }

    pub fn list_sessions(&self) -> Vec<SessionSummary> {
        let guard = self.sessions.read().expect("sessions poisoned");
        let mut list: Vec<SessionSummary> = guard.values().map(|s| s.summary()).collect();
        list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        list
    }

    pub fn get_session(&self, session_id: &str) -> Option<SessionDetail> {
        self.sessions
            .read()
            .expect("sessions poisoned")
            .get(session_id)
            .cloned()
    }

    pub async fn add_workspace(&self, path: &str) -> Result<Workspace, String> {
        let raw_path = Path::new(path.trim());
        if !raw_path.is_dir() {
            return Err(format!("工作区目录不存在: {path}"));
        }
        let canonical = raw_path
            .canonicalize()
            .map_err(|e| format!("解析目录失败: {e}"))?
            .to_string_lossy()
            .to_string();

        if let Some(existing) = self
            .workspaces
            .read()
            .expect("ws poisoned")
            .iter()
            .find(|w| w.path == canonical)
            .cloned()
        {
            return Ok(existing);
        }

        let name = Path::new(&canonical)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Workspace".into());
        let ws = Workspace {
            id: uuid::Uuid::new_v4().to_string(),
            path: canonical,
            name,
            added_at: now_millis(),
        };
        self.store
            .upsert_workspace(&ws)
            .await
            .map_err(|e| e.to_string())?;
        self.workspaces
            .write()
            .expect("ws poisoned")
            .push(ws.clone());
        self.emit_event(
            None,
            DaemonEventKind::WorkspaceAdded {
                workspace: ws.clone(),
            },
        )
        .await;
        Ok(ws)
    }

    pub async fn create_session(
        &self,
        workspace_path: &str,
        title: Option<String>,
        loop_plugin: Option<String>,
    ) -> Result<SessionDetail, String> {
        let ws = self.add_workspace(workspace_path).await?;
        let now = now_millis();
        let active_loop = loop_plugin
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| self.config.read().expect("config poisoned").active_loop_plugin.clone());

        let title = title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("{} · 新对话", ws.name));

        let detail = SessionDetail {
            id: uuid::Uuid::new_v4().to_string(),
            title,
            workspace_path: ws.path,
            loop_plugin: active_loop,
            status: SessionStatus::Idle,
            created_at: now,
            updated_at: now,
            turns: Vec::new(),
        };

        self.store
            .save_session(&detail)
            .await
            .map_err(|e| e.to_string())?;
        self.sessions
            .write()
            .expect("sessions poisoned")
            .insert(detail.id.clone(), detail.clone());
        self.emit_event(
            Some(&detail.id),
            DaemonEventKind::SessionCreated {
                session: detail.summary(),
            },
        )
        .await;
        Ok(detail)
    }

    pub async fn delete_session(&self, session_id: &str) -> Result<(), String> {
        let _ = self.cancel_turn(session_id).await;
        self.sessions
            .write()
            .expect("sessions poisoned")
            .remove(session_id);
        self.store
            .delete_session(session_id)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionDeleted {
                session_id: session_id.to_string(),
            },
        )
        .await;
        Ok(())
    }

    /// 向指定会话发送消息并异步调度激活的 AgentLoop 插件运行（返回新建 Turn ID）。
    pub async fn send_message(
        self: &Arc<Self>,
        session_id: &str,
        content: &str,
    ) -> Result<Turn, String> {
        let trimmed = content.trim().to_string();
        if trimmed.is_empty() {
            return Err("消息内容不能为空".into());
        }

        let turn_id = uuid::Uuid::new_v4().to_string();
        let now = now_millis();
        let turn = Turn {
            id: turn_id.clone(),
            session_id: session_id.to_string(),
            user_message: trimmed.clone(),
            status: SessionStatus::Running,
            started_at: now,
            ended_at: None,
            steps: Vec::new(),
            assistant_message: None,
            usage: None,
            error: None,
        };

        let (workspace_path, loop_plugin, history, updated_session) = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            if matches!(session.status, SessionStatus::Running | SessionStatus::WaitingApproval) {
                return Err("当前会话正在执行中，请等待完成或先取消".into());
            }
            let history = session.turns.clone();
            // 若仍是默认“新对话”标题，则按首条提问截断命名
            if session.turns.is_empty() && session.title.ends_with("· 新对话") {
                let short: String = trimmed.chars().take(28).collect();
                session.title = if trimmed.chars().count() > 28 {
                    format!("{short}…")
                } else {
                    short
                };
            }
            session.status = SessionStatus::Running;
            session.updated_at = now;
            session.turns.push(turn.clone());
            (
                PathBuf::from(&session.workspace_path),
                session.loop_plugin.clone(),
                history,
                session.clone(),
            )
        };

        self.store
            .save_session(&updated_session)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::TurnStarted {
                session_id: session_id.to_string(),
                turn_id: turn_id.clone(),
                user_message: trimmed.clone(),
                started_at: now,
            },
        )
        .await;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated {
                session: updated_session,
            },
        )
        .await;

        let cancel_flag = Arc::new(AtomicBool::new(false));
        self.active_cancels
            .lock()
            .expect("cancels poisoned")
            .insert(session_id.to_string(), Arc::clone(&cancel_flag));

        let config = self.config.read().expect("config poisoned").clone();
        let bridge: Arc<dyn PluginHostBridge> = Arc::clone(self) as Arc<dyn PluginHostBridge>;
        let ctx = Arc::new(PluginContext {
            session_id: session_id.to_string(),
            turn_id: turn_id.clone(),
            workspace_path,
            config,
            history,
            cancel: cancel_flag,
            bridge,
        });

        let kernel = Arc::clone(self);
        let sid = session_id.to_string();
        let tid = turn_id.clone();
        tokio::spawn(async move {
            let res = kernel
                .registry
                .invoke_plugin(&loop_plugin, "run", json!({ "prompt": trimmed }), ctx)
                .await;

            kernel
                .active_cancels
                .lock()
                .expect("cancels poisoned")
                .remove(&sid);

            let ended_at = now_millis();
            let (final_status, assistant_message, usage, error, saved_detail) = {
                let mut guard = kernel.sessions.write().expect("sessions poisoned");
                if let Some(session) = guard.get_mut(&sid) {
                    let (st, msg, usg, err) = match res {
                        Ok(val) => {
                            let parsed: LoopRunResult = serde_json::from_value(val)
                                .unwrap_or_else(|e| LoopRunResult {
                                    assistant_message: format!("插件返回解析异常: {e}"),
                                    usage: Default::default(),
                                });
                            (
                                SessionStatus::Idle,
                                Some(parsed.assistant_message),
                                Some(parsed.usage),
                                None,
                            )
                        }
                        Err(e) => {
                            let st = if e.contains("取消") {
                                SessionStatus::Cancelled
                            } else {
                                SessionStatus::Error
                            };
                            (st, None, None, Some(e))
                        }
                    };
                    session.status = st;
                    session.updated_at = ended_at;
                    if let Some(t) = session.turns.iter_mut().find(|t| t.id == tid) {
                        t.status = st;
                        t.ended_at = Some(ended_at);
                        t.assistant_message = msg.clone();
                        t.usage = usg.clone();
                        t.error = err.clone();
                    }
                    (st, msg, usg, err, Some(session.clone()))
                } else {
                    (SessionStatus::Cancelled, None, None, Some("会话已删除".into()), None)
                }
            };

            if let Some(detail) = saved_detail {
                let _ = kernel.store.save_session(&detail).await;
                kernel
                    .emit_event(
                        Some(&sid),
                        DaemonEventKind::TurnCompleted {
                            session_id: sid.clone(),
                            turn_id: tid,
                            status: final_status,
                            assistant_message,
                            usage,
                            error,
                            ended_at,
                        },
                    )
                    .await;
                kernel
                    .emit_event(
                        Some(&sid),
                        DaemonEventKind::SessionUpdated { session: detail },
                    )
                    .await;
            }
        });

        Ok(turn)
    }

    /// 处理用户来自 Desktop 或 CLI 的审批决策。
    pub async fn resolve_approval(
        &self,
        session_id: &str,
        approval_id: &str,
        decision: ApprovalDecision,
    ) -> Result<(), String> {
        let pending = {
            let mut guard = self.pending_approvals.lock().expect("approvals poisoned");
            guard
                .remove(approval_id)
                .ok_or_else(|| format!("审批请求不存在或已处理: {approval_id}"))?
        };
        if pending.session_id != session_id {
            return Err("审批请求不属于目标会话".into());
        }
        if decision == ApprovalDecision::ApproveAlways {
            self.always_approved
                .lock()
                .expect("always poisoned")
                .insert((session_id.to_string(), pending.command_or_target));
        }

        let new_approval_status = match decision {
            ApprovalDecision::ApproveOnce => ApprovalStatus::ApprovedOnce,
            ApprovalDecision::ApproveAlways => ApprovalStatus::ApprovedAlways,
            ApprovalDecision::Deny => ApprovalStatus::Denied,
        };

        let mut updated_step = None;
        let updated_session = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            if let Some(session) = guard.get_mut(session_id) {
                session.status = SessionStatus::Running;
                session.updated_at = now_millis();
                if let Some(turn) = session.turns.iter_mut().find(|t| t.id == pending.turn_id) {
                    turn.status = SessionStatus::Running;
                    for step in &mut turn.steps {
                        if let TrajectoryStep::Approval {
                            id,
                            status,
                            decision: dec_slot,
                            ..
                        } = step
                            && id == approval_id
                        {
                            *status = new_approval_status;
                            *dec_slot = Some(decision);
                            updated_step = Some(step.clone());
                        }
                    }
                }
                Some(session.clone())
            } else {
                None
            }
        };

        if let Some(session) = updated_session {
            let _ = self.store.save_session(&session).await;
        }
        if let Some(step) = updated_step {
            self.emit_event(
                Some(session_id),
                DaemonEventKind::StepUpserted {
                    session_id: session_id.to_string(),
                    turn_id: pending.turn_id.clone(),
                    step,
                },
            )
            .await;
        }
        self.emit_event(
            Some(session_id),
            DaemonEventKind::ApprovalResolved {
                session_id: session_id.to_string(),
                turn_id: pending.turn_id,
                approval_id: approval_id.to_string(),
                decision,
            },
        )
        .await;

        let _ = pending.tx.send(decision);
        Ok(())
    }

    /// 取消会话当前运行中的轮次，同时中止挂起审批。
    pub async fn cancel_turn(&self, session_id: &str) -> Result<(), String> {
        if let Some(flag) = self
            .active_cancels
            .lock()
            .expect("cancels poisoned")
            .get(session_id)
        {
            flag.store(true, Ordering::SeqCst);
        }

        // 若有挂起的审批，自动按拒绝解除阻塞
        let pending_ids: Vec<String> = {
            self.pending_approvals
                .lock()
                .expect("approvals poisoned")
                .iter()
                .filter(|(_, p)| p.session_id == session_id)
                .map(|(id, _)| id.clone())
                .collect()
        };
        for id in pending_ids {
            let _ = self
                .resolve_approval(session_id, &id, ApprovalDecision::Deny)
                .await;
        }
        Ok(())
    }

    pub fn list_plugins(&self) -> Vec<PluginInfo> {
        self.registry.list_plugins()
    }

    pub async fn toggle_plugin(&self, id: &str, enabled: bool) -> Result<PluginInfo, String> {
        let info = self.registry.set_enabled(id, enabled)?;
        self.store
            .save_plugin_state(&self.registry.persist_snapshot())
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            None,
            DaemonEventKind::PluginChanged {
                plugin: info.clone(),
            },
        )
        .await;
        Ok(info)
    }

    pub async fn install_local_plugin(&self, path: &str) -> Result<PluginInfo, String> {
        let dir = Path::new(path.trim());
        let info = self.registry.register_external_dir(dir, "local").await?;
        self.store
            .save_plugin_state(&self.registry.persist_snapshot())
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            None,
            DaemonEventKind::PluginChanged {
                plugin: info.clone(),
            },
        )
        .await;
        Ok(info)
    }

    pub fn get_config(&self) -> RuntimeConfig {
        self.config.read().expect("config poisoned").clone()
    }

    pub async fn update_config(&self, patch: RuntimeConfigPatch) -> Result<RuntimeConfig, String> {
        let updated = {
            let mut guard = self.config.write().expect("config poisoned");
            if let Some(v) = patch.active_loop_plugin {
                guard.active_loop_plugin = v;
            }
            if let Some(v) = patch.active_model_plugin {
                guard.active_model_plugin = v;
            }
            if let Some(v) = patch.model_base_url {
                guard.model_base_url = v;
            }
            if let Some(v) = patch.model_api_key {
                guard.model_api_key = v;
            }
            if let Some(v) = patch.model_name {
                guard.model_name = v;
            }
            if let Some(v) = patch.acp_command {
                guard.acp_command = v;
            }
            if let Some(v) = patch.acp_args {
                guard.acp_args = v;
            }
            if let Some(v) = patch.auto_approve_read {
                guard.auto_approve_read = v;
            }
            if let Some(v) = patch.theme {
                guard.theme = v;
            }
            guard.clone()
        };
        self.store
            .save_config(&updated)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            None,
            DaemonEventKind::ConfigChanged {
                config: updated.clone(),
            },
        )
        .await;
        Ok(updated)
    }

    pub fn workspace_files(&self, path: &str) -> Result<Vec<WorkspaceTreeEntry>, String> {
        scan_tree(Path::new(path), ".", 150)
    }

    pub async fn workspace_git(&self, path: &str) -> WorkspaceGitSummary {
        inspect_git_summary(Path::new(path)).await
    }
}

impl PluginHostBridge for VibeOneKernel {
    fn call_plugin<'a>(
        &'a self,
        plugin_id: &'a str,
        operation: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            self.registry
                .invoke_plugin(plugin_id, operation, input, ctx)
                .await
        })
    }

    fn list_tools<'a>(&'a self) -> BoxFuture<'a, Vec<ToolDescriptor>> {
        Box::pin(async move { self.registry.list_tools() })
    }

    fn call_tool_by_name<'a>(
        &'a self,
        tool_name: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move { self.registry.call_tool(tool_name, input, ctx).await })
    }

    fn request_approval<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        title: &'a str,
        description: &'a str,
        command_or_target: &'a str,
        risk_level: RiskLevel,
    ) -> BoxFuture<'a, Result<ApprovalDecision, String>> {
        Box::pin(async move {
            let auto_read = self.config.read().expect("config poisoned").auto_approve_read;
            let already_always = self
                .always_approved
                .lock()
                .expect("always poisoned")
                .contains(&(session_id.to_string(), command_or_target.to_string()));
            if already_always || (auto_read && risk_level == RiskLevel::Low) {
                return Ok(ApprovalDecision::ApproveOnce);
            }

            let approval_id = uuid::Uuid::new_v4().to_string();
            let step = TrajectoryStep::Approval {
                id: approval_id.clone(),
                title: title.to_string(),
                description: description.to_string(),
                command_or_target: command_or_target.to_string(),
                risk_level,
                status: ApprovalStatus::Pending,
                decision: None,
            };

            let (tx, rx) = oneshot::channel();
            self.pending_approvals
                .lock()
                .expect("approvals poisoned")
                .insert(
                    approval_id.clone(),
                    PendingApproval {
                        session_id: session_id.to_string(),
                        turn_id: turn_id.to_string(),
                        command_or_target: command_or_target.to_string(),
                        tx,
                    },
                );

            let saved = {
                let mut guard = self.sessions.write().expect("sessions poisoned");
                if let Some(session) = guard.get_mut(session_id) {
                    session.status = SessionStatus::WaitingApproval;
                    session.updated_at = now_millis();
                    if let Some(turn) = session.turns.iter_mut().find(|t| t.id == turn_id) {
                        turn.status = SessionStatus::WaitingApproval;
                        turn.steps.push(step.clone());
                    }
                    Some(session.clone())
                } else {
                    None
                }
            };
            if let Some(detail) = saved {
                let _ = self.store.save_session(&detail).await;
            }

            self.emit_event(
                Some(session_id),
                DaemonEventKind::StepUpserted {
                    session_id: session_id.to_string(),
                    turn_id: turn_id.to_string(),
                    step: step.clone(),
                },
            )
            .await;
            self.emit_event(
                Some(session_id),
                DaemonEventKind::ApprovalRequested {
                    session_id: session_id.to_string(),
                    turn_id: turn_id.to_string(),
                    approval: step,
                },
            )
            .await;

            match rx.await {
                Ok(decision) => Ok(decision),
                Err(_) => Ok(ApprovalDecision::Deny),
            }
        })
    }

    fn emit_step<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        step: TrajectoryStep,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let saved = {
                let mut guard = self.sessions.write().expect("sessions poisoned");
                if let Some(session) = guard.get_mut(session_id) {
                    session.updated_at = now_millis();
                    if let Some(turn) = session.turns.iter_mut().find(|t| t.id == turn_id) {
                        if let Some(existing) = turn
                            .steps
                            .iter_mut()
                            .find(|s| s.id() == step.id())
                        {
                            *existing = step.clone();
                        } else {
                            turn.steps.push(step.clone());
                        }
                    }
                    Some(session.clone())
                } else {
                    None
                }
            };
            if let Some(detail) = saved {
                let _ = self.store.save_session(&detail).await;
            }
            self.emit_event(
                Some(session_id),
                DaemonEventKind::StepUpserted {
                    session_id: session_id.to_string(),
                    turn_id: turn_id.to_string(),
                    step,
                },
            )
            .await;
        })
    }

    fn emit_assistant_delta<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        delta: String,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            {
                let mut guard = self.sessions.write().expect("sessions poisoned");
                if let Some(session) = guard.get_mut(session_id) {
                    if let Some(turn) = session.turns.iter_mut().find(|t| t.id == turn_id) {
                        let buf = turn.assistant_message.get_or_insert_with(String::new);
                        buf.push_str(&delta);
                    }
                }
            }
            self.emit_event(
                Some(session_id),
                DaemonEventKind::AssistantDelta {
                    session_id: session_id.to_string(),
                    turn_id: turn_id.to_string(),
                    delta,
                },
            )
            .await;
        })
    }
}
