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

export interface InputFieldSpec {
  name: string;
  title: string;
  description: string;
  fieldType: string;
  required: boolean;
  options: string[];
  multiple: boolean;
  secret: boolean;
}

export interface PlanItem {
  content: string;
  status: "pending" | "in_progress" | "completed" | string;
  priority?: string | null;
}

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
      kind: "assistant_message";
      id: string;
      content: string;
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
      kind: "input_request";
      id: string;
      title: string;
      description: string;
      fields: InputFieldSpec[];
      status: string;
      values?: Record<string, unknown> | null;
    }
  | {
      kind: "plan";
      id: string;
      planId: string;
      items: PlanItem[];
      markdown?: string | null;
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

export interface AttachmentMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: "image" | "text" | "resource";
  previewText?: string | null;
}

export interface QueuedMessage {
  id: string;
  content: string;
  attachments: AttachmentMeta[];
  createdAt: number;
}

export interface ArtifactRecord {
  id: string;
  sessionId: string;
  turnId?: string | null;
  title: string;
  path?: string | null;
  language: string;
  content: string;
  createdAt: number;
}

export interface Turn {
  id: string;
  sessionId: string;
  userMessage: string;
  attachments: AttachmentMeta[];
  status: SessionStatus;
  startedAt: number;
  endedAt?: number | null;
  steps: TrajectoryStep[];
  assistantMessage?: string | null;
  usage?: UsageStats | null;
  error?: string | null;
  changedFiles: WorkspaceGitDiffEntry[];
}

export interface Workspace {
  id: string;
  path: string;
  name: string;
  addedAt: number;
}

