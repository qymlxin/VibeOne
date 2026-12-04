export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "error"
  | "cancelled";

export type StepStatus =
  | "running"
  | "completed"
  | "failed"
  | "waiting_approval"
  | "cancelled";

export type ToolCategory =
  | "read"
  | "search"
  | "command"
  | "edit"
  | "mcp"
  | "generic";

export type RiskLevel = "low" | "medium" | "high";

export type ApprovalStatus =
  | "pending"
  | "approved_once"
  | "approved_always"
  | "denied"
  | "cancelled";

export type ApprovalDecision = "approve_once" | "approve_always" | "deny";

export type TrajectoryStep =
  | {
      kind: "reasoning";
      id: string;
      title: string;
      content: string;
      durationMs: number;
      finished: boolean;
    }
  | {
      kind: "tool_call";
      id: string;
      toolName: string;
      category: ToolCategory;
      summary: string;
      input: unknown;
      output?: string | null;
      exitCode?: number | null;
      durationMs: number;
      status: StepStatus;
    }
  | {
      kind: "file_diff";
      id: string;
      path: string;
      additions: number;
      deletions: number;
      diff: string;
      status: StepStatus;
    }
  | {
      kind: "approval";
      id: string;
      title: string;
      description: string;
      commandOrTarget: string;
      riskLevel: RiskLevel;
      status: ApprovalStatus;
      decision?: ApprovalDecision | null;
    }
  | {
      kind: "notice";
      id: string;
      level: string;
      message: string;
    };

export interface UsageStats {
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
}

export interface Turn {
  id: string;
  sessionId: string;
  userMessage: string;
  status: SessionStatus;
  startedAt: number;
  endedAt?: number | null;
  steps: TrajectoryStep[];
  assistantMessage?: string | null;
  usage?: UsageStats | null;
  error?: string | null;
}

export interface Workspace {
  id: string;
  path: string;
  name: string;
  addedAt: number;
}

export interface SessionSummary {
  id: string;
  title: string;
  workspacePath: string;
  loopPlugin: string;
  status: SessionStatus;
  updatedAt: number;
  turnCount: number;
}

export interface SessionDetail {
  id: string;
  title: string;
  workspacePath: string;
  loopPlugin: string;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  turns: Turn[];
}

export type PluginKind = "builtin" | "stdio_rpc";
export type PluginCapability =
  | "agent_loop"
  | "agent_acp"
  | "model_provider"
  | "tool_provider"
  | "ui_panel";

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  kind: PluginKind;
  capabilities: PluginCapability[];
  enabled: boolean;
  entry?: string | null;
  configSchema?: Record<string, unknown> | null;
}

export interface PluginInfo {
  manifest: PluginManifest;
  source: string;
  status: string;
  error?: string | null;
}

export interface RuntimeConfig {
  activeLoopPlugin: string;
  activeModelPlugin: string;
  modelBaseUrl: string;
  modelApiKey: string;
  modelName: string;
  acpCommand: string;
  acpArgs: string[];
  autoApproveRead: boolean;
  theme: string;
}

export interface DaemonConnection {
  url: string;
  wsUrl: string;
  token: string;
  pid: number;
  version: string;
  dataDir: string;
}

export interface AppSnapshot {
  version: string;
  dataDir: string;
  workspaces: Workspace[];
  sessions: SessionSummary[];
  plugins: PluginInfo[];
  config: RuntimeConfig;
}

export interface WorkspaceTreeEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

export interface WorkspaceGitDiffEntry {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  diff: string;
}

export interface WorkspaceGitSummary {
  isRepo: boolean;
  branch: string;
  dirty: boolean;
  changes: WorkspaceGitDiffEntry[];
}

export type DaemonEventPayload =
  | { event: "workspace_added"; workspace: Workspace }
  | { event: "session_created"; session: SessionSummary }
  | { event: "session_updated"; session: SessionDetail }
  | { event: "session_deleted"; sessionId: string }
  | {
      event: "turn_started";
      sessionId: string;
      turnId: string;
      userMessage: string;
      startedAt: number;
    }
  | {
      event: "step_upserted";
      sessionId: string;
      turnId: string;
      step: TrajectoryStep;
    }
  | {
      event: "assistant_delta";
      sessionId: string;
      turnId: string;
      delta: string;
    }
  | {
      event: "turn_completed";
      sessionId: string;
      turnId: string;
      status: SessionStatus;
      assistantMessage?: string | null;
      usage?: UsageStats | null;
      error?: string | null;
      endedAt: number;
    }
  | {
      event: "approval_requested";
      sessionId: string;
      turnId: string;
      approval: TrajectoryStep;
    }
  | {
      event: "approval_resolved";
      sessionId: string;
      turnId: string;
      approvalId: string;
      decision: ApprovalDecision;
    }
  | { event: "plugin_changed"; plugin: PluginInfo }
  | { event: "config_changed"; config: RuntimeConfig };

export interface DaemonEvent {
  seq: number;
  timestamp: number;
  payload: DaemonEventPayload;
}
