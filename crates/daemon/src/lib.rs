//! VibeOne v2 共享本地 Daemon (`vibeone-daemon`)。
//! 提供统一的本地 HTTP + WebSocket 控制面及局域网远程访问服务。

pub mod remote;
pub mod terminal_ws;

use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, Path as AxumPath, Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
};
use futures_util::{SinkExt, StreamExt};
use remote::RemoteManager;
use serde::Deserialize;
use serde_json::json;
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::{net::TcpListener, sync::oneshot};
use tower_http::cors::CorsLayer;
use vibeone_core::VibeOneKernel;
use vibeone_plugins_builtin::tools_workspace::{
    open_workspace_external, read_workspace_file, read_workspace_preview,
    revert_workspace_git_files, write_workspace_file,
};
use vibeone_protocol::{
    AgentProfile, ApplyPresetRequest, ClaimPairingRequest, CreateArtifactRequest,
    CreateSessionRequest, CreateSpaceGroupRequest, CreateWorkspaceRequest, DaemonConnection,
    DaemonEventKind, InstallGitPluginRequest, InstallPluginRequest, ProbeRequest,
    PromoteSessionToAgentRequest, QueueActionRequest, RemoteConfig, ResolveApprovalRequest,
    ResolveInputRequest, RuntimeConfigPatch, SaveProjectRequest, SaveSpaceAgentRequest,
    SendGroupMessageRequest, SendMessageRequest, SessionMetaPatch, TogglePluginRequest,
    UpdatePluginConfigRequest, UpdateTeamMembersRequest, UpdateTeamOwnerRequest,
    UploadAttachmentRequest,
};

#[derive(Clone)]
pub struct DaemonOptions {
    pub data_dir: PathBuf,
    pub initial_workspace: Option<PathBuf>,
    pub port: u16,
    pub write_discovery: bool,
}

impl Default for DaemonOptions {
    fn default() -> Self {
        Self {
            data_dir: default_data_dir(),
            initial_workspace: None,
            port: 0,
            write_discovery: true,
        }
    }
}

pub fn default_data_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("VIBEONE_DATA_DIR")
        && !custom.trim().is_empty()
    {
        return PathBuf::from(custom);
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        return PathBuf::from(home).join(".vibeone");
    }
    PathBuf::from(".vibeone")
}

