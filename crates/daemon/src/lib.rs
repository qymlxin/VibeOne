//! VibeOne v2 共享本地 Daemon (`vibeone-daemon`)。
//! 提供统一的本地 HTTP + WebSocket 控制面，供 Tauri 桌面端、CLI 与未来 TUI 共享同一组会话与事件流。

use axum::{
    Json, Router,
    extract::{
        Path as AxumPath, Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::{net::TcpListener, sync::oneshot};
use tower_http::cors::CorsLayer;
use vibeone_core::VibeOneKernel;
use vibeone_plugins_builtin::tools_workspace::read_workspace_file;
use vibeone_protocol::{
    CreateSessionRequest, CreateWorkspaceRequest, DaemonConnection, DaemonEventKind,
    InstallPluginRequest, ResolveApprovalRequest, RuntimeConfigPatch, SendMessageRequest,
    TogglePluginRequest,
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

/// 返回默认数据目录 `~/.vibeone`。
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

/// 读取 `<data_dir>/daemon.json` 中的连接描述。
pub fn read_discovery_file(data_dir: &Path) -> Option<DaemonConnection> {
    let raw = std::fs::read_to_string(data_dir.join("daemon.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn write_discovery_file(data_dir: &Path, conn: &DaemonConnection) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let target = data_dir.join("daemon.json");
    let tmp = data_dir.join("daemon.json.tmp");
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
    token: String,
}

/// 已启动的 Daemon 句柄，销毁时自动清理状态与发现文件。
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

/// 启动共享 Daemon HTTP + WebSocket 服务。
pub async fn start_daemon(options: DaemonOptions) -> Result<RunningDaemon, String> {
    let kernel = VibeOneKernel::open(options.data_dir.clone(), options.initial_workspace).await?;
    let token = uuid::Uuid::new_v4().to_string();

    let state = AppState {
        kernel: Arc::clone(&kernel),
        token: token.clone(),
    };

    let authed_routes = Router::new()
        .route("/v2/snapshot", get(handle_snapshot))
        .route("/v2/workspaces", post(handle_add_workspace))
        .route(
            "/v2/sessions",
            get(handle_list_sessions).post(handle_create_session),
        )
        .route(
            "/v2/sessions/{id}",
            get(handle_get_session).delete(handle_delete_session),
        )
        .route("/v2/sessions/{id}/messages", post(handle_send_message))
        .route(
            "/v2/sessions/{id}/approvals/{approval_id}",
            post(handle_resolve_approval),
        )
        .route("/v2/sessions/{id}/cancel", post(handle_cancel_turn))
        .route("/v2/plugins", get(handle_list_plugins))
        .route("/v2/plugins/{id}/toggle", post(handle_toggle_plugin))
        .route("/v2/plugins/install", post(handle_install_plugin))
        .route("/v2/config", get(handle_get_config).put(handle_update_config))
        .route("/v2/workspace/files", get(handle_workspace_files))
        .route("/v2/workspace/git", get(handle_workspace_git))
        .route("/v2/workspace/file", get(handle_workspace_file))
        .route("/v2/events", get(handle_events_ws))
        .layer(middleware::from_fn_with_state(state.clone(), auth_middleware));

    let app = Router::new()
        .route("/v2/health", get(handle_health))
        .merge(authed_routes)
        .with_state(state)
        .layer(CorsLayer::very_permissive());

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
    let bearer_ok = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .is_some_and(|t| t == state.token);
    let query_ok = query.token.as_deref().is_some_and(|t| t == state.token);
    if bearer_ok || query_ok {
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

async fn handle_add_workspace(
    State(state): State<AppState>,
    Json(body): Json<CreateWorkspaceRequest>,
) -> Response {
    match state.kernel.add_workspace(&body.path).await {
        Ok(ws) => (StatusCode::CREATED, Json(ws)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_list_sessions(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.list_sessions())
}

async fn handle_create_session(
    State(state): State<AppState>,
    Json(body): Json<CreateSessionRequest>,
) -> Response {
    match state
        .kernel
        .create_session(&body.workspace_path, body.title, body.loop_plugin)
        .await
    {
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
    match state.kernel.send_message(&id, &body.content).await {
        Ok(turn) => (StatusCode::ACCEPTED, Json(turn)).into_response(),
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

async fn handle_cancel_turn(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.kernel.cancel_turn(&id).await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err),
    }
}

async fn handle_list_plugins(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.kernel.list_plugins())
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

async fn handle_install_plugin(
    State(state): State<AppState>,
    Json(body): Json<InstallPluginRequest>,
) -> Response {
    match state.kernel.install_local_plugin(&body.path).await {
        Ok(info) => (StatusCode::CREATED, Json(info)).into_response(),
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

#[derive(Deserialize)]
struct WorkspacePathQuery {
    path: String,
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
        if let Message::Text(txt) = msg
            && let Ok(val) = serde_json::from_str::<Value>(&txt)
            && val["type"] == "ping"
        {
            // 客户端心跳消息忽略，维持连接即可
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
        | DaemonEventKind::ApprovalResolved { session_id, .. } => Some(session_id.as_str()),
        DaemonEventKind::WorkspaceAdded { .. }
        | DaemonEventKind::PluginChanged { .. }
        | DaemonEventKind::ConfigChanged { .. } => None,
    }
}
