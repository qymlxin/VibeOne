import type {
  AppSnapshot,
  ApprovalDecision,
  DaemonConnection,
  DaemonEvent,
  PluginInfo,
  RuntimeConfig,
  SessionDetail,
  SessionSummary,
  Turn,
  Workspace,
  WorkspaceGitSummary,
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

  addWorkspace(path: string): Promise<Workspace> {
    return this.request<Workspace>("/v2/workspaces", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  }

  createSession(
    workspacePath: string,
    title?: string,
    loopPlugin?: string
  ): Promise<SessionDetail> {
    return this.request<SessionDetail>("/v2/sessions", {
      method: "POST",
      body: JSON.stringify({ workspacePath, title, loopPlugin }),
    });
  }

  getSession(id: string): Promise<SessionDetail> {
    return this.request<SessionDetail>(`/v2/sessions/${encodeURIComponent(id)}`);
  }

  deleteSession(id: string): Promise<void> {
    return this.request<void>(`/v2/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  sendMessage(sessionId: string, content: string): Promise<Turn> {
    return this.request<Turn>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ content }),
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

  cancelTurn(sessionId: string): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/v2/sessions/${encodeURIComponent(sessionId)}/cancel`,
      { method: "POST", body: JSON.stringify({}) }
    );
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

  installLocalPlugin(path: string): Promise<PluginInfo> {
    return this.request<PluginInfo>("/v2/plugins/install", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  }

  updateConfig(patch: Partial<RuntimeConfig>): Promise<RuntimeConfig> {
    return this.request<RuntimeConfig>("/v2/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  }

  workspaceFiles(path: string): Promise<WorkspaceTreeEntry[]> {
    return this.request<WorkspaceTreeEntry[]>(
      `/v2/workspace/files?path=${encodeURIComponent(path)}`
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
  ): Promise<{ path: string; totalLines: number; content: string }> {
    return this.request(
      `/v2/workspace/file?workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(path)}`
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

/** 将实时 DaemonEvent 增量合并到当前会话详情中。 */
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
          status: "running",
          startedAt: p.startedAt,
          endedAt: null,
          steps: [],
          assistantMessage: "",
          usage: null,
          error: null,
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
    const nextStatus =
      p.step.kind === "approval" && p.step.status === "pending"
        ? "waiting_approval"
        : detail.status === "waiting_approval" &&
            p.step.kind === "approval" &&
            p.step.status !== "pending"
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
  if (p.event === "session_created") {
    if (list.some((s) => s.id === p.session.id)) return list;
    return [p.session, ...list];
  }
  if (p.event === "session_updated") {
    const summary: SessionSummary = {
      id: p.session.id,
      title: p.session.title,
      workspacePath: p.session.workspacePath,
      loopPlugin: p.session.loopPlugin,
      status: p.session.status,
      updatedAt: p.session.updatedAt,
      turnCount: p.session.turns.length,
    };
    const rest = list.filter((s) => s.id !== summary.id);
    return [summary, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  if (p.event === "session_deleted") {
    return list.filter((s) => s.id !== p.sessionId);
  }
  if (p.event === "turn_started") {
    return list.map((s) =>
      s.id === p.sessionId ? { ...s, status: "running", updatedAt: event.timestamp } : s
    );
  }
  if (p.event === "turn_completed") {
    return list.map((s) =>
      s.id === p.sessionId ? { ...s, status: p.status, updatedAt: p.endedAt } : s
    );
  }
  if (p.event === "approval_requested") {
    return list.map((s) =>
      s.id === p.sessionId ? { ...s, status: "waiting_approval" } : s
    );
  }
  return list;
}