export interface Project {
  id: string;
  name: string;
  paths: string[];
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface SpaceAgent {
  id: string;
  projectId: string;
  name: string;
  role: string;
  avatarColor: string;
  avatarShape: string;
  profileId: string;
  model?: string | null;
  systemPrompt: string;
  sessionId?: string | null;
  isMaster?: boolean;
  teamId?: string | null;
}

export interface GroupMessage {
  id: string;
  senderKind: "user" | "agent" | "system";
  senderId: string;
  senderName: string;
  avatarColor: string;
  content: string;
  timestamp: number;
  sessionId?: string | null;
  turnId?: string | null;
}

export interface SpaceGroup {
  id: string;
  projectId: string;
  name: string;
  memberAgentIds: string[];
  /** 群负责人 Agent ID（未 @ 成员时默认路由给该负责人） */
  ownerAgentId?: string | null;
  masterAgentId?: string | null;
  masterSessionId?: string | null;
  messages: GroupMessage[];
  updatedAt: number;
}

export interface AgentProfile {
  id: string;
  name: string;
  loopPlugin: string;
  modelPlugin: string;
  baseUrl: string;
  apiKey: string;
  modelName: string;
  acpCommand: string;
  acpArgs: string[];
  systemPrompt: string;
  isBuiltin: boolean;
  /** 从本机 CLI（如 Codex / Claude Code）实时同步的真实可用模型列表 */
  availableModels?: string[];
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  summary: string;
  models: string[];
  raw?: unknown;
}

export interface SessionSummary {
  id: string;
  title: string;
  workspacePath: string;
  projectId?: string | null;
  profileId?: string | null;
  model?: string | null;
  loopPlugin: string;
  status: SessionStatus;
  pinned: boolean;
  archived: boolean;
  avatarColor: string;
  avatarShape: string;
  queueCount: number;
  updatedAt: number;
  turnCount: number;
}

export interface SessionDetail {
  id: string;
  title: string;
  workspacePath: string;
  projectId?: string | null;
  profileId?: string | null;
  model?: string | null;
  loopPlugin: string;
  status: SessionStatus;
  pinned: boolean;
  archived: boolean;
  avatarColor: string;
  avatarShape: string;
  queuedMessages: QueuedMessage[];
  queuePaused: boolean;
  artifacts: ArtifactRecord[];
  createdAt: number;
  updatedAt: number;
  turns: Turn[];
}

export type PluginKind = "builtin" | "stdio_rpc";
export type PluginCapability =
  | "agent_loop"
  | "agent_acp"
  | "agent_detector"
  | "model_provider"
  | "tool_provider"
  | "ui_panel";

export interface AgentAdapterSpec {
  adapterId: string;
  displayName: string;
  vendor: string;
  brandIcon: string;
  binaries: string[];
  versionArgs: string[];
  acpCommand: string;
  acpArgs: string[];
  authFiles: string[];
  authEnvVars: string[];
  skillsPaths: string[];
  defaultModels: string[];
  installHint: string;
}

export interface DetectedAgentInfo {
  pluginId: string;
  pluginName: string;
  source: string;
  adapterId: string;
  displayName: string;
  vendor: string;
  brandIcon: string;
  installed: boolean;
  binaryPath?: string | null;
  version?: string | null;
  authStatus: "authenticated" | "needs_login" | "not_installed" | string;
  authDetail?: string | null;
  acpCommand: string;
  acpArgs: string[];
  models: string[];
  skillsCount: number;
  installHint: string;
  enabled: boolean;
}

export interface AgentAdapterCatalogItem {
  pluginId: string;
  subdir: string;
  name: string;
  description: string;
  repoUrl: string;
  installed: boolean;
  adapter: AgentAdapterSpec;
}

export interface PluginPanelDecl {
  id: string;
  title: string;
  description: string;
  icon: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  kind: PluginKind;
  capabilities: PluginCapability[];
  enabled: boolean;
  entry?: string | null;
  appEntry?: string | null;
  permissions: string[];
  panels: PluginPanelDecl[];
  configSchema?: Record<string, unknown> | null;
  agentAdapter?: AgentAdapterSpec | null;
}

export interface PluginInfo {
  manifest: PluginManifest;
  source: string;
  status: string;
  error?: string | null;
  configValues: Record<string, unknown>;
  dirPath?: string | null;
}

export interface PluginInspectResult {
  path: string;
  manifest: PluginManifest;
  warnings: string[];
}

export type ApprovalPolicy = "request_approval" | "auto_approve" | "full_access";

export interface RuntimeConfig {
  activeLoopPlugin: string;
  activeModelPlugin: string;
  modelBaseUrl: string;
  modelApiKey: string;
  modelName: string;
  acpCommand: string;
  acpArgs: string[];
  autoApproveRead: boolean;
  approvalPolicy?: ApprovalPolicy;
  theme: string;
  accentColor: string;
  notificationsEnabled: boolean;
  defaultProfileId: string;
  onboardingCompleted?: boolean;
}

export interface RemoteConfig {
  enabled: boolean;
  host: string;
  port: number;
}

export interface PairedDevice {
  id: string;
  name: string;
  role: string;
  status: string;
  token: string;
  createdAt: number;
  lastSeenAt: number;
}

export interface RemoteStatus {
  config: RemoteConfig;
  listenUrl?: string | null;
  lanIps: string[];
  qrSvg?: string | null;
  pairingCode?: string | null;
  pairingExpiresAt?: number | null;
  devices: PairedDevice[];
}

export interface DiagnosticsReport {
  version: string;
  pid: number;
  dataDir: string;
  dbSizeBytes: number;
  workspaceCount: number;
  projectCount: number;
  sessionCount: number;
  pluginCount: number;
  recentEvents: DaemonEvent[];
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
  projects: Project[];
  spaceAgents: SpaceAgent[];
  spaceGroups: SpaceGroup[];
  profiles: AgentProfile[];
  sessions: SessionSummary[];
  plugins: PluginInfo[];
  config: RuntimeConfig;
  remote: RemoteStatus;
}

export interface WorkspaceTreeEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

export type FilePreviewType = "svg" | "html" | "markdown" | "image" | "code";

export interface WorkspacePreviewFile {
  path: string;
  absolutePath: string;
  previewType: FilePreviewType;
  mimeType: string;
  size: number;
  totalLines?: number;
  content: string;
  dataUrl?: string | null;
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

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  path: string;
  source: string;
}

export interface McpServerInfo {
  id: string;
  name: string;
  source: string;
  transport: string;
  summary: string;
  enabled: boolean;
}

export interface WorkspaceCapabilities {
  skills: SkillInfo[];
  mcpServers: McpServerInfo[];
  engineTools: string[];
}

export interface WebAnnotationItem {
  id: number;
  url: string;
  label: string;
  selector: string;
  note: string;
  xPercent?: number;
  yPercent?: number;
}

export type DaemonEventPayload =
  | { event: "workspace_added"; workspace: Workspace }
  | { event: "project_saved"; project: Project }
  | { event: "project_deleted"; projectId: string }
  | { event: "space_updated"; agents: SpaceAgent[]; groups: SpaceGroup[] }
  | { event: "group_message_added"; groupId: string; message: GroupMessage }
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
  | {
      event: "input_requested";
      sessionId: string;
      turnId: string;
      input: TrajectoryStep;
    }
  | {
      event: "input_resolved";
      sessionId: string;
      turnId: string;
      inputId: string;
      cancelled: boolean;
    }
  | { event: "plugin_changed"; plugin: PluginInfo }
  | { event: "profiles_updated"; profiles: AgentProfile[] }
  | { event: "config_changed"; config: RuntimeConfig }
  | { event: "remote_changed"; remote: RemoteStatus };

export interface DaemonEvent {
  seq: number;
  timestamp: number;
  payload: DaemonEventPayload;
}