pub fn read_discovery_file(data_dir: &Path) -> Option<DaemonConnection> {
    let raw = std::fs::read_to_string(data_dir.join("daemon.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn write_discovery_file(data_dir: &Path, conn: &DaemonConnection) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let target = data_dir.join("daemon.json");
    let tmp = data_dir.join(format!("daemon.json.{}.tmp", conn.pid));
    let payload = serde_json::to_string_pretty(conn).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, payload).map_err(|e| format!("写入 daemon.json.tmp 失败: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &target).map_err(|e| format!("替换 daemon.json 失败: {e}"))?;
    Ok(())
}

pub fn remove_discovery_file_if_owned(data_dir: &Path, pid: u32) {
    if let Some(existing) = read_discovery_file(data_dir)
        && existing.pid == pid
    {
        let _ = std::fs::remove_file(data_dir.join("daemon.json"));
    }
}

#[derive(Clone)]
struct AppState {
    kernel: Arc<VibeOneKernel>,
    remote: Arc<RemoteManager>,
    token: String,
}

pub struct RunningDaemon {
    pub connection: DaemonConnection,
    pub kernel: Arc<VibeOneKernel>,
    shutdown_tx: Option<oneshot::Sender<()>>,
    write_discovery: bool,
}

impl RunningDaemon {
    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if self.write_discovery {
            remove_discovery_file_if_owned(self.kernel.data_dir(), std::process::id());
        }
    }
}

impl Drop for RunningDaemon {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if self.write_discovery {
            remove_discovery_file_if_owned(self.kernel.data_dir(), std::process::id());
        }
    }
}

fn build_router(state: AppState) -> Router {
    let authed = Router::new()
        .route("/v2/snapshot", get(handle_snapshot))
        .route("/v2/diagnostics", get(handle_diagnostics))
        .route("/v2/workspaces", post(handle_add_workspace))
        .route(
            "/v2/projects",
            post(handle_save_project),
        )
        .route("/v2/projects/{id}", delete(handle_delete_project))
        .route("/v2/spaces/agents", post(handle_save_space_agent))
        .route("/v2/spaces/agents/{id}", delete(handle_delete_space_agent))
        .route("/v2/spaces/groups", post(handle_create_space_group))
        .route("/v2/spaces/groups/{id}", delete(handle_delete_space_group))
        .route(
            "/v2/spaces/groups/{id}/members",
            put(handle_update_team_members),
        )
        .route(
            "/v2/spaces/groups/{id}/owner",
            put(handle_update_team_owner),
        )
        .route(
            "/v2/spaces/groups/{id}/messages",
            post(handle_send_group_message),
        )
        .route("/v2/spaces/presets", post(handle_apply_space_preset))
        .route(
            "/v2/profiles",
            get(handle_list_profiles).post(handle_save_profile),
        )
        .route("/v2/profiles/{id}", delete(handle_delete_profile))
        .route("/v2/profiles/probe", post(handle_probe_profile))
        .route(
            "/v2/sessions",
            get(handle_list_sessions).post(handle_create_session),
        )
        .route(
            "/v2/sessions/{id}",
            get(handle_get_session)
                .patch(handle_patch_session)
                .delete(handle_delete_session),
        )
        .route("/v2/sessions/{id}/resume", post(handle_resume_session))
        .route(
            "/v2/sessions/{id}/promote-agent",
            post(handle_promote_session_to_agent),
        )
        .route("/v2/sessions/{id}/messages", post(handle_send_message))
        .route("/v2/sessions/{id}/queue", post(handle_manage_queue))
        .route(
            "/v2/sessions/{id}/approvals/{approval_id}",
            post(handle_resolve_approval),
        )
        .route(
            "/v2/sessions/{id}/inputs/{input_id}",
            post(handle_resolve_input),
        )
        .route("/v2/sessions/{id}/cancel", post(handle_cancel_turn))
        .route("/v2/sessions/{id}/artifacts", post(handle_save_artifact))
        .route(
            "/v2/sessions/{id}/artifacts/{artifact_id}",
            delete(handle_delete_artifact),
        )
        .route(
            "/v2/sessions/{id}/attachments",
            post(handle_upload_attachment).layer(DefaultBodyLimit::max(8 * 1024 * 1024)),
        )
        .route(
            "/v2/sessions/{id}/attachments/{attachment_id}",
            get(handle_read_attachment),
        )
        .route("/v2/plugins", get(handle_list_plugins))
        .route("/v2/plugins/inspect", post(handle_inspect_plugin))
        .route("/v2/plugins/{id}/toggle", post(handle_toggle_plugin))
        .route("/v2/plugins/{id}/config", put(handle_update_plugin_config))
        .route("/v2/plugins/{id}/app", get(handle_read_plugin_app))
        .route("/v2/plugins/install", post(handle_install_plugin))
        .route("/v2/plugins/install-git", post(handle_install_git_plugin))
        .route("/v2/onboarding/detect-agents", get(handle_detect_local_agents))
        .route("/v2/onboarding/catalog", get(handle_onboarding_catalog))
        .route(
            "/v2/onboarding/install-adapter",
            post(handle_install_agent_adapter),
        )
        .route("/v2/config", get(handle_get_config).put(handle_update_config))
        .route("/v2/remote", get(handle_remote_status).post(handle_remote_configure))
        .route("/v2/remote/pairing-code", post(handle_remote_pairing_code))
        .route("/v2/remote/devices/{id}/approve", post(handle_approve_device))
        .route("/v2/remote/devices/{id}/revoke", post(handle_revoke_device))
        .route("/v2/workspace/files", get(handle_workspace_files))
        .route("/v2/workspace/references", get(handle_workspace_references))
        .route("/v2/workspace/skills", get(handle_workspace_skills))
        .route(
            "/v2/workspace/capabilities",
            get(handle_workspace_capabilities),
        )
        .route("/v2/workspace/git", get(handle_workspace_git))
        .route("/v2/workspace/git/revert", post(handle_workspace_git_revert))
        .route(
            "/v2/workspace/file",
            get(handle_workspace_file).put(handle_workspace_file_write),
        )
        .route("/v2/workspace/preview", get(handle_workspace_preview))
        .route(
            "/v2/workspace/open-external",
            post(handle_workspace_open_external),
        )
        .route("/v2/events", get(handle_events_ws))
        .route("/v2/terminal/ws", get(terminal_ws::handle_terminal_ws))
        .layer(middleware::from_fn_with_state(state.clone(), auth_middleware));

    Router::new()
        .route("/v2/health", get(handle_health))
        .route("/v2/remote/claim", post(handle_remote_claim))
        .route("/v2/remote/poll", get(handle_remote_poll))
        .merge(authed)
        .with_state(state)
        .layer(CorsLayer::very_permissive())
}

/// 启动共享 Daemon HTTP + WebSocket 服务。
pub async fn start_daemon(options: DaemonOptions) -> Result<RunningDaemon, String> {
    let kernel = VibeOneKernel::open(options.data_dir.clone(), options.initial_workspace).await?;
    let remote = Arc::new(RemoteManager::new(Arc::clone(&kernel)));
    let token = uuid::Uuid::new_v4().to_string();

    let state = AppState {
        kernel: Arc::clone(&kernel),
        remote: Arc::clone(&remote),
        token: token.clone(),
    };

    let app = build_router(state.clone());

    let saved_remote = kernel.get_remote_config();
    if saved_remote.enabled {
        let _ = remote.configure(build_router(state), saved_remote).await;
    }

    let addr = SocketAddr::from(([127, 0, 0, 1], options.port));
    let listener = TcpListener::bind(addr)
        .await
        .map_err(|e| format!("绑定端口失败: {e}"))?;
    let local_addr = listener
        .local_addr()
        .map_err(|e| format!("读取监听地址失败: {e}"))?;

    let url = format!("http://{local_addr}");
    let ws_url = format!("ws://{local_addr}/v2/events");
    let connection = DaemonConnection {
        url,
        ws_url,
        token,
        pid: std::process::id(),
        version: env!("CARGO_PKG_VERSION").into(),
        data_dir: options.data_dir.to_string_lossy().to_string(),
    };

    if options.write_discovery {
        write_discovery_file(&options.data_dir, &connection)?;
    }

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    Ok(RunningDaemon {
        connection,
        kernel,
        shutdown_tx: Some(shutdown_tx),
        write_discovery: options.write_discovery,
    })
}

async fn auth_middleware(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AuthQuery>,
    req: axum::extract::Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let provided = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .or(query.token.as_deref());

    let authorized = provided.is_some_and(|t| {
        t == state.token
            || state
                .kernel
                .list_devices()
                .iter()
                .any(|d| d.status == "approved" && d.token == t)
    });

    if authorized {
        Ok(next.run(req).await)
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}

#[derive(Deserialize)]
struct AuthQuery {
    token: Option<String>,
}

fn err_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({ "error": message.into() }))).into_response()
}

