//! VibeOne 无头核心调度器 (`VibeOneKernel`)。
//! 协调工作区、工程项目、多 Agent 协作空间、配置档案与探测、会话生命周期（排队/置顶/归档/恢复/产物/附件）、插件总线与审批/输入门控。

use crate::{
    registry::PluginRegistry,
    store::{V2Store, now_millis},
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    process::Command,
    sync::{broadcast, oneshot},
};
use vibeone_plugins_builtin::{
    BoxFuture, LoopRunResult, PluginContext, PluginHostBridge, ToolDescriptor,
    tools_workspace::{
        discover_skills, discover_workspace_capabilities, fuzzy_search_files, inspect_git_summary,
        scan_tree,
    },
};
use vibeone_protocol::{
    AgentProfile, AppSnapshot, ApprovalDecision, ApprovalStatus, ArtifactRecord, AttachmentMeta,
    CreateArtifactRequest, CreateSessionRequest, DaemonEvent, DaemonEventKind, DiagnosticsReport,
    GroupMessage, InputFieldSpec, PairedDevice, PluginInfo, PluginInspectResult, ProbeRequest,
    ProbeResult, Project, PromoteSessionToAgentRequest, QueuedMessage, RemoteConfig, RemoteStatus,
    RiskLevel, RuntimeConfig,
    RuntimeConfigPatch, SaveProjectRequest, SaveSpaceAgentRequest, SessionDetail, SessionMetaPatch,
    SessionStatus, SessionSummary, SkillInfo, SpaceAgent, SpaceGroup, TrajectoryStep, Turn,
    UploadAttachmentRequest, Workspace, WorkspaceCapabilities, WorkspaceGitSummary,
    WorkspaceTreeEntry,
};

struct PendingApproval {
    session_id: String,
    turn_id: String,
    command_or_target: String,
    tx: oneshot::Sender<ApprovalDecision>,
}

struct PendingInput {
    session_id: String,
    turn_id: String,
    tx: oneshot::Sender<Option<Value>>,
}

/// 无头核心微内核。通过 `Arc<VibeOneKernel>` 被 Daemon / Tauri / 测试直接持有。
pub struct VibeOneKernel {
    data_dir: PathBuf,
    store: V2Store,
    registry: Arc<PluginRegistry>,
    workspaces: RwLock<Vec<Workspace>>,
    projects: RwLock<Vec<Project>>,
    space_agents: RwLock<Vec<SpaceAgent>>,
    space_groups: RwLock<Vec<SpaceGroup>>,
    profiles: RwLock<Vec<AgentProfile>>,
    sessions: RwLock<HashMap<String, SessionDetail>>,
    config: RwLock<RuntimeConfig>,
    remote_config: RwLock<RemoteConfig>,
    remote_status: RwLock<RemoteStatus>,
    paired_devices: RwLock<Vec<PairedDevice>>,
    pending_approvals: Mutex<HashMap<String, PendingApproval>>,
    pending_inputs: Mutex<HashMap<String, PendingInput>>,
    always_approved: Mutex<HashSet<(String, String)>>,
    active_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    events_tx: broadcast::Sender<DaemonEvent>,
    seq: AtomicU64,
}

impl VibeOneKernel {
    /// 打开或恢复内核实例，并加载默认工作区、工程项目、配置档案与内置/外部插件。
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

        let mut projects = store.load_projects().await.map_err(|e| e.to_string())?;
        if projects.is_empty() && !workspaces.is_empty() {
            let now = now_millis();
            for ws in &workspaces {
                projects.push(Project {
                    id: format!("proj-{}", ws.id),
                    name: ws.name.clone(),
                    paths: vec![ws.path.clone()],
                    color: "#3b82f6".into(),
                    created_at: now,
                    updated_at: now,
                });
            }
            store.save_projects(&projects).await.map_err(|e| e.to_string())?;
        }

        let space_agents = store.load_space_agents().await.map_err(|e| e.to_string())?;
        let space_groups = store.load_space_groups().await.map_err(|e| e.to_string())?;
        let profiles = store.load_profiles().await.map_err(|e| e.to_string())?;
        let recovered_sessions = store.recover_sessions().await.map_err(|e| e.to_string())?;
        let mut session_map = HashMap::new();
        for s in recovered_sessions {
            session_map.insert(s.id.clone(), s);
        }

        let config = store.load_config().await.map_err(|e| e.to_string())?;
        let plugin_state = store.load_plugin_state().await.map_err(|e| e.to_string())?;
        let remote_config = store.load_remote_config().await.map_err(|e| e.to_string())?;
        let paired_devices = store.load_paired_devices().await.map_err(|e| e.to_string())?;
        let remote_status = RemoteStatus {
            config: remote_config.clone(),
            devices: paired_devices.clone(),
            ..Default::default()
        };

        let registry = Arc::new(PluginRegistry::new(plugin_state));
        let ws_dirs: Vec<PathBuf> = workspaces.iter().map(|w| PathBuf::from(&w.path)).collect();
        registry.discover(&data_dir, &ws_dirs).await;

