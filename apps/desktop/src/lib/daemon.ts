import type {
  AgentAdapterCatalogItem,
  AgentProfile,
  AppSnapshot,
  ApprovalDecision,
  ArtifactRecord,
  AttachmentMeta,
  DaemonConnection,
  DaemonEvent,
  DetectedAgentInfo,
  DiagnosticsReport,
  GroupMessage,
  PairedDevice,
  PluginInfo,
  PluginInspectResult,
  ProbeResult,
  Project,
  RemoteConfig,
  RemoteStatus,
  RuntimeConfig,
  SessionDetail,
  SessionSummary,
  SkillInfo,
  SpaceAgent,
  SpaceGroup,
  Turn,
  Workspace,
  WorkspaceCapabilities,
  WorkspaceGitSummary,
  WorkspacePreviewFile,
  WorkspaceTreeEntry,
} from "./types";

export class DaemonClient {
  private readonly conn: DaemonConnection;

  constructor(conn: DaemonConnection) {
    this.conn = conn;
  }

  get connection(): DaemonConnection {
    return this.conn;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const resp = await fetch(`${this.conn.url}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.conn.token}`,
        ...(init?.headers ?? {}),
      },
    });
    if (resp.status === 204) {
      return undefined as T;
    }
    const text = await resp.text();
    if (!resp.ok) {
      let msg = `请求失败 (${resp.status})`;
      try {
        const parsed = JSON.parse(text);
        if (parsed?.error) msg = parsed.error;
      } catch {
        if (text) msg = text;
      }
      throw new Error(msg);
    }
    return JSON.parse(text) as T;
  }

  snapshot(): Promise<AppSnapshot> {
    return this.request<AppSnapshot>("/v2/snapshot");
  }

  diagnostics(): Promise<DiagnosticsReport> {
    return this.request<DiagnosticsReport>("/v2/diagnostics");
  }

  addWorkspace(path: string): Promise<Workspace> {
    return this.request<Workspace>("/v2/workspaces", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  }

  saveProject(body: {
    id?: string;
    name?: string;
    paths?: string[];
    addPath?: string;
    color?: string;
  }): Promise<Project> {
    return this.request<Project>("/v2/projects", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  deleteProject(id: string): Promise<void> {
    return this.request<void>(`/v2/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  saveSpaceAgent(body: {
    id?: string;
    projectId: string;
    name: string;
    role: string;
    avatarColor?: string;
    avatarShape?: string;
    profileId?: string;
    model?: string;
    systemPrompt?: string;
    joinTeamId?: string;
  }): Promise<SpaceAgent> {
    return this.request<SpaceAgent>("/v2/spaces/agents", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  deleteSpaceAgent(id: string): Promise<void> {
    return this.request<void>(`/v2/spaces/agents/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  createSpaceGroup(body: {
    projectId: string;
    name: string;
    memberAgentIds: string[];
    ownerAgentId?: string;
    profileId?: string;
    model?: string;
  }): Promise<SpaceGroup> {
    return this.request<SpaceGroup>("/v2/spaces/groups", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  deleteSpaceGroup(id: string): Promise<void> {
    return this.request<void>(`/v2/spaces/groups/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  updateTeamMembers(groupId: string, memberAgentIds: string[]): Promise<SpaceGroup> {
    return this.request<SpaceGroup>(
      `/v2/spaces/groups/${encodeURIComponent(groupId)}/members`,
      {
        method: "PUT",
        body: JSON.stringify({ memberAgentIds }),
      }
    );
  }

  updateTeamOwner(groupId: string, ownerAgentId: string): Promise<SpaceGroup> {
    return this.request<SpaceGroup>(
      `/v2/spaces/groups/${encodeURIComponent(groupId)}/owner`,
      {
        method: "PUT",
        body: JSON.stringify({ ownerAgentId }),
      }
    );
  }

  promoteSessionToAgent(
    sessionId: string,
    body: {
      projectId?: string;
      name: string;
      role: string;
      avatarColor?: string;
      avatarShape?: string;
      profileId?: string;
      model?: string;
      systemPrompt?: string;
    }
  ): Promise<SpaceAgent> {
    return this.request<SpaceAgent>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/promote-agent`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    );
  }

  sendGroupMessage(groupId: string, content: string): Promise<GroupMessage> {
    return this.request<GroupMessage>(
      `/v2/spaces/groups/${encodeURIComponent(groupId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ content }),
      }
    );
  }

  applySpacePreset(projectId: string, presetId: string): Promise<SpaceGroup> {
    return this.request<SpaceGroup>("/v2/spaces/presets", {
      method: "POST",
      body: JSON.stringify({ projectId, presetId }),
    });
  }

  saveProfile(profile: AgentProfile): Promise<AgentProfile> {
    return this.request<AgentProfile>("/v2/profiles", {
      method: "POST",
      body: JSON.stringify(profile),
    });
  }

  deleteProfile(id: string): Promise<void> {
    return this.request<void>(`/v2/profiles/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  probeProfile(body: {
    loopPlugin: string;
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
    acpCommand?: string;
    acpArgs?: string[];
  }): Promise<ProbeResult> {
    return this.request<ProbeResult>("/v2/profiles/probe", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  createSession(body: {
    workspacePath: string;
    projectId?: string;
    profileId?: string;
    model?: string;
    title?: string;
    loopPlugin?: string;
    avatarColor?: string;
    avatarShape?: string;
  }): Promise<SessionDetail> {
    return this.request<SessionDetail>("/v2/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  getSession(id: string): Promise<SessionDetail> {
    return this.request<SessionDetail>(`/v2/sessions/${encodeURIComponent(id)}`);
  }

  patchSessionMeta(
    id: string,
    patch: {
      title?: string;
      pinned?: boolean;
      archived?: boolean;
      profileId?: string;
      model?: string;
      avatarColor?: string;
      avatarShape?: string;
    }
  ): Promise<SessionDetail> {
    return this.request<SessionDetail>(`/v2/sessions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  resumeSession(id: string): Promise<SessionDetail> {
    return this.request<SessionDetail>(
      `/v2/sessions/${encodeURIComponent(id)}/resume`,
      { method: "POST", body: JSON.stringify({}) }
    );
  }

  deleteSession(id: string): Promise<void> {
    return this.request<void>(`/v2/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  sendMessage(
    sessionId: string,
    content: string,
    attachments: AttachmentMeta[] = []
  ): Promise<Turn> {
    return this.request<Turn>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ content, attachments }),
      }
    );
  }

  manageQueue(
    sessionId: string,
    action: "pause" | "resume" | "remove" | "clear",
    messageId?: string
  ): Promise<SessionDetail> {
    return this.request<SessionDetail>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/queue`,
      {
        method: "POST",
        body: JSON.stringify({ action, messageId }),
      }
    );
  }

  resolveApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision
  ): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
      }
    );
  }

  resolveInput(
    sessionId: string,
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/inputs/${encodeURIComponent(inputId)}`,
      {
        method: "POST",
        body: JSON.stringify({ cancelled, values: values ?? null }),
      }
    );
  }

  cancelTurn(sessionId: string): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/cancel`,
      { method: "POST", body: JSON.stringify({}) }
    );
  }

  saveArtifact(
    sessionId: string,
    body: {
      turnId?: string | null;
      title: string;
      path?: string | null;
      language?: string;
      content: string;
    }
  ): Promise<ArtifactRecord> {
    return this.request<ArtifactRecord>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/artifacts`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    );
  }

  deleteArtifact(sessionId: string, artifactId: string): Promise<void> {
    return this.request<void>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}`,
      { method: "DELETE" }
    );
  }

  uploadAttachment(
    sessionId: string,
    body: {
      name: string;
      mimeType: string;
      kind: "image" | "text" | "resource";
      dataBase64: string;
      previewText?: string;
    }
  ): Promise<AttachmentMeta> {
    return this.request<AttachmentMeta>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/attachments`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    );
  }

  attachmentUrl(sessionId: string, attachmentId: string): string {
    return `${this.conn.url}/v2/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(attachmentId)}?token=${encodeURIComponent(this.conn.token)}`;
  }

  terminalWsUrl(cwd: string, cols = 80, rows = 24): string {
    const wsBase = this.conn.url.replace(/^http/, "ws");
    return `${wsBase}/v2/terminal/ws?cwd=${encodeURIComponent(cwd)}&cols=${cols}&rows=${rows}&token=${encodeURIComponent(this.conn.token)}`;
  }

  inspectPlugin(path: string): Promise<PluginInspectResult> {
    return this.request<PluginInspectResult>("/v2/plugins/inspect", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  }

  togglePlugin(id: string, enabled: boolean): Promise<PluginInfo> {
    return this.request<PluginInfo>(
      `/v2/plugins/${encodeURIComponent(id)}/toggle`,
      {
        method: "POST",
        body: JSON.stringify({ enabled }),
      }
    );
  }

  updatePluginConfig(
    id: string,
    configValues: Record<string, unknown>
  ): Promise<PluginInfo> {
    return this.request<PluginInfo>(
      `/v2/plugins/${encodeURIComponent(id)}/config`,
      {
        method: "PUT",
        body: JSON.stringify({ configValues }),
      }
    );
  }

  async fetchPluginAppSource(id: string): Promise<string> {
    const resp = await fetch(
      `${this.conn.url}/v2/plugins/${encodeURIComponent(id)}/app`,
      {
        headers: { Authorization: `Bearer ${this.conn.token}` },
      }
    );
    if (!resp.ok) {
      throw new Error("加载插件扩展面板脚本失败");
    }
    return resp.text();
  }

  installLocalPlugin(path: string): Promise<PluginInfo> {
    return this.request<PluginInfo>("/v2/plugins/install", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  }

  installGitPlugin(repoUrl: string): Promise<PluginInfo> {
    return this.request<PluginInfo>("/v2/plugins/install-git", {
      method: "POST",
      body: JSON.stringify({ repoUrl }),
    });
  }

  detectLocalAgents(): Promise<DetectedAgentInfo[]> {
    return this.request<DetectedAgentInfo[]>("/v2/onboarding/detect-agents");
  }

  onboardingCatalog(): Promise<AgentAdapterCatalogItem[]> {
    return this.request<AgentAdapterCatalogItem[]>("/v2/onboarding/catalog");
  }

  installAgentAdapter(body: {
    pluginId?: string;
    repoUrl?: string;
    localPath?: string;
  }): Promise<{
    plugin: PluginInfo;
    detectedAgents: DetectedAgentInfo[];
    catalog: AgentAdapterCatalogItem[];
  }> {
    return this.request("/v2/onboarding/install-adapter", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  updateConfig(patch: Partial<RuntimeConfig>): Promise<RuntimeConfig> {
    return this.request<RuntimeConfig>("/v2/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  }

  configureRemote(config: RemoteConfig): Promise<RemoteStatus> {
    return this.request<RemoteStatus>("/v2/remote", {
      method: "POST",
      body: JSON.stringify(config),
    });
  }

  generatePairingCode(): Promise<RemoteStatus> {
    return this.request<RemoteStatus>("/v2/remote/pairing-code", {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  approveDevice(id: string, role = "operator"): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/v2/remote/devices/${encodeURIComponent(id)}/approve`,
      {
        method: "POST",
        body: JSON.stringify({ role }),
      }
    );
  }

  revokeDevice(id: string): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/v2/remote/devices/${encodeURIComponent(id)}/revoke`,
      { method: "POST", body: JSON.stringify({}) }
    );
  }

  workspaceFiles(path: string): Promise<WorkspaceTreeEntry[]> {
    return this.request<WorkspaceTreeEntry[]>(
      `/v2/workspace/files?path=${encodeURIComponent(path)}`
    );
  }

  workspaceReferences(
    path: string,
    query: string
  ): Promise<WorkspaceTreeEntry[]> {
    return this.request<WorkspaceTreeEntry[]>(
      `/v2/workspace/references?path=${encodeURIComponent(path)}&query=${encodeURIComponent(query)}`
    );
  }

  workspaceSkills(path: string): Promise<SkillInfo[]> {
    return this.request<SkillInfo[]>(
      `/v2/workspace/skills?path=${encodeURIComponent(path)}`
    );
  }

  workspaceCapabilities(path: string): Promise<WorkspaceCapabilities> {
    return this.request<WorkspaceCapabilities>(
      `/v2/workspace/capabilities?path=${encodeURIComponent(path)}`
    );
  }

  workspaceGit(path: string): Promise<WorkspaceGitSummary> {
    return this.request<WorkspaceGitSummary>(
      `/v2/workspace/git?path=${encodeURIComponent(path)}`
    );
  }

  workspaceFileContent(
    workspace: string,
    path: string
  ): Promise<{ path: string; totalLines: number; content: string; rawContent?: string }> {
    return this.request(
      `/v2/workspace/file?workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(path)}`
    );
  }

  writeWorkspaceFile(
    workspace: string,
    path: string,
    content: string
  ): Promise<{ ok: boolean; path: string; bytes: number }> {
    return this.request("/v2/workspace/file", {
      method: "PUT",
      body: JSON.stringify({ workspace, path, content }),
    });
  }

  revertWorkspaceGitFiles(
    workspace: string,
    paths: string[]
  ): Promise<{ ok: boolean; reverted: string[] }> {
    return this.request("/v2/workspace/git/revert", {
      method: "POST",
      body: JSON.stringify({ workspace, paths }),
    });
  }

  openWorkspaceExternal(
    workspace: string,
    path?: string,
    app?: "cursor" | "vscode" | "finder" | "default"
  ): Promise<{ ok: boolean; target: string }> {
    return this.request("/v2/workspace/open-external", {
      method: "POST",
      body: JSON.stringify({ workspace, path, app }),
    });
  }

  workspaceFilePreview(
    workspace: string,
    path: string
  ): Promise<WorkspacePreviewFile> {
    return this.request<WorkspacePreviewFile>(
      `/v2/workspace/preview?workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(path)}`
    );
  }

  subscribeEvents(
    onEvent: (event: DaemonEvent) => void,
    onStatusChange?: (connected: boolean) => void
  ): () => void {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const wsUrl = `${this.conn.wsUrl}?token=${encodeURIComponent(this.conn.token)}`;
      ws = new WebSocket(wsUrl);
      ws.onopen = () => onStatusChange?.(true);
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as DaemonEvent;
          onEvent(parsed);
        } catch {
          // 忽略异常帧
        }
      };
      ws.onclose = () => {
        onStatusChange?.(false);
        if (!closed) {
          retryTimer = window.setTimeout(connect, 1500);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }
}

export function applyEventToSessionDetail(
  detail: SessionDetail | null,
  event: DaemonEvent
): SessionDetail | null {
  if (!detail) return null;
  const p = event.payload;
  if (p.event === "session_updated" && p.session.id === detail.id) {
    return p.session;
  }
  if (!("sessionId" in p) || p.sessionId !== detail.id) {
    return detail;
  }

  if (p.event === "turn_started") {
    if (detail.turns.some((t) => t.id === p.turnId)) return detail;
    return {
      ...detail,
      status: "running",
      updatedAt: event.timestamp,
      turns: [
        ...detail.turns,
        {
          id: p.turnId,
          sessionId: detail.id,
          userMessage: p.userMessage,
          attachments: [],
          status: "running",
          startedAt: p.startedAt,
          endedAt: null,
          steps: [],
          assistantMessage: "",
          usage: null,
          error: null,
          changedFiles: [],
        },
      ],
    };
  }

  if (p.event === "step_upserted") {
    const turns = detail.turns.map((turn) => {
      if (turn.id !== p.turnId) return turn;
      const idx = turn.steps.findIndex((s) => s.id === p.step.id);
      const steps =
        idx >= 0
          ? turn.steps.map((s, i) => (i === idx ? p.step : s))
          : [...turn.steps, p.step];
      return { ...turn, steps };
    });
    const waiting =
      (p.step.kind === "approval" && p.step.status === "pending") ||
      (p.step.kind === "input_request" && p.step.status === "pending");
    const resolved =
      (p.step.kind === "approval" && p.step.status !== "pending") ||
      (p.step.kind === "input_request" && p.step.status !== "pending");
    const nextStatus = waiting
      ? "waiting_approval"
      : detail.status === "waiting_approval" && resolved
        ? "running"
        : detail.status;
    return { ...detail, status: nextStatus, turns };
  }

  if (p.event === "assistant_delta") {
    const turns = detail.turns.map((turn) => {
      if (turn.id !== p.turnId) return turn;
      return {
        ...turn,
        assistantMessage: `${turn.assistantMessage ?? ""}${p.delta}`,
      };
    });
    return { ...detail, turns };
  }

  if (p.event === "turn_completed") {
    const turns = detail.turns.map((turn) => {
      if (turn.id !== p.turnId) return turn;
      return {
        ...turn,
        status: p.status,
        endedAt: p.endedAt,
        assistantMessage: p.assistantMessage ?? turn.assistantMessage,
        usage: p.usage ?? turn.usage,
        error: p.error ?? null,
      };
    });
    return { ...detail, status: p.status, updatedAt: p.endedAt, turns };
  }

  return detail;
}

export function applyEventToSessionList(
  list: SessionSummary[],
  event: DaemonEvent
): SessionSummary[] {
  const p = event.payload;
  const sortList = (items: SessionSummary[]) =>
    [...items].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
    );

  if (p.event === "session_created") {
    if (list.some((s) => s.id === p.session.id)) return list;
    return sortList([p.session, ...list]);
  }
  if (p.event === "session_updated") {
    const summary: SessionSummary = {
      id: p.session.id,
      title: p.session.title,
      workspacePath: p.session.workspacePath,
      projectId: p.session.projectId,
      profileId: p.session.profileId,
      loopPlugin: p.session.loopPlugin,
      status: p.session.status,
      pinned: p.session.pinned,
      archived: p.session.archived,
      avatarColor: p.session.avatarColor,
      avatarShape: p.session.avatarShape,
      queueCount: p.session.queuedMessages.length,
      updatedAt: p.session.updatedAt,
      turnCount: p.session.turns.length,
    };
    const rest = list.filter((s) => s.id !== summary.id);
    return sortList([summary, ...rest]);
  }
  if (p.event === "session_deleted") {
    return list.filter((s) => s.id !== p.sessionId);
  }
  if (p.event === "turn_started") {
    return list.map((s) =>
      s.id === p.sessionId
        ? { ...s, status: "running", updatedAt: event.timestamp }
        : s
    );
  }
  if (p.event === "turn_completed") {
    return list.map((s) =>
      s.id === p.sessionId ? { ...s, status: p.status, updatedAt: p.endedAt } : s
    );
  }
  if (p.event === "approval_requested" || p.event === "input_requested") {
    return list.map((s) =>
      s.id === p.sessionId ? { ...s, status: "waiting_approval" } : s
    );
  }
  return list;
}