async fn handle_health() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "pid": std::process::id(),
    }))
}

async fn handle_snapshot(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.snapshot())
}

async fn handle_diagnostics(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.diagnostics().await)
}

async fn handle_add_workspace(
    State(state): State<AppState>,
    Json(body): Json<CreateWorkspaceRequest>,
) -> Response {
    match state.kernel.add_workspace(&body.path).await {
        Ok(ws) => (StatusCode::CREATED, Json(ws)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_save_project(
    State(state): State<AppState>,
    Json(body): Json<SaveProjectRequest>,
) -> Response {
    match state.kernel.save_project(body).await {
        Ok(proj) => Json(proj).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_delete_project(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.delete_project(&id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_save_space_agent(
    State(state): State<AppState>,
    Json(body): Json<SaveSpaceAgentRequest>,
) -> Response {
    match state.kernel.save_space_agent(body).await {
        Ok(agent) => Json(agent).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_delete_space_agent(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.delete_space_agent(&id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_create_space_group(
    State(state): State<AppState>,
    Json(body): Json<CreateSpaceGroupRequest>,
) -> Response {
    match state
        .kernel
        .create_space_group(
            &body.project_id,
            &body.name,
            body.member_agent_ids,
            body.owner_agent_id,
            body.profile_id,
            body.model,
        )
        .await
    {
        Ok(group) => (StatusCode::CREATED, Json(group)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_delete_space_group(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.delete_space_group(&id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_update_team_members(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<UpdateTeamMembersRequest>,
) -> Response {
    match state
        .kernel
        .update_team_members(&id, body.member_agent_ids)
        .await
    {
        Ok(group) => Json(group).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_update_team_owner(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<UpdateTeamOwnerRequest>,
) -> Response {
    match state
        .kernel
        .update_team_owner(&id, &body.owner_agent_id)
        .await
    {
        Ok(group) => Json(group).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_promote_session_to_agent(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<PromoteSessionToAgentRequest>,
) -> Response {
    match state.kernel.promote_session_to_agent(&id, body).await {
        Ok(agent) => (StatusCode::CREATED, Json(agent)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_send_group_message(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<SendGroupMessageRequest>,
) -> Response {
    match state.kernel.send_group_message(&id, &body.content).await {
        Ok(msg) => (StatusCode::ACCEPTED, Json(msg)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_apply_space_preset(
    State(state): State<AppState>,
    Json(body): Json<ApplyPresetRequest>,
) -> Response {
    match state
        .kernel
        .apply_space_preset(&body.project_id, &body.preset_id)
        .await
    {
        Ok(group) => (StatusCode::CREATED, Json(group)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_list_profiles(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.list_profiles())
}

async fn handle_save_profile(
    State(state): State<AppState>,
    Json(body): Json<AgentProfile>,
) -> Response {
    match state.kernel.save_profile(body).await {
        Ok(prof) => Json(prof).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_delete_profile(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.delete_profile(&id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_probe_profile(
    State(state): State<AppState>,
    Json(body): Json<ProbeRequest>,
) -> impl IntoResponse {
    Json(state.kernel.probe_profile(body).await)
}

async fn handle_list_sessions(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.list_sessions())
}

async fn handle_create_session(
    State(state): State<AppState>,
    Json(body): Json<CreateSessionRequest>,
) -> Response {
    match state.kernel.create_session(body).await {
        Ok(session) => (StatusCode::CREATED, Json(session)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_get_session(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.get_session(&id) {
        Some(session) => Json(session).into_response(),
        None => err_response(StatusCode::NOT_FOUND, "会话不存在"),
    }
}

async fn handle_patch_session(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<SessionMetaPatch>,
) -> Response {
    match state.kernel.update_session_meta(&id, body).await {
        Ok(session) => Json(session).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_resume_session(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.resume_session(&id).await {
        Ok(session) => Json(session).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_delete_session(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.delete_session(&id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_send_message(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<SendMessageRequest>,
) -> Response {
    match state
        .kernel
        .send_message(&id, &body.content, body.attachments)
        .await
    {
        Ok(turn) => (StatusCode::ACCEPTED, Json(turn)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_manage_queue(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<QueueActionRequest>,
) -> Response {
    match state
        .kernel
        .manage_queue(&id, &body.action, body.message_id.as_deref())
        .await
    {
        Ok(session) => Json(session).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_resolve_approval(
    State(state): State<AppState>,
    AxumPath((id, approval_id)): AxumPath<(String, String)>,
    Json(body): Json<ResolveApprovalRequest>,
) -> Response {
    match state
        .kernel
        .resolve_approval(&id, &approval_id, body.decision)
        .await
    {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_resolve_input(
    State(state): State<AppState>,
    AxumPath((id, input_id)): AxumPath<(String, String)>,
    Json(body): Json<ResolveInputRequest>,
) -> Response {
    match state
        .kernel
        .resolve_input(&id, &input_id, body.cancelled, body.values)
        .await
    {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_cancel_turn(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.cancel_turn(&id).await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_save_artifact(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<CreateArtifactRequest>,
) -> Response {
    match state.kernel.save_artifact(&id, body).await {
        Ok(art) => (StatusCode::CREATED, Json(art)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_delete_artifact(
    State(state): State<AppState>,
    AxumPath((id, artifact_id)): AxumPath<(String, String)>,
) -> Response {
    match state.kernel.delete_artifact(&id, &artifact_id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_upload_attachment(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<UploadAttachmentRequest>,
) -> Response {
    match state.kernel.upload_attachment(&id, body).await {
        Ok(meta) => (StatusCode::CREATED, Json(meta)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_read_attachment(
    State(state): State<AppState>,
    AxumPath((id, attachment_id)): AxumPath<(String, String)>,
) -> Response {
    match state.kernel.read_attachment(&id, &attachment_id) {
        Ok(bytes) => (StatusCode::OK, bytes).into_response(),
        Err(err) => err_response(StatusCode::NOT_FOUND, err),
    }
}

async fn handle_list_plugins(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.list_plugins())
}

async fn handle_inspect_plugin(
    State(state): State<AppState>,
    Json(body): Json<InstallPluginRequest>,
) -> Response {
    match state.kernel.inspect_plugin_dir(&body.path) {
        Ok(res) => Json(res).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_toggle_plugin(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<TogglePluginRequest>,
) -> Response {
    match state.kernel.toggle_plugin(&id, body.enabled).await {
        Ok(info) => Json(info).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_update_plugin_config(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<UpdatePluginConfigRequest>,
) -> Response {
    match state
        .kernel
        .update_plugin_config(&id, body.config_values)
        .await
    {
        Ok(info) => Json(info).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_read_plugin_app(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.read_plugin_app_bundle(&id) {
        Ok(code) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
            code,
        )
            .into_response(),
        Err(err) => err_response(StatusCode::NOT_FOUND, err),
    }
}

async fn handle_install_plugin(
    State(state): State<AppState>,
    Json(body): Json<InstallPluginRequest>,
) -> Response {
    match state.kernel.install_local_plugin(&body.path).await {
        Ok(info) => (StatusCode::CREATED, Json(info)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_install_git_plugin(
    State(state): State<AppState>,
    Json(body): Json<InstallGitPluginRequest>,
) -> Response {
    match state.kernel.install_git_plugin(&body.repo_url).await {
        Ok(info) => (StatusCode::CREATED, Json(info)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallAgentAdapterRequest {
    plugin_id: Option<String>,
    repo_url: Option<String>,
    local_path: Option<String>,
}

async fn handle_detect_local_agents(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.detect_local_agents().await)
}

async fn handle_onboarding_catalog(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.official_agent_adapter_catalog())
}

async fn handle_install_agent_adapter(
    State(state): State<AppState>,
    Json(body): Json<InstallAgentAdapterRequest>,
) -> Response {
    match state
        .kernel
        .install_agent_adapter(
            body.plugin_id.as_deref(),
            body.repo_url.as_deref(),
            body.local_path.as_deref(),
        )
        .await
    {
        Ok(plugin) => {
            let detected_agents = state.kernel.detect_local_agents().await;
            let catalog = state.kernel.official_agent_adapter_catalog();
            (
                StatusCode::CREATED,
                Json(json!({
                    "plugin": plugin,
                    "detectedAgents": detected_agents,
                    "catalog": catalog,
                })),
            )
                .into_response()
        }
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_get_config(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.get_config())
}

async fn handle_update_config(
    State(state): State<AppState>,
    Json(patch): Json<RuntimeConfigPatch>,
) -> Response {
    match state.kernel.update_config(patch).await {
        Ok(cfg) => Json(cfg).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_remote_status(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.remote.status().await)
}

async fn handle_remote_configure(
    State(state): State<AppState>,
    Json(body): Json<RemoteConfig>,
) -> Response {
    let router = build_router(state.clone());
    match state.remote.configure(router, body).await {
        Ok(st) => Json(st).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_remote_pairing_code(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.remote.generate_pairing_code().await)
}

async fn handle_remote_claim(
    State(state): State<AppState>,
    Json(body): Json<ClaimPairingRequest>,
) -> Response {
    match state.remote.claim(&body.code, &body.device_name).await {
        Ok(dev) => (StatusCode::CREATED, Json(dev)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PollQuery {
    device_id: String,
}

async fn handle_remote_poll(
    State(state): State<AppState>,
    Query(q): Query<PollQuery>,
) -> Response {
    let devices = state.kernel.list_devices();
    let Some(dev) = devices.into_iter().find(|d| d.id == q.device_id) else {
        return err_response(StatusCode::NOT_FOUND, "设备记录不存在");
    };
    if dev.status == "approved" {
        Json(json!({ "status": "approved", "token": dev.token })).into_response()
    } else {
        Json(json!({ "status": dev.status })).into_response()
    }
}

#[derive(Deserialize)]
struct ApproveBody {
    role: Option<String>,
}

async fn handle_approve_device(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    body: Option<Json<ApproveBody>>,
) -> Response {
    let role = body.and_then(|b| b.0.role);
    match state
        .kernel
        .update_device_status(&id, "approved", role.as_deref())
        .await
    {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_revoke_device(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.update_device_status(&id, "revoked", None).await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
struct WorkspacePathQuery {
    path: String,
}

#[derive(Deserialize)]
struct ReferenceQuery {
    path: String,
    query: Option<String>,
}

async fn handle_workspace_files(
    State(state): State<AppState>,
    Query(query): Query<WorkspacePathQuery>,
) -> Response {
    match state.kernel.workspace_files(&query.path) {
        Ok(entries) => Json(entries).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_workspace_references(
    State(state): State<AppState>,
    Query(q): Query<ReferenceQuery>,
) -> Response {
    match state
        .kernel
        .workspace_references(&q.path, q.query.as_deref().unwrap_or(""))
    {
        Ok(entries) => Json(entries).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_workspace_skills(
    State(state): State<AppState>,
    Query(q): Query<WorkspacePathQuery>,
) -> impl IntoResponse {
    Json(state.kernel.workspace_skills(&q.path))
}

async fn handle_workspace_capabilities(
    State(state): State<AppState>,
    Query(q): Query<WorkspacePathQuery>,
) -> impl IntoResponse {
    Json(state.kernel.workspace_capabilities(&q.path))
}

async fn handle_workspace_git(
    State(state): State<AppState>,
    Query(query): Query<WorkspacePathQuery>,
) -> impl IntoResponse {
    Json(state.kernel.workspace_git(&query.path).await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadFileQuery {
    workspace: String,
    path: String,
    start_line: Option<usize>,
    end_line: Option<usize>,
}

async fn handle_workspace_file(Query(query): Query<ReadFileQuery>) -> Response {
    match read_workspace_file(
        Path::new(&query.workspace),
        &query.path,
        query.start_line,
        query.end_line,
    ) {
        Ok(val) => Json(val).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_workspace_preview(Query(query): Query<ReadFileQuery>) -> Response {
    match read_workspace_preview(Path::new(&query.workspace), &query.path) {
        Ok(val) => Json(val).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteFileRequest {
    workspace: String,
    path: String,
    content: String,
}

async fn handle_workspace_file_write(Json(req): Json<WriteFileRequest>) -> Response {
    match write_workspace_file(Path::new(&req.workspace), &req.path, &req.content) {
        Ok(val) => Json(val).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RevertGitRequest {
    workspace: String,
    paths: Vec<String>,
}

async fn handle_workspace_git_revert(Json(req): Json<RevertGitRequest>) -> Response {
    match revert_workspace_git_files(Path::new(&req.workspace), &req.paths) {
        Ok(val) => Json(val).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenExternalRequest {
    workspace: String,
    path: Option<String>,
    app: Option<String>,
}

async fn handle_workspace_open_external(Json(req): Json<OpenExternalRequest>) -> Response {
    match open_workspace_external(
        Path::new(&req.workspace),
        req.path.as_deref(),
        req.app.as_deref(),
    ) {
        Ok(val) => Json(val).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EventsQuery {
    session_id: Option<String>,
}

async fn handle_events_ws(
    State(state): State<AppState>,
    Query(query): Query<EventsQuery>,
    ws: WebSocketUpgrade,
) -> Response {
    let filter_session = query.session_id;
    ws.on_upgrade(move |socket| serve_ws(socket, state.kernel, filter_session))
}

async fn serve_ws(socket: WebSocket, kernel: Arc<VibeOneKernel>, filter_session: Option<String>) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = kernel.subscribe();

    let send_task = tokio::spawn(async move {
        while let Ok(event) = rx.recv().await {
            if let Some(ref target_sid) = filter_session
                && let Some(evt_sid) = event_session_id(&event.payload)
                && evt_sid != target_sid
            {
                continue;
            }
            let Ok(text) = serde_json::to_string(&event) else {
                continue;
            };
            if sender.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        if matches!(msg, Message::Close(_)) {
            break;
        }
    }

    send_task.abort();
}

fn event_session_id(kind: &DaemonEventKind) -> Option<&str> {
    match kind {
        DaemonEventKind::SessionCreated { session } => Some(&session.id),
        DaemonEventKind::SessionUpdated { session } => Some(&session.id),
        DaemonEventKind::SessionDeleted { session_id }
        | DaemonEventKind::TurnStarted { session_id, .. }
        | DaemonEventKind::StepUpserted { session_id, .. }
        | DaemonEventKind::AssistantDelta { session_id, .. }
        | DaemonEventKind::TurnCompleted { session_id, .. }
        | DaemonEventKind::ApprovalRequested { session_id, .. }
        | DaemonEventKind::ApprovalResolved { session_id, .. }
        | DaemonEventKind::InputRequested { session_id, .. }
        | DaemonEventKind::InputResolved { session_id, .. } => Some(session_id.as_str()),
        _ => None,
    }
}