        let (events_tx, _) = broadcast::channel(512);
        let kernel = Arc::new(Self {
            data_dir,
            store,
            registry,
            workspaces: RwLock::new(workspaces),
            projects: RwLock::new(projects),
            space_agents: RwLock::new(space_agents),
            space_groups: RwLock::new(space_groups),
            profiles: RwLock::new(profiles),
            sessions: RwLock::new(session_map),
            config: RwLock::new(config),
            remote_config: RwLock::new(remote_config),
            remote_status: RwLock::new(remote_status),
            paired_devices: RwLock::new(paired_devices),
            pending_approvals: Mutex::new(HashMap::new()),
            pending_inputs: Mutex::new(HashMap::new()),
            always_approved: Mutex::new(HashSet::new()),
            active_cancels: Mutex::new(HashMap::new()),
            events_tx,
            seq: AtomicU64::new(1),
        });
        // 启动时幂等补齐：每个项目默认配备受保护的项目 Master，历史 Agent Team 缺失 Master 时亦自动补齐
        kernel.ensure_default_masters().await;
        Ok(kernel)
    }

    /// 幂等确保：
    /// 1) 每个有关联工作目录的项目都拥有唯一 1 个受保护的项目 Leader Agent（总控指挥官）；
    /// 2) 迁移并清理历史版本遗留的群级重复 Master（`is_master && team_id.is_some()`）与无对话轮次的重复空 `Leader · ...` 孤儿会话；
    /// 3) 为所有缺失或悬空 `session_id` 的单 Agent 自动补建并绑定专属持久会话，确保点击任意单 Agent 都能立刻打开；
    /// 4) 每个 Agent 群组统一关联项目唯一 Leader，并拥有明确指向单 Agent 成员的 `owner_agent_id`（群负责人）。
    async fn ensure_default_masters(&self) {
        let mut changed = false;
        let projects = self.projects.read().expect("projects poisoned").clone();
        for proj in &projects {
            if self.ensure_project_master_inner(proj).await {
                changed = true;
            }
        }

        // 1. 收集并移除历史版本遗留的群级 Master（team_id.is_some() && is_master）
        let mut legacy_team_master_ids: HashSet<String> = HashSet::new();
        let mut legacy_session_candidates: Vec<String> = Vec::new();
        {
            let mut agents = self.space_agents.write().expect("agents poisoned");
            agents.retain(|a| {
                if a.is_master && a.team_id.is_some() {
                    legacy_team_master_ids.insert(a.id.clone());
                    if let Some(sid) = &a.session_id {
                        legacy_session_candidates.push(sid.clone());
                    }
                    changed = true;
                    false
                } else {
                    true
                }
            });
        }

        // 2. 修复所有悬空或缺失 session_id 的单 Agent（旧数据库迁移自愈）
        let broken_agents: Vec<SpaceAgent> = {
            let agents = self.space_agents.read().expect("agents poisoned");
            agents
                .iter()
                .filter(|a| {
                    !a.is_master
                        && !a
                            .session_id
                            .as_deref()
                            .map(|sid| self.get_session(sid).is_some())
                            .unwrap_or(false)
                })
                .cloned()
                .collect()
        };
        for agent in broken_agents {
            let workspace_path = projects
                .iter()
                .find(|p| p.id == agent.project_id)
                .and_then(|p| p.paths.first().cloned())
                .or_else(|| {
                    self.workspaces
                        .read()
                        .expect("ws poisoned")
                        .first()
                        .map(|w| w.path.clone())
                });
            let Some(ws) = workspace_path else {
                continue;
            };
            if let Ok(new_session) = self
                .create_session(CreateSessionRequest {
                    workspace_path: ws,
                    project_id: Some(agent.project_id.clone()),
                    profile_id: Some(agent.profile_id.clone()),
                    model: agent.model.clone(),
                    title: Some(agent.name.clone()),
                    loop_plugin: None,
                    avatar_color: Some(agent.avatar_color.clone()),
                    avatar_shape: Some(agent.avatar_shape.clone()),
                })
                .await
            {
                let mut agents = self.space_agents.write().expect("agents poisoned");
                if let Some(target) = agents.iter_mut().find(|a| a.id == agent.id) {
                    target.session_id = Some(new_session.id);
                    changed = true;
                }
            }
        }

        // 3. 规范所有 Agent 群组：移出旧群级 Master，统一关联项目唯一 Leader，并修正 owner_agent_id
        let agents_snapshot = self.space_agents.read().expect("agents poisoned").clone();
        {
            let mut groups = self.space_groups.write().expect("groups poisoned");
            for g in groups.iter_mut() {
                let project_leader = agents_snapshot
                    .iter()
                    .find(|a| a.project_id == g.project_id && a.is_master && a.team_id.is_none());

                let before_len = g.member_agent_ids.len();
                g.member_agent_ids.retain(|mid| {
                    !legacy_team_master_ids.contains(mid)
                        && agents_snapshot
                            .iter()
                            .any(|a| &a.id == mid && !a.is_master)
                });
                if g.member_agent_ids.len() != before_len {
                    changed = true;
                }

                if let Some(leader) = project_leader {
                    if g.master_agent_id.as_deref() != Some(leader.id.as_str()) {
                        g.master_agent_id = Some(leader.id.clone());
                        g.master_session_id = leader.session_id.clone();
                        changed = true;
                    }
                }

                let owner_valid = g
                    .owner_agent_id
                    .as_deref()
                    .map(|oid| g.member_agent_ids.iter().any(|mid| mid == oid))
                    .unwrap_or(false);

                if !owner_valid {
                    let next_owner = g.member_agent_ids.first().cloned();
                    if g.owner_agent_id != next_owner {
                        g.owner_agent_id = next_owner;
                        changed = true;
                    }
                }
            }
        }

        // 4. 清理无真实对话轮次（turns 为空）的旧群级 Master 会话与未绑定的重复 `Leader · ...` 孤儿空会话
        let active_agent_session_ids: HashSet<String> = agents_snapshot
            .iter()
            .filter_map(|a| a.session_id.clone())
            .collect();
        let orphan_empty_leader_ids: Vec<String> = {
            let sessions = self.sessions.read().expect("sessions poisoned");
            sessions
                .values()
                .filter(|s| {
                    s.turns.is_empty()
                        && !active_agent_session_ids.contains(&s.id)
                        && (legacy_session_candidates.contains(&s.id)
                            || s.title.starts_with("Leader · "))
                })
                .map(|s| s.id.clone())
                .collect()
        };
        for sid in orphan_empty_leader_ids {
            {
                let mut sessions = self.sessions.write().expect("sessions poisoned");
                sessions.remove(&sid);
            }
            let _ = self.store.delete_session(&sid).await;
            changed = true;
        }

        if changed {
            self.emit_space_updated().await;
        }
    }

    fn ensure_project_master_inner<'a>(&'a self, project: &'a Project) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            let Some(workspace_path) = project.paths.first().cloned() else {
                return false;
            };
            let existing = {
                let agents = self.space_agents.read().expect("agents poisoned");
                agents
                    .iter()
                    .find(|a| a.project_id == project.id && a.is_master && a.team_id.is_none())
                    .cloned()
            };
            if let Some(agent) = existing
                && agent
                    .session_id
                    .as_deref()
                    .map(|sid| self.get_session(sid).is_some())
                    .unwrap_or(false)
            {
                return false;
            }

            let default_profile = self.get_config().default_profile_id;
            let default_model = self
                .list_profiles()
                .into_iter()
                .find(|p| p.id == default_profile)
                .map(|p| p.model_name)
                .filter(|m| !m.trim().is_empty());

            let Ok(master_session) = self
                .create_session(CreateSessionRequest {
                    workspace_path,
                    project_id: Some(project.id.clone()),
                    profile_id: Some(default_profile.clone()),
                    model: default_model.clone(),
                    title: Some(format!("Leader · {}", project.name)),
                    loop_plugin: None,
                    avatar_color: Some("#3564f5".into()),
                    avatar_shape: Some("hexagon".into()),
                })
                .await
            else {
                return false;
            };

            let master_id = format!("master-proj-{}", project.id);
            let master_agent = SpaceAgent {
                id: master_id.clone(),
                project_id: project.id.clone(),
                name: "Leader".into(),
                role: format!(
                    "「{}」项目默认 Leader Agent：统筹项目需求、架构决策与多 Agent 协作（受系统保护不可删除）",
                    project.name
                ),
                avatar_color: "#3564f5".into(),
                avatar_shape: "hexagon".into(),
                profile_id: default_profile,
                model: default_model,
                system_prompt: format!(
                    "你是项目「{}」的默认 Leader Agent（总控指挥官，受系统保护、常驻项目空间）。\
                    你负责理解全局上下文、拆解任务并协调项目内的专业 Agent 与 Agent Team。",
                    project.name
                ),
                session_id: Some(master_session.id),
                is_master: true,
                team_id: None,
            };
            {
                let mut agents = self.space_agents.write().expect("agents poisoned");
                agents.retain(|a| !(a.project_id == project.id && a.is_master && a.team_id.is_none()));
                agents.insert(0, master_agent);
            }
            true
        })
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn subscribe(&self) -> broadcast::Receiver<DaemonEvent> {
        self.events_tx.subscribe()
    }

    async fn emit_event(&self, session_id: Option<&str>, kind: DaemonEventKind) {
        let is_high_freq_delta = matches!(kind, DaemonEventKind::AssistantDelta { .. });
        let evt = DaemonEvent {
            seq: self.seq.fetch_add(1, Ordering::SeqCst),
            timestamp: now_millis(),
            payload: kind,
        };
        // 先实时广播到 WebSocket，确保前端毫秒级收到流式帧，绝不被 SQLite 写入阻塞
        let _ = self.events_tx.send(evt.clone());
        // 高频逐 token 增量已实时累积在内存并在 turn_completed 完整落盘，跳过逐帧写盘避免 I/O 抖动
        if !is_high_freq_delta {
            let _ = self.store.append_event(session_id, &evt).await;
        }
    }

    pub fn snapshot(&self) -> AppSnapshot {
        AppSnapshot {
            version: env!("CARGO_PKG_VERSION").into(),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            workspaces: self.workspaces.read().expect("ws poisoned").clone(),
            projects: self.projects.read().expect("projects poisoned").clone(),
            space_agents: self.space_agents.read().expect("agents poisoned").clone(),
            space_groups: self.space_groups.read().expect("groups poisoned").clone(),
            profiles: self.list_profiles(),
            sessions: self.list_sessions(),
            plugins: self.registry.list_plugins(),
            config: self.config.read().expect("config poisoned").clone(),
            remote: self.get_remote_status(),
        }
    }

    // ==================== 工作区 & 项目管理 ====================

    async fn register_workspace_only(&self, path: &str) -> Result<Workspace, String> {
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
            path: canonical.clone(),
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
        self.registry
            .discover(&self.data_dir, &[PathBuf::from(&canonical)])
            .await;

        self.emit_event(
            None,
            DaemonEventKind::WorkspaceAdded {
                workspace: ws.clone(),
            },
        )
        .await;
        Ok(ws)
    }

    pub async fn add_workspace(&self, path: &str) -> Result<Workspace, String> {
        let ws = self.register_workspace_only(path).await?;

        // 若还没有任何项目包含此工作区，自动创建关联项目
        let has_proj = self
            .projects
            .read()
            .expect("projects poisoned")
            .iter()
            .any(|p| p.paths.contains(&ws.path));
        if !has_proj {
            let _ = self
                .save_project(SaveProjectRequest {
                    id: None,
                    name: Some(ws.name.clone()),
                    paths: Some(vec![ws.path.clone()]),
                    add_path: None,
                    color: Some("#3b82f6".into()),
                })
                .await;
        }
        Ok(ws)
    }

    pub async fn save_project(&self, req: SaveProjectRequest) -> Result<Project, String> {
        let now = now_millis();
        if let Some(add) = &req.add_path
            && !add.trim().is_empty()
        {
            let _ = self.register_workspace_only(add).await?;
        }
        if let Some(paths) = &req.paths {
            for p in paths {
                if !Path::new(p).is_dir() {
                    return Err(format!("目录不存在: {p}"));
                }
            }
        }

        let saved = {
            let mut guard = self.projects.write().expect("projects poisoned");
            if let Some(id) = req.id.as_deref()
                && let Some(existing) = guard.iter_mut().find(|p| p.id == id)
            {
                if let Some(name) = req.name {
                    let t = name.trim().to_string();
                    if !t.is_empty() {
                        existing.name = t;
                    }
                }
                if let Some(paths) = req.paths {
                    existing.paths = paths;
                }
                if let Some(add) = req.add_path {
                    let canonical = Path::new(add.trim())
                        .canonicalize()
                        .unwrap_or_else(|_| PathBuf::from(add.trim()))
                        .to_string_lossy()
                        .to_string();
                    if !existing.paths.contains(&canonical) {
                        existing.paths.push(canonical);
                    }
                }
                if let Some(color) = req.color {
                    existing.color = color;
                }
                existing.updated_at = now;
                existing.clone()
            } else {
                let name = req
                    .name
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "项目名称不能为空".to_string())?;
                let mut paths = req.paths.unwrap_or_default();
                if let Some(add) = req.add_path {
                    let canonical = Path::new(add.trim())
                        .canonicalize()
                        .unwrap_or_else(|_| PathBuf::from(add.trim()))
                        .to_string_lossy()
                        .to_string();
                    if !paths.contains(&canonical) {
                        paths.push(canonical);
                    }
                }
                let proj = Project {
                    id: req.id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                    name,
                    paths,
                    color: req.color.unwrap_or_else(|| "#3b82f6".into()),
                    created_at: now,
                    updated_at: now,
                };
                guard.push(proj.clone());
                proj
            }
        };

        let snapshot_list = self.projects.read().expect("projects poisoned").clone();
        self.store
            .save_projects(&snapshot_list)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            None,
            DaemonEventKind::ProjectSaved {
                project: saved.clone(),
            },
        )
        .await;
        if self.ensure_project_master_inner(&saved).await {
            self.emit_space_updated().await;
        }
        Ok(saved)
    }

    pub async fn delete_project(&self, id: &str) -> Result<(), String> {
        let removed = {
            let mut guard = self.projects.write().expect("projects poisoned");
            let before = guard.len();
            guard.retain(|p| p.id != id);
            before != guard.len()
        };
        if removed {
            let list = self.projects.read().expect("projects poisoned").clone();
            self.store
                .save_projects(&list)
                .await
                .map_err(|e| e.to_string())?;
            {
                let mut agents = self.space_agents.write().expect("agents poisoned");
                agents.retain(|a| !(a.project_id == id && a.is_master && a.team_id.is_none()));
            }
            self.emit_space_updated().await;
            self.emit_event(
                None,
                DaemonEventKind::ProjectDeleted {
                    project_id: id.to_string(),
                },
            )
            .await;
        }
        Ok(())
    }

    // ==================== 多 Agent 空间与群聊 ====================

    async fn emit_space_updated(&self) {
        let agents = self.space_agents.read().expect("agents poisoned").clone();
        let groups = self.space_groups.read().expect("groups poisoned").clone();
        let _ = self.store.save_space_agents(&agents).await;
        let _ = self.store.save_space_groups(&groups).await;
        self.emit_event(None, DaemonEventKind::SpaceUpdated { agents, groups })
            .await;
    }

    pub async fn save_space_agent(
        &self,
        req: SaveSpaceAgentRequest,
    ) -> Result<SpaceAgent, String> {
        let project = self
            .projects
            .read()
            .expect("projects poisoned")
            .iter()
            .find(|p| p.id == req.project_id)
            .cloned()
            .ok_or_else(|| "所属项目不存在".to_string())?;

        let workspace_path = project
            .paths
            .first()
            .cloned()
            .ok_or_else(|| "该项目尚未关联工作区目录".to_string())?;

        let existing_id = req.id.clone();
        let agent_id = existing_id
            .clone()
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());

        let profile_id = req
            .profile_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| self.get_config().default_profile_id);

        let model = req
            .model
            .clone()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let existing_meta = {
            self.space_agents
                .read()
                .expect("agents poisoned")
                .iter()
                .find(|a| a.id == agent_id)
                .map(|a| (a.session_id.clone(), a.is_master, a.team_id.clone()))
        };
        let (existing_session, is_master, team_id) =
            existing_meta.unwrap_or((None, false, None));
        let session_id = match existing_session {
            Some(sid) if self.get_session(&sid).is_some() => {
                let _ = self
                    .update_session_meta(
                        &sid,
                        SessionMetaPatch {
                            profile_id: Some(profile_id.clone()),
                            model: model.clone(),
                            avatar_color: req.avatar_color.clone(),
                            avatar_shape: req.avatar_shape.clone(),
                            ..Default::default()
                        },
                    )
                    .await;
                sid
            }
            _ => {
                let s = self
                    .create_session(CreateSessionRequest {
                        workspace_path,
                        project_id: Some(req.project_id.clone()),
                        profile_id: Some(profile_id.clone()),
                        model: model.clone(),
                        title: Some(format!("@{}", req.name.trim())),
                        loop_plugin: None,
                        avatar_color: req.avatar_color.clone(),
                        avatar_shape: req.avatar_shape.clone(),
                    })
                    .await?;
                s.id
            }
        };

        let saved = SpaceAgent {
            id: agent_id.clone(),
            project_id: req.project_id,
            name: req.name.trim().to_string(),
            role: req.role.trim().to_string(),
            avatar_color: req.avatar_color.unwrap_or_else(|| "#3564f5".into()),
            avatar_shape: req.avatar_shape.unwrap_or_else(|| "hexagon".into()),
            profile_id,
            model,
            system_prompt: req.system_prompt.unwrap_or_default(),
            session_id: Some(session_id),
            is_master,
            team_id,
        };

        {
            let mut guard = self.space_agents.write().expect("agents poisoned");
            if let Some(pos) = guard.iter().position(|a| a.id == agent_id) {
                guard[pos] = saved.clone();
            } else {
                guard.push(saved.clone());
            }
        }
        // 若指定了目标 Agent Team，则自动将该专属 Agent 加入对应团队成员列表
        if let Some(target_team_id) = req.join_team_id.filter(|s| !s.trim().is_empty())
            && !saved.is_master
        {
            let mut groups = self.space_groups.write().expect("groups poisoned");
            if let Some(g) = groups.iter_mut().find(|g| g.id == target_team_id)
                && !g.member_agent_ids.contains(&saved.id)
            {
                g.member_agent_ids.push(saved.id.clone());
                g.updated_at = now_millis();
            }
        }
        self.emit_space_updated().await;
        Ok(saved)
    }

    /// 将普通单聊（闲聊）配置预设后升级为正式 Agent（保留历史会话记录，之后即可加入 Agent Team）。
    pub async fn promote_session_to_agent(
        &self,
        session_id: &str,
        req: PromoteSessionToAgentRequest,
    ) -> Result<SpaceAgent, String> {
        let name = req.name.trim();
        if name.is_empty() {
            return Err("Agent 名称不能为空".into());
        }
        let role = req.role.trim();
        if role.is_empty() {
            return Err("请填写 Agent 职责或角色预设".into());
        }

        let session = self
            .get_session(session_id)
            .ok_or_else(|| format!("会话不存在: {session_id}"))?;

        if self
            .space_agents
            .read()
            .expect("agents poisoned")
            .iter()
            .any(|a| a.session_id.as_deref() == Some(session_id))
        {
            return Err("该会话已具备 Agent 身份，无需重复转换".into());
        }

        // 解析所属项目（优先显式传入，其次沿用会话项目或按工作区匹配，否则自动归入首个项目）
        let project_id = req
            .project_id
            .filter(|s| !s.trim().is_empty())
            .or_else(|| session.project_id.clone())
            .or_else(|| {
                self.projects
                    .read()
                    .expect("projects poisoned")
                    .iter()
                    .find(|p| p.paths.iter().any(|d| d == &session.workspace_path))
                    .or_else(|| {
                        self.projects
                            .read()
                            .expect("projects poisoned")
                            .first()
                            .cloned()
                            .as_ref()
                            .and(None)
                    })
                    .map(|p| p.id.clone())
            })
            .or_else(|| {
                self.projects
                    .read()
                    .expect("projects poisoned")
                    .first()
                    .map(|p| p.id.clone())
            })
            .ok_or_else(|| "请先创建一个项目再将单聊转为 Agent".to_string())?;

        let avatar_color = req
            .avatar_color
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| session.avatar_color.clone());
        let avatar_shape = req
            .avatar_shape
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "hexagon".into());
        let profile_id = req
            .profile_id
            .filter(|s| !s.trim().is_empty())
            .or_else(|| session.profile_id.clone())
            .unwrap_or_else(|| self.get_config().default_profile_id);

        let model = req
            .model
            .filter(|s| !s.trim().is_empty())
            .or_else(|| session.model.clone());

        // 同步更新原会话的标题、头像、默认模型与项目绑定（完整保留原有 turns 对话历史）
        let updated_session = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let s = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            s.project_id = Some(project_id.clone());
            s.profile_id = Some(profile_id.clone());
            if model.is_some() {
                s.model = model.clone();
            }
            s.avatar_color = avatar_color.clone();
            s.avatar_shape = avatar_shape.clone();
            if s.title.trim().is_empty() || s.title == "新建对话" {
                s.title = format!("@{name}");
            }
            s.updated_at = now_millis();
            s.clone()
        };
        let _ = self.store.save_session(&updated_session).await;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated {
                session: updated_session,
            },
        )
        .await;

        let agent = SpaceAgent {
            id: uuid::Uuid::new_v4().to_string(),
            project_id,
            name: name.to_string(),
            role: role.to_string(),
            avatar_color,
            avatar_shape,
            profile_id,
            model,
            system_prompt: req
                .system_prompt
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("你是团队中的【{name}】，专注于：{role}。")),
            session_id: Some(session_id.to_string()),
            is_master: false,
            team_id: None,
        };

        self.space_agents
            .write()
            .expect("agents poisoned")
            .push(agent.clone());
        self.emit_space_updated().await;
        Ok(agent)
    }

    pub async fn delete_space_agent(&self, agent_id: &str) -> Result<(), String> {
        {
            let agents = self.space_agents.read().expect("agents poisoned");
            if let Some(target) = agents.iter().find(|a| a.id == agent_id)
                && target.is_master
            {
                let owner_alive = match target.team_id.as_deref() {
                    Some(tid) => self
                        .space_groups
                        .read()
                        .expect("groups poisoned")
                        .iter()
                        .any(|g| g.id == tid),
                    None => self
                        .projects
                        .read()
                        .expect("projects poisoned")
                        .iter()
                        .any(|p| p.id == target.project_id),
                };
                if owner_alive {
                    return Err(
                        "Leader Agent 是受系统保护的默认总控角色，除非删除所属 Agent Team / 项目，否则无法删除".into(),
                    );
                }
            }
        }
        self.space_agents
            .write()
            .expect("agents poisoned")
            .retain(|a| a.id != agent_id);
        for g in self.space_groups.write().expect("groups poisoned").iter_mut() {
            g.member_agent_ids.retain(|id| id != agent_id);
        }
        self.emit_space_updated().await;
        Ok(())
    }

    /// 创建 Agent 群组：由项目内的单角色 Agent 组成，并指定 1 位默认群负责人（未 @ 成员时默认发给负责人）；
    /// 全项目共用 1 个唯一固定 Leader Agent，不再为每个群组重复生成同名 Leader。
    pub async fn create_space_group(
        &self,
        project_id: &str,
        name: &str,
        member_agent_ids: Vec<String>,
        owner_agent_id: Option<String>,
        _profile_id: Option<String>,
        _model: Option<String>,
    ) -> Result<SpaceGroup, String> {
        let team_name = name.trim();
        if team_name.is_empty() {
            return Err("Agent 群组名称不能为空".into());
        }

        let project = self
            .projects
            .read()
            .expect("projects poisoned")
            .iter()
            .find(|p| p.id == project_id)
            .cloned()
            .ok_or_else(|| "所属项目不存在".to_string())?;
        let _ = project
            .paths
            .first()
            .ok_or_else(|| "该项目尚未关联工作区目录".to_string())?;

        let _ = self.ensure_project_master_inner(&project).await;

        let (project_leader_id, project_leader_session_id, mut final_members) = {
            let agents = self.space_agents.read().expect("agents poisoned");
            let leader = agents
                .iter()
                .find(|a| a.project_id == project_id && a.is_master && a.team_id.is_none());
            let mut dedup = Vec::new();
            for mid in member_agent_ids {
                if agents.iter().any(|a| a.id == mid) && !dedup.contains(&mid) {
                    dedup.push(mid);
                }
            }
            if dedup.is_empty()
                && let Some(l) = leader
            {
                dedup.push(l.id.clone());
            }
            (
                leader.map(|l| l.id.clone()),
                leader.and_then(|l| l.session_id.clone()),
                dedup,
            )
        };

        let resolved_owner = owner_agent_id
            .filter(|id| !id.trim().is_empty())
            .and_then(|oid| {
                let exists = self
                    .space_agents
                    .read()
                    .expect("agents poisoned")
                    .iter()
                    .any(|a| a.id == oid);
                if exists {
                    if !final_members.contains(&oid) {
                        final_members.insert(0, oid.clone());
                    }
                    Some(oid)
                } else {
                    None
                }
            })
            .or_else(|| final_members.first().cloned())
            .or_else(|| project_leader_id.clone());

        let team_id = uuid::Uuid::new_v4().to_string();
        let group = SpaceGroup {
            id: team_id,
            project_id: project_id.to_string(),
            name: team_name.to_string(),
            member_agent_ids: final_members,
            owner_agent_id: resolved_owner,
            master_agent_id: project_leader_id,
            master_session_id: project_leader_session_id,
            messages: Vec::new(),
            updated_at: now_millis(),
        };
        self.space_groups
            .write()
            .expect("groups poisoned")
            .push(group.clone());
        self.emit_space_updated().await;
        Ok(group)
    }

    /// 更新 Agent 群组成员列表：保持已有群负责人有效；若负责人被移出则自动顺延为新首位成员。
    pub async fn update_team_members(
        &self,
        group_id: &str,
        member_agent_ids: Vec<String>,
    ) -> Result<SpaceGroup, String> {
        let valid_pool: Vec<String> = self
            .space_agents
            .read()
            .expect("agents poisoned")
            .iter()
            .map(|a| a.id.clone())
            .collect();

        let updated = {
            let mut groups = self.space_groups.write().expect("groups poisoned");
            let g = groups
                .iter_mut()
                .find(|g| g.id == group_id)
                .ok_or_else(|| "Agent 群组不存在".to_string())?;
            let mut next = Vec::new();
            for id in member_agent_ids {
                if valid_pool.contains(&id) && !next.contains(&id) {
                    next.push(id);
                }
            }
            if next.is_empty()
                && let Some(ref mid) = g.master_agent_id
                && valid_pool.contains(mid)
            {
                next.push(mid.clone());
            }
            if !g
                .owner_agent_id
                .as_ref()
                .is_some_and(|oid| next.contains(oid))
            {
                g.owner_agent_id = next.first().cloned();
            }
            g.member_agent_ids = next;
            g.updated_at = now_millis();
            g.clone()
        };
        self.emit_space_updated().await;
        Ok(updated)
    }

    /// 切换 Agent 群组的默认负责人（在群组发消息未 @ 任何人时默认发给该负责人）。
    pub async fn update_team_owner(
        &self,
        group_id: &str,
        owner_agent_id: &str,
    ) -> Result<SpaceGroup, String> {
        let exists = self
            .space_agents
            .read()
            .expect("agents poisoned")
            .iter()
            .any(|a| a.id == owner_agent_id);
        if !exists {
            return Err("指定的负责人 Agent 不存在".into());
        }
        let updated = {
            let mut groups = self.space_groups.write().expect("groups poisoned");
            let g = groups
                .iter_mut()
                .find(|g| g.id == group_id)
                .ok_or_else(|| "Agent 群组不存在".to_string())?;
            if !g.member_agent_ids.iter().any(|id| id == owner_agent_id) {
                g.member_agent_ids.push(owner_agent_id.to_string());
            }
            g.owner_agent_id = Some(owner_agent_id.to_string());
            g.updated_at = now_millis();
            g.clone()
        };
        self.emit_space_updated().await;
        Ok(updated)
    }

    pub async fn delete_space_group(&self, group_id: &str) -> Result<(), String> {
        let removed = {
            let mut groups = self.space_groups.write().expect("groups poisoned");
            let pos = groups.iter().position(|g| g.id == group_id);
            pos.map(|idx| groups.remove(idx))
        };
        if let Some(team) = removed {
            let mut cascade_session_ids = Vec::new();
            {
                let mut agents = self.space_agents.write().expect("agents poisoned");
                for a in agents.iter() {
                    // 仅清理历史上专属于该群的旧版团队 Master（绝不删除项目共用的唯一 Leader Agent）
                    let is_legacy_team_leader =
                        a.is_master && a.team_id.as_deref() == Some(team.id.as_str());
                    if is_legacy_team_leader
                        && let Some(ref sid) = a.session_id
                        && !cascade_session_ids.contains(sid)
                    {
                        cascade_session_ids.push(sid.clone());
                    }
                }
                agents.retain(|a| !(a.is_master && a.team_id.as_deref() == Some(team.id.as_str())));
            }
            for sid in cascade_session_ids {
                let _ = self.delete_session(&sid).await;
            }
        }
        self.emit_space_updated().await;
        Ok(())
    }

    /// 套用团队协作预设，自动生成角色 Agent 与多 Agent 协作群组。
    pub async fn apply_space_preset(
        &self,
        project_id: &str,
        preset_id: &str,
    ) -> Result<SpaceGroup, String> {
        let specs = match preset_id {
            "fullstack-squad" => vec![
                (
                    "架构师",
                    "负责技术方案拆解、接口设计与风险评估",
                    "#2563eb",
                    "hex",
                ),
                (
                    "全栈开发",
                    "负责前后端功能编码与测试验证",
                    "#059669",
                    "circle",
                ),
                (
                    "代码审查",
                    "负责代码质量审查、安全检查与性能建议",
                    "#d97706",
                    "diamond",
                ),
            ],
            _ => vec![
                ("研发助手", "代码分析、实现与问题排查", "#2563eb", "circle"),
                ("测试验证", "编写并执行自动化回归测试", "#7c3aed", "square"),
            ],
        };

        let mut member_ids = Vec::new();
        for (name, role, color, shape) in specs {
            let agent = self
                .save_space_agent(SaveSpaceAgentRequest {
                    id: None,
                    project_id: project_id.to_string(),
                    name: name.to_string(),
                    role: role.to_string(),
                    avatar_color: Some(color.to_string()),
                    avatar_shape: Some(shape.to_string()),
                    profile_id: None,
                    model: None,
                    system_prompt: Some(format!("你是团队中的【{name}】，专注于：{role}。")),
                    join_team_id: None,
                })
                .await?;
            member_ids.push(agent.id);
        }

        let owner_first = member_ids.first().cloned();
        self.create_space_group(
            project_id,
            if preset_id == "fullstack-squad" {
                "全栈协同研发群"
            } else {
                "研发测试协同群"
            },
            member_ids,
            owner_first,
            None,
            None,
        )
        .await
    }

    /// 向 Agent Team 发送消息：识别 `@名称` 调度指定成员；未显式点名时默认由 Master 指挥官统筹调度。
    pub async fn send_group_message(
        self: &Arc<Self>,
        group_id: &str,
        content: &str,
    ) -> Result<GroupMessage, String> {
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err("团队协作消息不能为空".into());
        }

        let group = self
            .space_groups
            .read()
            .expect("groups poisoned")
            .iter()
            .find(|g| g.id == group_id)
            .cloned()
            .ok_or_else(|| "Agent Team 不存在".to_string())?;

        let user_msg = GroupMessage {
            id: uuid::Uuid::new_v4().to_string(),
            sender_kind: "user".into(),
            sender_id: "user".into(),
            sender_name: "你".into(),
            avatar_color: "#3564f5".into(),
            content: trimmed.to_string(),
            timestamp: now_millis(),
            session_id: None,
            turn_id: None,
        };

        self.append_group_msg(group_id, user_msg.clone()).await;

        let agents = self.space_agents.read().expect("agents poisoned").clone();
        let members: Vec<SpaceAgent> = agents
            .into_iter()
            .filter(|a| group.member_agent_ids.contains(&a.id))
            .collect();

        let roster_summary = members
            .iter()
            .filter(|m| !m.is_master)
            .map(|m| format!("@{}（{}）", m.name, m.role))
            .collect::<Vec<_>>()
            .join("、");

        // 根据 `@名称` 挑选目标 Agent；未显式提及则默认路由给该群指定的「负责人 (owner_agent_id)」
        let mut targets: Vec<SpaceAgent> = members
            .iter()
            .filter(|a| trimmed.contains(&format!("@{}", a.name)))
            .cloned()
            .collect();
        let routed_to_default_owner = targets.is_empty();
        if targets.is_empty() {
            if let Some(ref oid) = group.owner_agent_id
                && let Some(owner) = members.iter().find(|a| &a.id == oid)
            {
                targets.push(owner.clone());
            } else if let Some(first) = members.first() {
                targets.push(first.clone());
            } else if let Some(leader) = self
                .space_agents
                .read()
                .expect("agents poisoned")
                .iter()
                .find(|a| a.project_id == group.project_id && a.is_master && a.team_id.is_none())
                .cloned()
            {
                targets.push(leader);
            }
        }

        for agent in targets {
            let Some(sid) = agent.session_id.clone() else {
                continue;
            };
            let kernel = Arc::clone(self);
            let gid = group_id.to_string();
            let is_owner = group.owner_agent_id.as_deref() == Some(agent.id.as_str());
            let prompt = if is_owner || (routed_to_default_owner && agent.is_master) {
                let team_hint = if roster_summary.is_empty() {
                    "当前暂无其他专业成员".to_string()
                } else {
                    format!("当前群成员：{roster_summary}")
                };
                format!(
                    "[来自 Agent 群组「{}」的默认指派 · 你是本群负责人【{}（{}）】，{}。请统筹拆解任务并在需要时明确分工]\n{}",
                    group.name, agent.name, agent.role, team_hint, trimmed
                )
            } else {
                format!(
                    "[来自 Agent 群组「{}」的定向协作指令 · 请以【{}（{}）】的身份简洁专业地回应]\n{}",
                    group.name, agent.name, agent.role, trimmed
                )
            };
            tokio::spawn(async move {
                let mut rx = kernel.subscribe();
                if let Ok(turn) = kernel.send_message(&sid, &prompt, Vec::new()).await {
                    while let Ok(evt) = rx.recv().await {
                        if let DaemonEventKind::TurnCompleted {
                            ref session_id,
                            ref turn_id,
                            ref assistant_message,
                            ref error,
                            ..
                        } = evt.payload
                            && session_id == &sid
                            && turn_id == &turn.id
                        {
                            let reply_text = assistant_message
                                .clone()
                                .or_else(|| error.clone())
                                .unwrap_or_else(|| "（本轮未生成文本回复）".into());
                            let reply = GroupMessage {
                                id: uuid::Uuid::new_v4().to_string(),
                                sender_kind: "agent".into(),
                                sender_id: agent.id.clone(),
                                sender_name: agent.name.clone(),
                                avatar_color: agent.avatar_color.clone(),
                                content: reply_text,
                                timestamp: now_millis(),
                                session_id: Some(sid.clone()),
                                turn_id: Some(turn.id.clone()),
                            };
                            kernel.append_group_msg(&gid, reply).await;
                            break;
                        }
                    }
                }
            });
        }

        Ok(user_msg)
    }

    async fn append_group_msg(&self, group_id: &str, msg: GroupMessage) {
        let mut updated = false;
        {
            let mut guard = self.space_groups.write().expect("groups poisoned");
            if let Some(g) = guard.iter_mut().find(|g| g.id == group_id) {
                g.messages.push(msg.clone());
                g.updated_at = msg.timestamp;
                updated = true;
            }
        }
        if updated {
            let groups = self.space_groups.read().expect("groups poisoned").clone();
            let _ = self.store.save_space_groups(&groups).await;
            self.emit_event(
                None,
                DaemonEventKind::GroupMessageAdded {
                    group_id: group_id.to_string(),
                    message: msg,
                },
            )
            .await;
        }
    }

    // ==================== Agent Profiles & 探测 ====================

    pub fn list_profiles(&self) -> Vec<AgentProfile> {
        let mut profiles = self.profiles.read().expect("profiles poisoned").clone();
        for profile in &mut profiles {
            enrich_profile_local_models(profile);
        }
        profiles
    }

    pub async fn save_profile(&self, mut profile: AgentProfile) -> Result<AgentProfile, String> {
        if profile.name.trim().is_empty() {
            return Err("配置档案名称不能为空".into());
        }
        if profile.id.trim().is_empty() {
            profile.id = uuid::Uuid::new_v4().to_string();
        }
        {
            let mut guard = self.profiles.write().expect("profiles poisoned");
            if let Some(pos) = guard.iter().position(|p| p.id == profile.id) {
                profile.is_builtin = guard[pos].is_builtin;
                guard[pos] = profile.clone();
            } else {
                profile.is_builtin = false;
                guard.push(profile.clone());
            }
        }
        let list = self.list_profiles();
        self.store
            .save_profiles(&list)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(None, DaemonEventKind::ProfilesUpdated { profiles: list })
            .await;
        Ok(profile)
    }

    pub async fn delete_profile(&self, id: &str) -> Result<(), String> {
        {
            let mut guard = self.profiles.write().expect("profiles poisoned");
            if let Some(p) = guard.iter().find(|p| p.id == id)
                && p.is_builtin
            {
                return Err("内置默认档案不可删除".into());
            }
            guard.retain(|p| p.id != id);
        }
        let list = self.list_profiles();
        self.store
            .save_profiles(&list)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(None, DaemonEventKind::ProfilesUpdated { profiles: list })
            .await;
        Ok(())
    }

    /// 实测模型端点连通性与模型列表，或探测 ACP 命令初始化能力。
    pub async fn probe_profile(self: &Arc<Self>, req: ProbeRequest) -> ProbeResult {
        let started = Instant::now();
        if req.loop_plugin == "builtin.loop.acp" {
            let dummy_ctx = Arc::new(PluginContext {
                session_id: "probe".into(),
                turn_id: "probe".into(),
                workspace_path: std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
                config: self.get_config(),
                profile: None,
                attachments: Vec::new(),
                history: Vec::new(),
                cancel: Arc::new(AtomicBool::new(false)),
                bridge: Arc::clone(self) as Arc<dyn PluginHostBridge>,
            });
            let synced_models = discover_local_acp_models(&req.acp_command).1;
            match self
                .registry
                .invoke_plugin(
                    "builtin.loop.acp",
                    "probe",
                    json!({ "command": req.acp_command, "args": req.acp_args }),
                    dummy_ctx,
                )
                .await
            {
                Ok(raw) => ProbeResult {
                    ok: true,
                    latency_ms: started.elapsed().as_millis() as u64,
                    summary: if synced_models.is_empty() {
                        "ACP v2 握手初始化成功".into()
                    } else {
                        format!(
                            "ACP v2 握手成功，已同步本机 {} 个真实模型",
                            synced_models.len()
                        )
                    },
                    models: synced_models,
                    raw: Some(raw),
                },
                Err(err) => ProbeResult {
                    ok: false,
                    latency_ms: started.elapsed().as_millis() as u64,
                    summary: err,
                    models: synced_models,
                    raw: None,
                },
            }
        } else {
            let base = req.base_url.trim().trim_end_matches('/');
            if req.api_key.trim().is_empty()
                && !base.contains("127.0.0.1")
                && !base.contains("localhost")
            {
                return ProbeResult {
                    ok: true,
                    latency_ms: 1,
                    summary: "未配置外部密钥，当前将使用内置本地工作区多步演示模式".into(),
                    models: vec!["offline-workspace-planner".into()],
                    raw: None,
                };
            }
            let url = format!("{base}/models");
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .unwrap_or_default();
            let mut http_req = client.get(&url);
            if !req.api_key.trim().is_empty() {
                http_req = http_req.bearer_auth(req.api_key.trim());
            }
            match http_req.send().await {
                Ok(resp) => {
                    let status = resp.status();
                    let body: Value = resp.json().await.unwrap_or(Value::Null);
                    let models: Vec<String> = body["data"]
                        .as_array()
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|m| m["id"].as_str().map(str::to_owned))
                                .take(50)
                                .collect()
                        })
                        .unwrap_or_default();
                    let ok = status.is_success();
                    ProbeResult {
                        ok,
                        latency_ms: started.elapsed().as_millis() as u64,
                        summary: if ok {
                            format!("连接成功，获取到 {} 个模型", models.len())
                        } else {
                            format!("服务端返回 HTTP {status}")
                        },
                        models,
                        raw: Some(body),
                    }
                }
                Err(err) => ProbeResult {
                    ok: false,
                    latency_ms: started.elapsed().as_millis() as u64,
                    summary: format!("网络请求失败: {err}"),
                    models: Vec::new(),
                    raw: None,
                },
            }
        }
    }

    // ==================== 会话全生命周期 ====================

    pub fn list_sessions(&self) -> Vec<SessionSummary> {
        let guard = self.sessions.read().expect("sessions poisoned");
        let mut list: Vec<SessionSummary> = guard.values().map(|s| s.summary()).collect();
        list.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });
        list
    }

    pub fn get_session(&self, session_id: &str) -> Option<SessionDetail> {
        self.sessions
            .read()
            .expect("sessions poisoned")
            .get(session_id)
            .cloned()
    }

    pub async fn create_session(&self, req: CreateSessionRequest) -> Result<SessionDetail, String> {
        let ws = self.add_workspace(&req.workspace_path).await?;
        let now = now_millis();
        let cfg = self.get_config();
        let profiles = self.list_profiles();

        let profile_id = req
            .profile_id
            .filter(|s| !s.trim().is_empty())
            .or_else(|| Some(cfg.default_profile_id.clone()));
        let resolved_profile = profile_id
            .as_deref()
            .and_then(|pid| profiles.iter().find(|p| p.id == pid));

        let active_loop = req
            .loop_plugin
            .filter(|s| !s.trim().is_empty())
            .or_else(|| resolved_profile.map(|p| p.loop_plugin.clone()))
            .unwrap_or(cfg.active_loop_plugin);

        let project_id = req.project_id.or_else(|| {
            self.projects
                .read()
                .expect("projects poisoned")
                .iter()
                .find(|p| p.paths.contains(&ws.path))
                .map(|p| p.id.clone())
        });

        let title = req
            .title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("{} · 新对话", ws.name));

        let resolved_model = req
            .model
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                resolved_profile
                    .map(|p| p.model_name.clone())
                    .filter(|m| !m.trim().is_empty())
            });

        let detail = SessionDetail {
            id: uuid::Uuid::new_v4().to_string(),
            title,
            workspace_path: ws.path,
            project_id,
            profile_id,
            model: resolved_model,
            loop_plugin: active_loop,
            status: SessionStatus::Idle,
            pinned: false,
            archived: false,
            avatar_color: req.avatar_color.unwrap_or_else(|| "#2563eb".into()),
            avatar_shape: req.avatar_shape.unwrap_or_else(|| "circle".into()),
            queued_messages: Vec::new(),
            queue_paused: false,
            artifacts: Vec::new(),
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

    pub async fn update_session_meta(
        &self,
        session_id: &str,
        patch: SessionMetaPatch,
    ) -> Result<SessionDetail, String> {
        let updated = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            if let Some(title) = patch.title {
                let trimmed = title.trim().to_string();
                if !trimmed.is_empty() {
                    session.title = trimmed;
                }
            }
            if let Some(pinned) = patch.pinned {
                session.pinned = pinned;
            }
            if let Some(archived) = patch.archived {
                session.archived = archived;
            }
            if let Some(profile_id) = patch.profile_id {
                if let Some(prof) = self.list_profiles().into_iter().find(|p| p.id == profile_id) {
                    session.loop_plugin = prof.loop_plugin;
                    if patch.model.is_none() {
                        let next_model = prof.model_name.trim().to_string();
                        session.model = if next_model.is_empty() {
                            None
                        } else {
                            Some(next_model)
                        };
                    }
                }
                session.profile_id = Some(profile_id);
            }
            if let Some(model) = patch.model {
                let trimmed = model.trim().to_string();
                session.model = if trimmed.is_empty() { None } else { Some(trimmed) };
            }
            if let Some(color) = patch.avatar_color {
                session.avatar_color = color;
            }
            if let Some(shape) = patch.avatar_shape {
                session.avatar_shape = shape;
            }
            session.updated_at = now_millis();
            session.clone()
        };
        self.store
            .save_session(&updated)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated {
                session: updated.clone(),
            },
        )
        .await;
        Ok(updated)
    }

    pub async fn resume_session(&self, session_id: &str) -> Result<SessionDetail, String> {
        let updated = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            if matches!(session.status, SessionStatus::Running | SessionStatus::WaitingApproval) {
                return Err("当前会话仍在运行，无需恢复".into());
            }
            session.status = SessionStatus::Idle;
            session.updated_at = now_millis();
            session.clone()
        };
        self.store
            .save_session(&updated)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated {
                session: updated.clone(),
            },
        )
        .await;
        Ok(updated)
    }

    pub async fn delete_session(&self, session_id: &str) -> Result<(), String> {
        // 保护活跃项目或 Agent Team 的默认 Master 指挥官会话不被误删
        {
            let agents = self.space_agents.read().expect("agents poisoned");
            let groups = self.space_groups.read().expect("groups poisoned");
            let projects = self.projects.read().expect("projects poisoned");
            let is_protected_master = agents.iter().any(|a| {
                a.is_master
                    && a.session_id.as_deref() == Some(session_id)
                    && match a.team_id.as_deref() {
                        Some(tid) => groups.iter().any(|g| g.id == tid),
                        None => projects.iter().any(|p| p.id == a.project_id),
                    }
            });
            if is_protected_master {
                return Err(
                    "Leader Agent 会话受系统保护不可删除（仅在删除所属 Agent Team 时自动移除）".into(),
                );
            }
        }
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

    /// 发送消息：若会话正在执行中，则自动推入待发送队列；若空闲，则立即启动执行轮次。
    pub async fn send_message(
        self: &Arc<Self>,
        session_id: &str,
        content: &str,
        attachments: Vec<AttachmentMeta>,
    ) -> Result<Turn, String> {
        let trimmed = content.trim().to_string();
        if trimmed.is_empty() && attachments.is_empty() {
            return Err("消息内容不能为空".into());
        }

        let maybe_queued = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            if matches!(
                session.status,
                SessionStatus::Running | SessionStatus::WaitingApproval
            ) {
                let qid = uuid::Uuid::new_v4().to_string();
                let now = now_millis();
                session.queued_messages.push(QueuedMessage {
                    id: qid.clone(),
                    content: trimmed.clone(),
                    attachments: attachments.clone(),
                    created_at: now,
                });
                session.updated_at = now;
                Some((qid, session.clone()))
            } else {
                None
            }
        };

        if let Some((qid, updated)) = maybe_queued {
            self.store
                .save_session(&updated)
                .await
                .map_err(|e| e.to_string())?;
            self.emit_event(
                Some(session_id),
                DaemonEventKind::SessionUpdated { session: updated },
            )
            .await;
            return Ok(Turn {
                id: qid,
                session_id: session_id.to_string(),
                user_message: trimmed,
                attachments,
                status: SessionStatus::Idle,
                started_at: now_millis(),
                ended_at: None,
                steps: Vec::new(),
                assistant_message: None,
                usage: None,
                error: None,
                changed_files: Vec::new(),
            });
        }

        self.start_turn_now(session_id, trimmed, attachments).await
    }

    fn start_turn_now<'a>(
        self: &'a Arc<Self>,
        session_id: &'a str,
        trimmed: String,
        attachments: Vec<AttachmentMeta>,
    ) -> BoxFuture<'a, Result<Turn, String>> {
        Box::pin(async move {
            let turn_id = uuid::Uuid::new_v4().to_string();
            let now = now_millis();
            let turn = Turn {
                id: turn_id.clone(),
                session_id: session_id.to_string(),
                user_message: trimmed.clone(),
                attachments: attachments.clone(),
                status: SessionStatus::Running,
                started_at: now,
                ended_at: None,
                steps: Vec::new(),
                assistant_message: None,
                usage: None,
                error: None,
                changed_files: Vec::new(),
            };

            let (workspace_path, loop_plugin, profile_id, session_model, history, updated_session) = {
                let mut guard = self.sessions.write().expect("sessions poisoned");
                let session = guard
                    .get_mut(session_id)
                    .ok_or_else(|| format!("会话不存在: {session_id}"))?;
                let history = session.turns.clone();
                if session.turns.is_empty() && session.title.ends_with("· 新对话") {
                    let short: String = trimmed.chars().take(28).collect();
                    session.title = if trimmed.chars().count() > 28 {
                        format!("{short}…")
                    } else if !short.is_empty() {
                        short
                    } else {
                        "附件分析对话".into()
                    };
                }
                session.status = SessionStatus::Running;
                session.updated_at = now;
                session.turns.push(turn.clone());
                (
                    PathBuf::from(&session.workspace_path),
                    session.loop_plugin.clone(),
                    session.profile_id.clone(),
                    session.model.clone(),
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

            let mut config = self.get_config();
            let mut profile = profile_id
                .as_deref()
                .and_then(|pid| self.list_profiles().into_iter().find(|p| p.id == pid));
            // 若该会话在创建或设置时指定了默认模型，执行时覆盖配置与 Profile 的模型名
            if let Some(ref model_override) = session_model
                && !model_override.trim().is_empty()
            {
                config.model_name = model_override.clone();
                if let Some(ref mut prof) = profile {
                    prof.model_name = model_override.clone();
                }
            }
            let bridge: Arc<dyn PluginHostBridge> = Arc::clone(self) as Arc<dyn PluginHostBridge>;
            let ctx = Arc::new(PluginContext {
                session_id: session_id.to_string(),
                turn_id: turn_id.clone(),
                workspace_path: workspace_path.clone(),
                config,
                profile,
                attachments,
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

                // 采集本轮完成后的工作区变更快照
                let git_snapshot = inspect_git_summary(&workspace_path).await;
                let ended_at = now_millis();
                let (final_status, assistant_message, usage, error, saved_detail, next_queued) = {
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
                            t.changed_files = git_snapshot.changes;
                        }
                        let next_q = if st == SessionStatus::Idle
                            && !session.queue_paused
                            && !session.queued_messages.is_empty()
                        {
                            Some(session.queued_messages.remove(0))
                        } else {
                            None
                        };
                        (st, msg, usg, err, Some(session.clone()), next_q)
                    } else {
                        (
                            SessionStatus::Cancelled,
                            None,
                            None,
                            Some("会话已删除".into()),
                            None,
                            None,
                        )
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

                if let Some(next_item) = next_queued {
                    let _ = kernel
                        .start_turn_now(&sid, next_item.content, next_item.attachments)
                        .await;
                }
            });

            Ok(turn)
        })
    }

    pub async fn manage_queue(
        self: &Arc<Self>,
        session_id: &str,
        action: &str,
        message_id: Option<&str>,
    ) -> Result<SessionDetail, String> {
        let (updated, pop_next) = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            let mut pop_next = None;
            match action {
                "pause" => session.queue_paused = true,
                "resume" => {
                    session.queue_paused = false;
                    if session.status == SessionStatus::Idle && !session.queued_messages.is_empty()
                    {
                        pop_next = Some(session.queued_messages.remove(0));
                    }
                }
                "remove" => {
                    if let Some(mid) = message_id {
                        session.queued_messages.retain(|m| m.id != mid);
                    }
                }
                "clear" => session.queued_messages.clear(),
                other => return Err(format!("未知队列指令: {other}")),
            }
            session.updated_at = now_millis();
            (session.clone(), pop_next)
        };
        self.store
            .save_session(&updated)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated {
                session: updated.clone(),
            },
        )
        .await;
        if let Some(next_item) = pop_next {
            let _ = self
                .start_turn_now(session_id, next_item.content, next_item.attachments)
                .await;
        }
        Ok(updated)
    }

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

    pub async fn resolve_input(
        &self,
        session_id: &str,
        input_id: &str,
        cancelled: bool,
        values: Option<Value>,
    ) -> Result<(), String> {
        let pending = {
            let mut guard = self.pending_inputs.lock().expect("inputs poisoned");
            guard
                .remove(input_id)
                .ok_or_else(|| format!("补充输入请求不存在或已处理: {input_id}"))?
        };
        if pending.session_id != session_id {
            return Err("输入请求不属于目标会话".into());
        }

        let mut updated_step = None;
        let updated_session = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            if let Some(session) = guard.get_mut(session_id) {
                session.status = SessionStatus::Running;
                session.updated_at = now_millis();
                if let Some(turn) = session.turns.iter_mut().find(|t| t.id == pending.turn_id) {
                    turn.status = SessionStatus::Running;
                    for step in &mut turn.steps {
                        if let TrajectoryStep::InputRequest {
                            id,
                            status,
                            values: val_slot,
                            ..
                        } = step
                            && id == input_id
                        {
                            *status = if cancelled {
                                "cancelled".into()
                            } else {
                                "submitted".into()
                            };
                            *val_slot = if cancelled { None } else { values.clone() };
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
            DaemonEventKind::InputResolved {
                session_id: session_id.to_string(),
                turn_id: pending.turn_id,
                input_id: input_id.to_string(),
                cancelled,
            },
        )
        .await;

        let _ = pending.tx.send(if cancelled { None } else { values });
        Ok(())
    }

    pub async fn cancel_turn(&self, session_id: &str) -> Result<(), String> {
        if let Some(flag) = self
            .active_cancels
            .lock()
            .expect("cancels poisoned")
            .get(session_id)
        {
            flag.store(true, Ordering::SeqCst);
        }

        let pending_approval_ids: Vec<String> = self
            .pending_approvals
            .lock()
            .expect("approvals poisoned")
            .iter()
            .filter(|(_, p)| p.session_id == session_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in pending_approval_ids {
            let _ = self
                .resolve_approval(session_id, &id, ApprovalDecision::Deny)
                .await;
        }

        let pending_input_ids: Vec<String> = self
            .pending_inputs
            .lock()
            .expect("inputs poisoned")
            .iter()
            .filter(|(_, p)| p.session_id == session_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in pending_input_ids {
            let _ = self.resolve_input(session_id, &id, true, None).await;
        }
        Ok(())
    }

    // ==================== 产物与附件 ====================

    pub async fn save_artifact(
        &self,
        session_id: &str,
        req: CreateArtifactRequest,
    ) -> Result<ArtifactRecord, String> {
        let record = ArtifactRecord {
            id: uuid::Uuid::new_v4().to_string(),
            session_id: session_id.to_string(),
            turn_id: req.turn_id,
            title: req.title,
            path: req.path,
            language: req.language.unwrap_or_else(|| "text".into()),
            content: req.content,
            created_at: now_millis(),
        };
        let updated = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            session.artifacts.insert(0, record.clone());
            session.updated_at = now_millis();
            session.clone()
        };
        self.store
            .save_session(&updated)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated { session: updated },
        )
        .await;
        Ok(record)
    }

    pub async fn delete_artifact(
        &self,
        session_id: &str,
        artifact_id: &str,
    ) -> Result<(), String> {
        let updated = {
            let mut guard = self.sessions.write().expect("sessions poisoned");
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| format!("会话不存在: {session_id}"))?;
            session.artifacts.retain(|a| a.id != artifact_id);
            session.updated_at = now_millis();
            session.clone()
        };
        self.store
            .save_session(&updated)
            .await
            .map_err(|e| e.to_string())?;
        self.emit_event(
            Some(session_id),
            DaemonEventKind::SessionUpdated { session: updated },
        )
        .await;
        Ok(())
    }

    pub async fn upload_attachment(
        &self,
        session_id: &str,
        req: UploadAttachmentRequest,
    ) -> Result<AttachmentMeta, String> {
        let bytes = BASE64
            .decode(req.data_base64.trim())
            .map_err(|e| format!("附件 Base64 解码失败: {e}"))?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("单个附件不能超过 4 MiB".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let dir = self.data_dir.join("attachments").join(session_id);
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建附件目录失败: {e}"))?;
        std::fs::write(dir.join(&id), &bytes).map_err(|e| format!("保存附件失败: {e}"))?;

        let preview_text = req.preview_text.or_else(|| {
            if req.kind == "text" {
                Some(
                    String::from_utf8_lossy(&bytes)
                        .chars()
                        .take(4000)
                        .collect(),
                )
            } else {
                None
            }
        });
        Ok(AttachmentMeta {
            id,
            name: req.name,
            mime_type: req.mime_type,
            size: bytes.len() as u64,
            kind: req.kind,
            preview_text,
        })
    }

    pub fn read_attachment(&self, session_id: &str, attachment_id: &str) -> Result<Vec<u8>, String> {
        let root = self
            .data_dir
            .join("attachments")
            .join(session_id)
            .canonicalize()
            .map_err(|_| "附件目录不存在".to_string())?;
        let target = root
            .join(attachment_id)
            .canonicalize()
            .map_err(|_| "附件不存在".to_string())?;
        if !target.starts_with(&root) {
            return Err("附件路径非法".into());
        }
        std::fs::read(&target).map_err(|e| format!("读取附件失败: {e}"))
    }

    // ==================== 插件系统 ====================

    pub fn list_plugins(&self) -> Vec<PluginInfo> {
        self.registry.list_plugins()
    }

    pub fn inspect_plugin_dir(&self, path: &str) -> Result<PluginInspectResult, String> {
        self.registry.inspect_dir(Path::new(path.trim()))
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

    pub async fn update_plugin_config(&self, id: &str, values: Value) -> Result<PluginInfo, String> {
        let info = self.registry.set_config_values(id, values)?;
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

    pub async fn install_git_plugin(&self, repo_url: &str) -> Result<PluginInfo, String> {
        let trimmed = repo_url.trim();
        if trimmed.is_empty() {
            return Err("Git 仓库地址不能为空".into());
        }
        // 支持 `https://github.com/org/repo#subdir` 语法直接安装单仓子目录插件
        let (clean_url, subdir) = match trimmed.split_once('#') {
            Some((u, sub)) if !sub.trim().is_empty() => (u.trim(), Some(sub.trim().trim_matches('/'))),
            _ => (trimmed, None),
        };
        let repo_name = clean_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("plugin")
            .trim_end_matches(".git")
            .to_string();
        let plugins_dir = self.data_dir.join("plugins");
        let target = if subdir.is_some() {
            let repos_dir = plugins_dir.join(".repos");
            std::fs::create_dir_all(&repos_dir).map_err(|e| e.to_string())?;
            repos_dir.join(&repo_name)
        } else {
            std::fs::create_dir_all(&plugins_dir).map_err(|e| e.to_string())?;
            plugins_dir.join(&repo_name)
        };

        let out = if target.join(".git").is_dir() {
            Command::new("git")
                .args(["pull", "--ff-only"])
                .current_dir(&target)
                .output()
                .await
                .map_err(|e| format!("执行 git pull 失败: {e}"))?
        } else {
            Command::new("git")
                .args(["clone", "--depth", "1", clean_url])
                .arg(&target)
                .output()
                .await
                .map_err(|e| format!("执行 git clone 失败: {e}"))?
        };
        if !out.status.success() {
            return Err(format!(
                "拉取插件失败: {}",
                String::from_utf8_lossy(&out.stderr)
            ));
        }
        let install_dir = match subdir {
            Some(sub) => target.join(sub),
            None => target,
        };
        self.install_local_plugin(&install_dir.to_string_lossy()).await
    }

    /// 扫描所有已启用 Agent 检测适配器插件，实时探测本机已安装的 CLI Agent。
    pub async fn detect_local_agents(&self) -> Vec<vibeone_protocol::DetectedAgentInfo> {
        crate::onboarding::detect_local_agents(&self.registry).await
    }

    /// 获取官方 `VibeOnePlugin` 仓库维护的 Agent 检测适配器目录。
    pub fn official_agent_adapter_catalog(&self) -> Vec<vibeone_protocol::AgentAdapterCatalogItem> {
        crate::onboarding::official_adapter_catalog(&self.registry)
    }

    /// 安装一个 Agent 检测适配器插件（支持官方目录 ID、Git URL `#subdir` 或本地目录）。
    pub async fn install_agent_adapter(
        &self,
        plugin_id: Option<&str>,
        repo_url: Option<&str>,
        local_path: Option<&str>,
    ) -> Result<PluginInfo, String> {
        let info = if let Some(pid) = plugin_id.filter(|s| !s.trim().is_empty()) {
            let installed = crate::onboarding::install_catalog_adapter(
                &self.data_dir,
                &self.registry,
                pid.trim(),
            )
            .await?;
            self.store
                .save_plugin_state(&self.registry.persist_snapshot())
                .await
                .map_err(|e| e.to_string())?;
            self.emit_event(
                None,
                DaemonEventKind::PluginChanged {
                    plugin: installed.clone(),
                },
            )
            .await;
            installed
        } else if let Some(url) = repo_url.filter(|s| !s.trim().is_empty()) {
            self.install_git_plugin(url).await?
        } else if let Some(path) = local_path.filter(|s| !s.trim().is_empty()) {
            self.install_local_plugin(path).await?
        } else {
            return Err("请提供 pluginId、repoUrl 或 localPath 之一".into());
        };
        Ok(info)
    }

    pub fn read_plugin_app_bundle(&self, id: &str) -> Result<String, String> {
        self.registry.read_app_bundle(id)
    }

    // ==================== 配置、远程状态、工作区辅助与诊断 ====================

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
            if let Some(v) = patch.approval_policy {
                let normalized = match v.as_str() {
                    "request_approval" | "auto_approve" | "full_access" => v,
                    _ => "auto_approve".to_string(),
                };
                guard.auto_approve_read = normalized != "request_approval";
                guard.approval_policy = normalized;
            } else if let Some(v) = patch.auto_approve_read {
                guard.auto_approve_read = v;
                guard.approval_policy = if v {
                    "auto_approve".to_string()
                } else {
                    "request_approval".to_string()
                };
            }
            if let Some(v) = patch.theme {
                guard.theme = v;
            }
            if let Some(v) = patch.accent_color {
                guard.accent_color = v;
            }
            if let Some(v) = patch.notifications_enabled {
                guard.notifications_enabled = v;
            }
            if let Some(v) = patch.default_profile_id {
                guard.default_profile_id = v;
            }
            if let Some(v) = patch.onboarding_completed {
                guard.onboarding_completed = v;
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

    pub fn get_remote_config(&self) -> RemoteConfig {
        self.remote_config.read().expect("remote cfg poisoned").clone()
    }

    pub fn get_remote_status(&self) -> RemoteStatus {
        let mut status = self.remote_status.read().expect("remote poisoned").clone();
        status.config = self.get_remote_config();
        status.devices = self.paired_devices.read().expect("devices poisoned").clone();
        status
    }

    pub async fn set_remote_runtime_state(&self, config: Option<RemoteConfig>, status: RemoteStatus) {
        if let Some(cfg) = config {
            *self.remote_config.write().expect("remote cfg poisoned") = cfg.clone();
            let _ = self.store.save_remote_config(&cfg).await;
        }
        *self.remote_status.write().expect("remote poisoned") = status;
        let full = self.get_remote_status();
        self.emit_event(None, DaemonEventKind::RemoteChanged { remote: full })
            .await;
    }

    pub fn list_devices(&self) -> Vec<PairedDevice> {
        self.paired_devices.read().expect("devices poisoned").clone()
    }

    pub async fn upsert_device(&self, dev: PairedDevice) {
        {
            let mut guard = self.paired_devices.write().expect("devices poisoned");
            if let Some(pos) = guard.iter().position(|d| d.id == dev.id) {
                guard[pos] = dev;
            } else {
                guard.push(dev);
            }
        }
        let list = self.list_devices();
        let _ = self.store.save_paired_devices(&list).await;
        let full = self.get_remote_status();
        self.emit_event(None, DaemonEventKind::RemoteChanged { remote: full })
            .await;
    }

    pub async fn update_device_status(&self, device_id: &str, status: &str, role: Option<&str>) -> Result<(), String> {
        {
            let mut guard = self.paired_devices.write().expect("devices poisoned");
            let dev = guard
                .iter_mut()
                .find(|d| d.id == device_id)
                .ok_or_else(|| "设备不存在".to_string())?;
            dev.status = status.to_string();
            if let Some(r) = role {
                dev.role = r.to_string();
            }
            dev.last_seen_at = now_millis();
        }
        let list = self.list_devices();
        self.store
            .save_paired_devices(&list)
            .await
            .map_err(|e| e.to_string())?;
        let full = self.get_remote_status();
        self.emit_event(None, DaemonEventKind::RemoteChanged { remote: full })
            .await;
        Ok(())
    }

    pub fn workspace_files(&self, path: &str) -> Result<Vec<WorkspaceTreeEntry>, String> {
        scan_tree(Path::new(path), ".", 150)
    }

    pub fn workspace_references(
        &self,
        path: &str,
        query: &str,
    ) -> Result<Vec<WorkspaceTreeEntry>, String> {
        fuzzy_search_files(Path::new(path), query, 30)
    }

    pub fn workspace_skills(&self, path: &str) -> Vec<SkillInfo> {
        discover_skills(Path::new(path))
    }

    pub fn workspace_capabilities(&self, path: &str) -> WorkspaceCapabilities {
        discover_workspace_capabilities(Path::new(path))
    }

    pub async fn workspace_git(&self, path: &str) -> WorkspaceGitSummary {
        inspect_git_summary(Path::new(path)).await
    }

    pub async fn diagnostics(&self) -> DiagnosticsReport {
        let workspace_count = self.workspaces.read().expect("ws poisoned").len();
        let project_count = self.projects.read().expect("projects poisoned").len();
        let session_count = self.sessions.read().expect("sessions poisoned").len();
        let plugin_count = self.registry.list_plugins().len();
        let db_size_bytes = self.store.db_size_bytes();
        let recent_events = self.store.recent_events(50).await.unwrap_or_default();
        DiagnosticsReport {
            version: env!("CARGO_PKG_VERSION").into(),
            pid: std::process::id(),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            db_size_bytes,
            workspace_count,
            project_count,
            session_count,
            plugin_count,
            recent_events,
        }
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
            let (policy, auto_read) = {
                let cfg = self.config.read().expect("config poisoned");
                (cfg.approval_policy.clone(), cfg.auto_approve_read)
            };
            let already_always = self
                .always_approved
                .lock()
                .expect("always poisoned")
                .contains(&(session_id.to_string(), command_or_target.to_string()));
            let allow_by_policy = match policy.as_str() {
                "full_access" => true,
                "request_approval" => false,
                "auto_approve" => risk_level == RiskLevel::Low,
                _ => auto_read && risk_level == RiskLevel::Low,
            };
            if already_always || allow_by_policy {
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

    fn request_input<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        title: &'a str,
        description: &'a str,
        fields: Vec<InputFieldSpec>,
    ) -> BoxFuture<'a, Result<Option<Value>, String>> {
        Box::pin(async move {
            let input_id = uuid::Uuid::new_v4().to_string();
            let step = TrajectoryStep::InputRequest {
                id: input_id.clone(),
                title: title.to_string(),
                description: description.to_string(),
                fields,
                status: "pending".into(),
                values: None,
            };

            let (tx, rx) = oneshot::channel();
            self.pending_inputs
                .lock()
                .expect("inputs poisoned")
                .insert(
                    input_id.clone(),
                    PendingInput {
                        session_id: session_id.to_string(),
                        turn_id: turn_id.to_string(),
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
                DaemonEventKind::InputRequested {
                    session_id: session_id.to_string(),
                    turn_id: turn_id.to_string(),
                    input: step,
                },
            )
            .await;

            match rx.await {
                Ok(v) => Ok(v),
                Err(_) => Ok(None),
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
                        if let Some(existing) = turn.steps.iter_mut().find(|s| s.id() == step.id())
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
            self.emit_event(
                Some(session_id),
                DaemonEventKind::StepUpserted {
                    session_id: session_id.to_string(),
                    turn_id: turn_id.to_string(),
                    step: step.clone(),
                },
            )
            .await;
            // 流式思考或流式正文增量跳过每次 chunk 写盘，在节点完成或本轮结束时统一落盘
            let is_streaming_step = matches!(
                step,
                TrajectoryStep::Reasoning { finished: false, .. }
                    | TrajectoryStep::AssistantMessage { finished: false, .. }
            );
            if !is_streaming_step
                && let Some(detail) = saved
            {
                let _ = self.store.save_session(&detail).await;
            }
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
                if let Some(session) = guard.get_mut(session_id)
                    && let Some(turn) = session.turns.iter_mut().find(|t| t.id == turn_id)
                {
                    let buf = turn.assistant_message.get_or_insert_with(String::new);
                    buf.push_str(&delta);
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

/// 从用户本机 Codex / Claude Code 真实配置文件同步当前默认模型与可用模型列表。
fn discover_local_acp_models(hint: &str) -> (Option<String>, Vec<String>) {
    let lower = hint.to_lowercase();
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return (None, Vec::new());
    };
    if lower.contains("codex") {
        discover_codex_models_from(&home.join(".codex"))
    } else if lower.contains("claude") {
        discover_claude_models_from(&home.join(".claude"))
    } else {
        (None, Vec::new())
    }
}

fn discover_codex_models_from(codex_dir: &Path) -> (Option<String>, Vec<String>) {
    let mut default_model: Option<String> = None;
    let mut models: Vec<String> = Vec::new();
    let push_unique = |list: &mut Vec<String>, m: &str| {
        let trimmed = m.trim();
        if !trimmed.is_empty() && !list.iter().any(|x| x == trimmed) {
            list.push(trimmed.to_string());
        }
    };

    // 1. 读取 ~/.codex/config.toml 顶层 model = "..."
    if let Ok(raw) = std::fs::read_to_string(codex_dir.join("config.toml")) {
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with('[') {
                // 仅读取顶层默认配置，进入子节后停止
                break;
            }
            if let Some(rest) = trimmed.strip_prefix("model") {
                let rest = rest.trim_start();
                if let Some(val) = rest.strip_prefix('=') {
                    let val = val
                        .split('#')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .trim_matches('"')
                        .trim_matches('\'')
                        .trim();
                    if !val.is_empty() {
                        default_model = Some(val.to_string());
                        push_unique(&mut models, val);
                        break;
                    }
                }
            }
        }
    }

    // 2. 读取 ~/.codex/models_cache.json 中的真实可见模型列表
    if let Ok(raw) = std::fs::read_to_string(codex_dir.join("models_cache.json"))
        && let Ok(parsed) = serde_json::from_str::<Value>(&raw)
        && let Some(arr) = parsed["models"].as_array()
    {
        for item in arr {
            let visibility = item["visibility"].as_str().unwrap_or("list");
            let supported = item["supported_in_api"].as_bool().unwrap_or(true);
            if visibility == "hide" || !supported {
                continue;
            }
            if let Some(slug) = item["slug"].as_str() {
                push_unique(&mut models, slug);
            }
        }
    }

    if default_model.is_none() {
        default_model = models.first().cloned();
    }
    (default_model, models)
}

fn discover_claude_models_from(claude_dir: &Path) -> (Option<String>, Vec<String>) {
    let mut default_model: Option<String> = None;
    let mut models: Vec<String> = Vec::new();
    let push_unique = |list: &mut Vec<String>, m: &str| {
        let trimmed = m.trim();
        if !trimmed.is_empty() && !list.iter().any(|x| x == trimmed) {
            list.push(trimmed.to_string());
        }
    };

    if let Ok(raw) = std::fs::read_to_string(claude_dir.join("settings.json"))
        && let Ok(parsed) = serde_json::from_str::<Value>(&raw)
    {
        let env = &parsed["env"];
        let selected_alias = parsed["model"].as_str().unwrap_or("").trim().to_lowercase();
        let resolved_alias = match selected_alias.as_str() {
            "haiku" => env["ANTHROPIC_DEFAULT_HAIKU_MODEL"].as_str(),
            "sonnet" => env["ANTHROPIC_DEFAULT_SONNET_MODEL"].as_str(),
            "opus" => env["ANTHROPIC_DEFAULT_OPUS_MODEL"].as_str(),
            other if !other.is_empty() => Some(other),
            _ => None,
        };
        if let Some(m) = resolved_alias.or_else(|| env["ANTHROPIC_MODEL"].as_str()) {
            default_model = Some(m.trim().to_string());
            push_unique(&mut models, m);
        }
        for key in [
            "ANTHROPIC_MODEL",
            "ANTHROPIC_DEFAULT_SONNET_MODEL",
            "ANTHROPIC_DEFAULT_OPUS_MODEL",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL",
        ] {
            if let Some(m) = env[key].as_str() {
                push_unique(&mut models, m);
            }
        }
        if let Some(m) = parsed["model"].as_str()
            && !matches!(m.trim().to_lowercase().as_str(), "haiku" | "sonnet" | "opus")
        {
            push_unique(&mut models, m);
        }
    }

    if default_model.is_none() {
        default_model = models.first().cloned();
    }
    (default_model, models)
}

/// 为 ACP 配置档案实时注入本机真实同步的默认模型与可用模型列表。
fn enrich_profile_local_models(profile: &mut AgentProfile) {
    if profile.loop_plugin != "builtin.loop.acp" {
        return;
    }
    let hint = format!("{} {} {}", profile.id, profile.name, profile.acp_command);
    let (detected_default, detected_models) = discover_local_acp_models(&hint);
    if !detected_models.is_empty() {
        let mut merged = Vec::new();
        if !profile.model_name.trim().is_empty() {
            merged.push(profile.model_name.trim().to_string());
        }
        for m in detected_models {
            if !merged.iter().any(|x| x == &m) {
                merged.push(m);
            }
        }
        profile.available_models = merged;
    }
    if profile.model_name.trim().is_empty()
        && let Some(def) = detected_default
    {
        profile.model_name = def;
    }
}

#[cfg(test)]
mod local_model_sync_tests {
    use super::*;

    #[test]
    fn codex_models_sync_reads_config_and_visible_cache() {
        let dir = std::env::temp_dir().join(format!("vibeone-codex-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("config.toml"),
            "model = \"gpt-6.2-sol\"\n[other]\nmodel = \"should-ignore\"\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("models_cache.json"),
            r#"{"models":[
              {"slug":"gpt-6.2-astra","visibility":"list","supported_in_api":true},
              {"slug":"gpt-hidden","visibility":"hide","supported_in_api":true},
              {"slug":"gpt-6.2-sol","visibility":"list","supported_in_api":true}
            ]}"#,
        )
        .unwrap();

        let (def, list) = discover_codex_models_from(&dir);
        assert_eq!(def.as_deref(), Some("gpt-6.2-sol"));
        assert_eq!(list, vec!["gpt-6.2-sol", "gpt-6.2-astra"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn claude_models_sync_resolves_settings_alias() {
        let dir = std::env::temp_dir().join(format!("vibeone-claude-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("settings.json"),
            r#"{"model":"haiku","env":{"ANTHROPIC_DEFAULT_HAIKU_MODEL":"deepseek-v4-flash","ANTHROPIC_MODEL":"deepseek-v4-pro[1m]"}}"#,
        )
        .unwrap();

        let (def, list) = discover_claude_models_from(&dir);
        assert_eq!(def.as_deref(), Some("deepseek-v4-flash"));
        assert_eq!(list, vec!["deepseek-v4-flash", "deepseek-v4-pro[1m]"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
