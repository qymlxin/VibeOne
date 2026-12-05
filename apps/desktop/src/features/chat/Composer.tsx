import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowRight,
  AtSign,
  Check,
  ChevronDown,
  FileText,
  Folder,
  Image as ImageIcon,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Slash,
  Trash2,
  X,
} from "lucide-react";
import {
  APPROVAL_POLICY_OPTIONS,
  ApprovalPolicyIcon,
  getApprovalPolicyMeta,
  resolveApprovalPolicy,
} from "@/lib/approval-policy";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AnnotateDuotoneIcon,
  EngineMarkIcon,
  McpDuotoneIcon,
  SkillsDuotoneIcon,
} from "@/components/ui/modern-icons";
import { Textarea } from "@/components/ui/textarea";
import type { DaemonClient } from "@/lib/daemon";
import { modelsForProfile } from "@/lib/models";
import type {
  AgentProfile,
  AttachmentMeta,
  McpServerInfo,
  QueuedMessage,
  RuntimeConfig,
  SessionStatus,
  SkillInfo,
  SpaceAgent,
  WebAnnotationItem,
  WorkspaceTreeEntry,
} from "@/lib/types";

interface ComposerProps {
  client: DaemonClient;
  sessionId: string;
  workspacePath: string;
  status: SessionStatus;
  config: RuntimeConfig;
  profiles?: AgentProfile[];
  activeProfile?: AgentProfile | null;
  sessionModel?: string | null;
  queuedMessages: QueuedMessage[];
  queuePaused: boolean;
  spaceAgents: SpaceAgent[];
  externalDraftText?: string;
  onConsumeExternalDraft?: () => void;
  webAnnotations?: WebAnnotationItem[];
  onRemoveWebAnnotation?: (id: number) => void;
  onClearWebAnnotations?: () => void;
  heroMode?: boolean;
  onSend: (text: string, attachments: AttachmentMeta[]) => Promise<void>;
  onCancel: () => Promise<void>;
  onQueueAction: (
    action: "pause" | "resume" | "remove" | "clear",
    messageId?: string
  ) => Promise<void>;
  onOpenPanelTab: (tabKind: string) => void;
}

const BUILTIN_SLASH_COMMANDS = [
  { id: "files", label: "/files", desc: "打开右侧工作区文件浏览器" },
  { id: "changes", label: "/changes", desc: "查看当前 Git 分支与变更 Diff" },
  { id: "terminal", label: "/terminal", desc: "打开交互式 Rust 终端" },
  { id: "browser", label: "/browser", desc: "打开内置网页预览标签" },
  { id: "artifacts", label: "/artifacts", desc: "查看已保存的代码/文本产物" },
  { id: "runs", label: "/runs", desc: "查看本会话工具与执行明细记录" },
  { id: "ask", label: "/ask", desc: "插入结构化补充表单示例指令 (ask:)" },
];

export function Composer({
  client,
  sessionId,
  workspacePath,
  status,
  config,
  profiles = [],
  activeProfile,
  sessionModel,
  queuedMessages,
  queuePaused,
  spaceAgents,
  externalDraftText,
  onConsumeExternalDraft,
  webAnnotations = [],
  onRemoveWebAnnotation,
  onClearWebAnnotations,
  heroMode = false,
  onSend,
  onCancel,
  onQueueAction,
  onOpenPanelTab,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const [pickerMode, setPickerMode] = useState<"@" | "/" | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerIndex, setPickerIndex] = useState(0);
  const [slashCategory, setSlashCategory] = useState<"all" | "skill" | "mcp" | "command">("all");
  const [refFiles, setRefFiles] = useState<WorkspaceTreeEntry[]>([]);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([]);
  const [annotationsExpanded, setAnnotationsExpanded] = useState(false);
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [probedModels, setProbedModels] = useState<string[]>([]);
  const [probingModels, setProbingModels] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState("");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isBusy = status === "running" || status === "waiting_approval";

  useEffect(() => {
    if (externalDraftText) {
      setText((prev) => (prev ? `${prev}\n${externalDraftText}` : externalDraftText));
      onConsumeExternalDraft?.();
      textareaRef.current?.focus();
    }
  }, [externalDraftText, onConsumeExternalDraft]);

  const updatePickerTrigger = (val: string, caret: number) => {
    const before = val.slice(0, caret);
    const match = before.match(/(?:^|\s)([@/])([^\s]*)$/);
    if (!match) {
      setPickerMode(null);
      return;
    }
    const symbol = match[1] as "@" | "/";
    const query = match[2] ?? "";
    setPickerMode(symbol);
    setPickerQuery(query);
    setPickerIndex(0);
  };

  useEffect(() => {
    if (pickerMode !== "@" || !workspacePath) return;
    let stale = false;
    void client
      .workspaceReferences(workspacePath, pickerQuery)
      .then((list) => {
        if (!stale) setRefFiles(list);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [client, pickerMode, pickerQuery, workspacePath]);

  useEffect(() => {
    if (pickerMode !== "/" || !workspacePath) return;
    let stale = false;
    void client
      .workspaceCapabilities(workspacePath)
      .then((caps) => {
        if (!stale) {
          setSkills(caps.skills ?? []);
          setMcpServers(caps.mcpServers ?? []);
        }
      })
      .catch(() => {
        void client
          .workspaceSkills(workspacePath)
          .then((list) => {
            if (!stale) setSkills(list);
          })
          .catch(() => {});
      });
    return () => {
      stale = true;
    };
  }, [client, pickerMode, workspacePath]);

  const atOptions = [
    ...spaceAgents
      .filter((a) =>
        a.name.toLowerCase().includes(pickerQuery.toLowerCase())
      )
      .map((a) => ({
        kind: "agent" as const,
        value: `@${a.name} `,
        title: `@${a.name}`,
        desc: a.role,
        badge: a.isMaster ? "Leader" : "Agent",
      })),
    ...refFiles.map((f) => ({
      kind: f.isDir ? ("dir" as const) : ("file" as const),
      value: `@${f.path} `,
      title: f.path,
      desc: f.isDir ? "工作区目录" : "工作区文件",
      badge: f.isDir ? "目录" : "文件",
    })),
  ].slice(0, 14);

  const allSlashOptions = [
    ...skills
      .filter((s) =>
        `${s.name} ${s.description} ${s.source}`.toLowerCase().includes(pickerQuery.toLowerCase())
      )
      .map((s) => ({
        kind: "skill" as const,
        id: s.id,
        title: `/${s.name}`,
        desc: s.description || "本地已安装技能",
        source:
          s.source === "codex"
            ? "Codex Skill"
            : s.source === "claude"
              ? "Claude Skill"
              : s.source === "workspace"
                ? "项目 Skill"
                : "全局 Skill",
      })),
    ...mcpServers
      .filter((m) =>
        `${m.name} ${m.source} ${m.summary} ${m.transport}`.toLowerCase().includes(pickerQuery.toLowerCase())
      )
      .map((m) => ({
        kind: "mcp" as const,
        id: m.id,
        title: `mcp:${m.name}`,
        desc: m.summary || `${m.transport} MCP 工具服务`,
        source: m.source === "codex" ? "Codex MCP" : "Claude MCP",
      })),
    ...BUILTIN_SLASH_COMMANDS.filter((c) =>
      `${c.label} ${c.desc}`.toLowerCase().includes(pickerQuery.toLowerCase())
    ).map((c) => ({
      kind: "command" as const,
      id: c.id,
      title: c.label,
      desc: c.desc,
      source: "内置命令",
    })),
  ];

  const slashOptions = allSlashOptions
    .filter((item) => slashCategory === "all" || item.kind === slashCategory)
    .slice(0, 16);

  const applySelection = (idx: number) => {
    const caret = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret);
    const after = text.slice(caret);

    if (pickerMode === "@") {
      const opt = atOptions[idx];
      if (!opt) return;
      const replaced = before.replace(/([@])([^\s]*)$/, opt.value);
      setText(replaced + after);
      setPickerMode(null);
      textareaRef.current?.focus();
    } else if (pickerMode === "/") {
      const opt = slashOptions[idx];
      if (!opt) return;
      if (opt.kind === "command") {
        const cleaned = before.replace(/([/])([^\s]*)$/, "") + after;
        if (opt.id === "ask") {
          setText("ask: 确认运行参数");
        } else {
          setText(cleaned);
          onOpenPanelTab(opt.id);
        }
      } else if (opt.kind === "mcp") {
        const replaced = before.replace(
          /([/])([^\s]*)$/,
          `请调用 MCP 工具「${opt.title.replace(/^mcp:/, "")}」协助：`
        );
        setText(replaced + after);
      } else {
        const replaced = before.replace(
          /([/])([^\s]*)$/,
          `请使用技能「${opt.title.slice(1)}」完成：`
        );
        setText(replaced + after);
      }
      setPickerMode(null);
      textareaRef.current?.focus();
    }
  };

  const uploadFiles = async (files: FileList | File[]) => {
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, 5 - attachments.length)) {
        const kind: "image" | "text" | "resource" = file.type.startsWith("image/")
          ? "image"
          : file.type.startsWith("text/") ||
              /\.(md|ts|tsx|js|rs|json|toml|py|yaml|yml|css|html)$/i.test(file.name)
            ? "text"
            : "resource";
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
          reader.onerror = () => reject(new Error("读取文件失败"));
          reader.readAsDataURL(file);
        });
        const meta = await client.uploadAttachment(sessionId, {
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          kind,
          dataBase64,
        });
        setAttachments((prev) => [...prev, meta]);
      }
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0 && webAnnotations.length === 0) || sending) return;
    setSending(true);
    setPickerMode(null);
    try {
      const sentAtts = [...attachments];
      let finalContent = trimmed;
      if (webAnnotations.length > 0) {
        const lines = webAnnotations.map(
          (ann, i) =>
            `${i + 1}. [${ann.label}${ann.selector ? ` · ${ann.selector}` : ""}]（页面：${ann.url}${ann.xPercent != null && ann.yPercent != null ? `，位置 ${Math.round(ann.xPercent)}%, ${Math.round(ann.yPercent)}%` : ""}）：${ann.note || "请重点检查该区域"}`
        );
        const prefix = `【网页可视化批注（共 ${webAnnotations.length} 条）】\n${lines.join("\n")}`;
        finalContent = trimmed ? `${prefix}\n\n${trimmed}` : prefix;
        onClearWebAnnotations?.();
      }
      setText("");
      setAttachments([]);
      await onSend(finalContent, sentAtts);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (pickerMode) {
      const len = pickerMode === "@" ? atOptions.length : slashOptions.length;
      if (len > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        setPickerIndex((i) =>
          e.key === "ArrowDown" ? (i + 1) % len : (i - 1 + len) % len
        );
        return;
      }
      if (len > 0 && (e.key === "Enter" || e.key === "Tab")) {
        e.preventDefault();
        applySelection(pickerIndex);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setPickerMode(null);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData?.files?.length) {
      e.preventDefault();
      void uploadFiles(e.clipboardData.files);
    }
  };

  useEffect(() => {
    setProbedModels([]);
    setCustomModelDraft("");
  }, [activeProfile?.id]);

  const engineLabel =
    activeProfile?.name ||
    (config.modelApiKey.trim() ? "自定义引擎" : "内置演示引擎");
  const effectiveModel =
    sessionModel?.trim() ||
    activeProfile?.modelName?.trim() ||
    (config.modelApiKey.trim() ? config.modelName?.trim() : "") ||
    "";
  const modelOptions = modelsForProfile(activeProfile, probedModels);
  const workspaceName =
    workspacePath.split("/").filter(Boolean).pop() || workspacePath || "当前工作区";
  const canSubmit =
    (Boolean(text.trim()) || attachments.length > 0 || webAnnotations.length > 0) &&
    !sending;

  const handleProbeEngineModels = async () => {
    if (!activeProfile || probingModels) return;
    setProbingModels(true);
    try {
      const res = await client.probeProfile({
        loopPlugin: activeProfile.loopPlugin,
        baseUrl: activeProfile.baseUrl,
        apiKey: activeProfile.apiKey,
        modelName: activeProfile.modelName,
        acpCommand: activeProfile.acpCommand,
        acpArgs: activeProfile.acpArgs,
      });
      if (res.models && res.models.length > 0) {
        setProbedModels(res.models);
      }
    } finally {
      setProbingModels(false);
    }
  };

  const handleEditQueued = (item: QueuedMessage) => {
    setText((prev) => (prev.trim() ? `${prev}\n${item.content}` : item.content));
    if (item.attachments?.length) {
      setAttachments((prev) => [...prev, ...item.attachments].slice(0, 5));
    }
    void onQueueAction("remove", item.id);
    window.setTimeout(() => textareaRef.current?.focus(), 20);
  };

  const handleSendQueuedNow = async (item: QueuedMessage) => {
    await onQueueAction("remove", item.id);
    if (isBusy) {
      await onCancel();
    }
    await onSend(item.content, item.attachments ?? []);
  };

  return (
    <div className={heroMode ? "w-full" : "px-4 pb-3.5 pt-2 bg-background"}>
      <div className={`relative mx-auto ${heroMode ? "max-w-2xl" : "max-w-[740px]"} space-y-2`}>
        {/* ==================== 排队消息悬浮圆角卡片（对齐 Antigravity 排队态） ==================== */}
        {queuedMessages.length > 0 && (
          <div className="overflow-hidden rounded-[18px] border border-border bg-surface shadow-2xs">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-semibold text-foreground">排队消息</span>
                <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-semibold tabular-nums text-foreground">
                  {queuedMessages.length}
                </span>
                <span className="truncate text-[11.5px] text-muted-foreground">
                  {queuePaused ? "已暂停" : "当前任务完成后自动发送"}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void onQueueAction(queuePaused ? "resume" : "pause")}
                  title={queuePaused ? "继续自动发送队列" : "暂停自动发送队列"}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  {queuePaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                  <span>{queuePaused ? "继续" : "暂停"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQueueCollapsed((v) => !v)}
                  aria-label={queueCollapsed ? "展开排队消息" : "收起排队消息"}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${
                      queueCollapsed ? "-rotate-90" : ""
                    }`}
                  />
                </button>
              </div>
            </div>

            {!queueCollapsed && (
              <div className="space-y-1 border-t border-border/80 px-2.5 py-2">
                {queuedMessages.map((q) => {
                  const imgAtts = (q.attachments ?? []).filter((a) => a.kind === "image");
                  const otherCount = (q.attachments ?? []).length - imgAtts.length;
                  return (
                    <div
                      key={q.id}
                      className="group flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-accent/65"
                    >
                      {(q.attachments?.length ?? 0) > 0 && (
                        <div className="flex shrink-0 items-center gap-1">
                          {imgAtts.slice(0, 2).map((att) => (
                            <img
                              key={att.id}
                              src={client.attachmentUrl(sessionId, att.id)}
                              alt={att.name}
                              className="h-7 w-7 rounded-lg border border-border object-cover"
                            />
                          ))}
                          {imgAtts.length === 0 && otherCount > 0 && (
                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-background-subtle text-muted-foreground">
                              <FileText className="h-3.5 w-3.5" />
                            </span>
                          )}
                          {q.attachments.length > 2 && (
                            <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-lg border border-border bg-background-subtle px-1 text-[10px] font-semibold text-muted-foreground">
                              +{q.attachments.length - 2}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="min-w-0 flex-1 line-clamp-2 text-[12.5px] leading-snug text-foreground">
                        {q.content || "（附件消息）"}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => void handleSendQueuedNow(q)}
                          title="立即发送"
                          aria-label="立即发送排队消息"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditQueued(q)}
                          title="编辑回填到输入框"
                          aria-label="编辑排队消息"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onQueueAction("remove", q.id)}
                          title="删除排队消息"
                          aria-label="删除排队消息"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {pickerMode && (
          <div className="absolute bottom-full left-0 right-0 z-30 mb-2.5 overflow-hidden rounded-2xl border border-border bg-surface/98 shadow-2xl backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5">
                {pickerMode === "/" ? (
                  <>
                    {(
                      [
                        { id: "all", label: `全部 (${allSlashOptions.length})` },
                        { id: "skill", label: `Skills (${skills.length})` },
                        { id: "mcp", label: `MCP 工具 (${mcpServers.length})` },
                        { id: "command", label: "内置命令" },
                      ] as const
                    ).map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setSlashCategory(cat.id);
                          setPickerIndex(0);
                        }}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          slashCategory === cat.id
                            ? "bg-foreground text-background"
                            : "bg-surface-elevated text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </>
                ) : (
                  <span className="text-[11.5px] font-semibold text-foreground">
                    @ 引用成员 Agent 或工作区文件
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {pickerMode === "/" && (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    实时同步 Codex / Claude
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setPickerMode(null)}
                  className="rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                  aria-label="关闭抽屉"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto p-2.5">
              {pickerMode === "@" ? (
                atOptions.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    未找到匹配的 Agent 或工作区文件
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {atOptions.map((item, idx) => (
                      <button
                        key={`${item.kind}-${item.title}`}
                        type="button"
                        onClick={() => applySelection(idx)}
                        className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                          idx === pickerIndex
                            ? "border-primary/50 bg-[var(--selected)] shadow-2xs"
                            : "border-border/60 bg-background/40 hover:border-primary/30 hover:bg-surface-elevated"
                        }`}
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          {item.kind === "dir" ? (
                            <Folder className="h-3.5 w-3.5" />
                          ) : item.kind === "agent" ? (
                            <AtSign className="h-3.5 w-3.5" />
                          ) : (
                            <FileText className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate font-mono text-[11.5px] font-medium text-foreground">
                              {item.title}
                            </span>
                            <span className="shrink-0 rounded-md bg-accent px-1.5 py-0.5 text-[9.5px] text-muted-foreground">
                              {item.badge}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                            {item.desc}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : slashOptions.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  暂无匹配的命令、Skill 或 MCP 工具
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {slashOptions.map((item, idx) => (
                    <button
                      key={`${item.kind}-${item.id}`}
                      type="button"
                      onClick={() => applySelection(idx)}
                      className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                        idx === pickerIndex
                          ? "border-primary/50 bg-[var(--selected)] shadow-2xs"
                          : "border-border/60 bg-background/40 hover:border-primary/30 hover:bg-surface-elevated"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          item.kind === "mcp"
                            ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                            : item.kind === "skill"
                              ? "bg-amber-500/12 text-amber-600 dark:text-amber-400"
                              : "bg-primary/12 text-primary"
                        }`}
                      >
                        {item.kind === "mcp" ? (
                          <McpDuotoneIcon className="h-4 w-4" />
                        ) : item.kind === "skill" ? (
                          <SkillsDuotoneIcon className="h-4 w-4" />
                        ) : (
                          <Slash className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate font-mono text-[11.5px] font-semibold text-foreground">
                            {item.title}
                          </span>
                          <span className="shrink-0 rounded-md bg-accent px-1.5 py-0.5 text-[9.5px] font-medium text-muted-foreground">
                            {item.source}
                          </span>
                        </div>
                        <div className="mt-0.5 line-clamp-1 text-[10.5px] text-muted-foreground">
                          {item.desc}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== Antigravity 风格双层柔和圆角 4 态输入框 ==================== */}
        <div className="rounded-[22px] border border-border bg-accent/55 p-1 transition-colors focus-within:border-foreground/30">
          <div className="overflow-hidden rounded-[18px] border border-border/90 bg-surface shadow-2xs">
            {/* 网页可视化批注胶囊条（来自右侧内置浏览器「圈选批注」） */}
            {webAnnotations.length > 0 && (
              <div className="space-y-1.5 border-b border-border/70 px-3.5 pt-2.5 pb-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setAnnotationsExpanded((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-accent px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent/80 cursor-pointer"
                  >
                    <AnnotateDuotoneIcon className="h-3.5 w-3.5" />
                    <span>{webAnnotations.length} 条网页批注</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${annotationsExpanded ? "rotate-180" : ""}`}
                    />
                  </button>
                  {onClearWebAnnotations && (
                    <button
                      type="button"
                      onClick={onClearWebAnnotations}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-destructive cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      清空批注
                    </button>
                  )}
                </div>

                {annotationsExpanded && (
                  <div className="space-y-1">
                    {webAnnotations.map((ann, idx) => (
                      <div
                        key={ann.id}
                        className="flex items-start justify-between gap-2 rounded-xl bg-surface-elevated px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-[9.5px] font-bold text-background">
                            {idx + 1}
                          </span>
                          <span className="font-medium text-foreground">
                            {ann.label}
                          </span>
                          {ann.note && (
                            <span className="ml-1.5 text-muted-foreground">
                              — {ann.note}
                            </span>
                          )}
                        </div>
                        {onRemoveWebAnnotation && (
                          <button
                            type="button"
                            onClick={() => onRemoveWebAnnotation(ann.id)}
                            className="shrink-0 text-muted-foreground hover:text-destructive cursor-pointer"
                            aria-label="移除该条批注"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 顶部独立细分割线附件缩略图条（对齐 Antigravity 有输入含附件态） */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-3.5 py-2.5">
                {attachments.map((att) =>
                  att.kind === "image" ? (
                    <div
                      key={att.id}
                      className="relative h-11 w-11 shrink-0 rounded-xl border border-border bg-background-subtle"
                      title={att.name}
                    >
                      <img
                        src={client.attachmentUrl(sessionId, att.id)}
                        alt={att.name}
                        className="h-full w-full rounded-[11px] object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                        }
                        aria-label={`移除 ${att.name}`}
                        className="absolute -right-1.5 -top-1.5 inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-border bg-surface text-muted-foreground shadow-sm transition-colors hover:border-destructive hover:text-destructive cursor-pointer"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      key={att.id}
                      className="relative inline-flex h-9 max-w-[160px] items-center gap-1.5 rounded-xl border border-border bg-background-subtle px-2.5 text-[11.5px] text-foreground"
                      title={att.name}
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                        }
                        aria-label={`移除 ${att.name}`}
                        className="shrink-0 text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )
                )}
              </div>
            )}

            <Textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                updatePickerTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                isBusy
                  ? "正在执行中，输入内容回车将自动加入排队…"
                  : "输入任何问题，@ 引用文件或成员，/ 呼出技能与命令"
              }
              className={`${heroMode ? "min-h-[54px]" : "min-h-[44px]"} max-h-40 border-0 bg-transparent px-4 pt-3 pb-1 text-[13.5px] leading-relaxed shadow-none focus-visible:shadow-none placeholder:text-muted-foreground/65`}
            />

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                if (e.target.files?.length) {
                  void uploadFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />

            {/* 底栏：左（+ 快捷添加 + 引擎/模型选择器），右（审批策略 + 4 态圆钮：发送 / 停止） */}
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
              <div className="flex min-w-0 items-center gap-1">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="添加附件、引用或技能"
                      title="添加附件、引用 @ 或调用技能 /"
                      className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-52 rounded-xl">
                    <DropdownMenuItem
                      disabled={uploading || attachments.length >= 5}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                      上传文件或图片附件
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        const next = `${text}${text && !text.endsWith(" ") ? " " : ""}@`;
                        setText(next);
                        setPickerMode("@");
                        setPickerQuery("");
                        textareaRef.current?.focus();
                      }}
                    >
                      <AtSign className="h-3.5 w-3.5 text-muted-foreground" />
                      引用文件或成员 (@)
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        const next = `${text}${text && !text.endsWith(" ") ? " " : ""}/`;
                        setText(next);
                        setPickerMode("/");
                        setPickerQuery("");
                        textareaRef.current?.focus();
                      }}
                    >
                      <Slash className="h-3.5 w-3.5 text-muted-foreground" />
                      调用技能、MCP 与命令 (/)
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* 执行引擎选择 */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full px-2 text-[12px] font-medium text-foreground/90 transition-colors hover:bg-accent hover:text-foreground whitespace-nowrap cursor-pointer"
                      title={`切换执行引擎（当前：${engineLabel}）`}
                    >
                      <EngineMarkIcon
                        loopPlugin={activeProfile?.loopPlugin}
                        name={activeProfile?.name}
                        className="h-3.5 w-3.5"
                      />
                      <span className="max-w-[96px] truncate">{engineLabel}</span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-60 rounded-xl">
                    <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground">
                      执行引擎
                    </div>
                    {profiles.map((prof) => {
                      const selected = activeProfile?.id === prof.id;
                      return (
                        <DropdownMenuItem
                          key={prof.id}
                          onClick={() =>
                            void client.patchSessionMeta(sessionId, { profileId: prof.id })
                          }
                          className="flex items-center justify-between gap-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <EngineMarkIcon loopPlugin={prof.loopPlugin} name={prof.name} />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium">{prof.name}</div>
                              <div className="truncate font-mono text-[10px] text-muted-foreground">
                                {prof.modelName ||
                                  (prof.loopPlugin === "builtin.loop.acp"
                                    ? prof.acpCommand || "ACP"
                                    : "ReAct")}
                              </div>
                            </div>
                          </div>
                          {selected && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* 模型选择 */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex h-[30px] min-w-0 max-w-[160px] items-center gap-1 rounded-full px-2 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground whitespace-nowrap cursor-pointer"
                      title={`选择模型（当前：${effectiveModel || "默认模型"}）`}
                    >
                      <span className="truncate font-mono">
                        {effectiveModel || "默认模型"}
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-64 rounded-xl">
                    <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-muted-foreground">
                      <span>
                        模型列表
                        {activeProfile?.availableModels?.length
                          ? ` · 已同步 ${activeProfile.availableModels.length}`
                          : ""}
                      </span>
                      <button
                        type="button"
                        disabled={probingModels}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleProbeEngineModels();
                        }}
                        className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] text-foreground hover:bg-accent cursor-pointer disabled:opacity-50"
                        title="同步探测本机/远程可用模型"
                      >
                        <RefreshCw
                          className={`h-2.5 w-2.5 ${probingModels ? "animate-spin" : ""}`}
                        />
                        <span>同步</span>
                      </button>
                    </div>
                    <DropdownMenuItem
                      onClick={() =>
                        void client.patchSessionMeta(sessionId, { model: "" })
                      }
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate">
                        跟随引擎默认
                        {activeProfile?.modelName ? ` (${activeProfile.modelName})` : ""}
                      </span>
                      {!sessionModel?.trim() && (
                        <Check className="h-3.5 w-3.5 text-foreground shrink-0" />
                      )}
                    </DropdownMenuItem>
                    <div className="my-1 h-px bg-border" />
                    <div className="max-h-52 overflow-y-auto">
                      {modelOptions.map((m) => {
                        const selected =
                          sessionModel?.trim() === m ||
                          (!sessionModel?.trim() && activeProfile?.modelName === m);
                        return (
                          <DropdownMenuItem
                            key={m}
                            onClick={() =>
                              void client.patchSessionMeta(sessionId, { model: m })
                            }
                            className="flex items-center justify-between gap-2 font-mono text-[11.5px]"
                          >
                            <span className="truncate">{m}</span>
                            {selected && (
                              <Check className="h-3.5 w-3.5 text-foreground shrink-0" />
                            )}
                          </DropdownMenuItem>
                        );
                      })}
                    </div>
                    <div
                      className="mt-1 border-t border-border p-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        value={customModelDraft}
                        onChange={(e) => setCustomModelDraft(e.target.value)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter" && customModelDraft.trim()) {
                            e.preventDefault();
                            void client.patchSessionMeta(sessionId, {
                              model: customModelDraft.trim(),
                            });
                            setCustomModelDraft("");
                          }
                        }}
                        placeholder="输入自定义模型 ID 回车应用…"
                        className="w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-foreground/50"
                      />
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {/* 三档审批策略（请求批准 / 帮我批准 / 橙色完全访问权限） */}
                {(() => {
                  const activePolicy = resolveApprovalPolicy(config);
                  const activeMeta = getApprovalPolicyMeta(activePolicy);
                  const isDanger = Boolean(activeMeta.danger);
                  return (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          title={`当前工作区：${workspaceName}`}
                          className={`inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] transition-colors whitespace-nowrap cursor-pointer ${
                            isDanger
                              ? "text-orange-500 hover:bg-orange-500/10 dark:text-orange-400"
                              : "text-muted-foreground hover:bg-accent hover:text-foreground"
                          }`}
                        >
                          <ApprovalPolicyIcon
                            policy={activePolicy}
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          <span>{activeMeta.shortLabel}</span>
                          <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="w-[330px] rounded-2xl p-1.5 shadow-xl"
                      >
                        <div className="flex items-center justify-between px-2.5 pb-1.5 pt-1 text-[11.5px] text-muted-foreground">
                          <span>应如何批准操作？</span>
                        </div>
                        <div className="space-y-0.5">
                          {APPROVAL_POLICY_OPTIONS.map((opt) => {
                            const selected = activePolicy === opt.id;
                            const danger = Boolean(opt.danger);
                            return (
                              <DropdownMenuItem
                                key={opt.id}
                                onClick={() =>
                                  void client.updateConfig({
                                    approvalPolicy: opt.id,
                                    autoApproveRead: opt.id !== "request_approval",
                                  })
                                }
                                className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 cursor-pointer ${
                                  danger
                                    ? "text-orange-500 focus:bg-orange-500/10 focus:text-orange-500 dark:text-orange-400 dark:focus:text-orange-400"
                                    : ""
                                }`}
                              >
                                <ApprovalPolicyIcon
                                  policy={opt.id}
                                  className={`h-4 w-4 shrink-0 ${
                                    danger
                                      ? "text-orange-500 dark:text-orange-400"
                                      : "text-muted-foreground"
                                  }`}
                                />
                                <div className="min-w-0 flex-1">
                                  <div
                                    className={`text-[12.5px] font-medium leading-snug ${
                                      danger
                                        ? "text-orange-500 dark:text-orange-400"
                                        : "text-foreground"
                                    }`}
                                  >
                                    {opt.label}
                                  </div>
                                  <p
                                    className={`mt-0.5 text-[11px] leading-snug ${
                                      danger
                                        ? "text-orange-500/85 dark:text-orange-400/85"
                                        : "text-muted-foreground"
                                    }`}
                                  >
                                    {opt.description}
                                  </p>
                                </div>
                                {selected && (
                                  <Check
                                    className={`h-4 w-4 shrink-0 ${
                                      danger
                                        ? "text-orange-500 dark:text-orange-400"
                                        : "text-foreground"
                                    }`}
                                  />
                                )}
                              </DropdownMenuItem>
                            );
                          })}
                        </div>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  );
                })()}

                {/* 4 态动作圆钮：空闲无输入(灰) / 有输入(高对比黑或白) / 运行中(柔和圆底红方停止，有输入时并列显示入队箭头) */}
                {(!isBusy || canSubmit) && (
                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() => void handleSubmit()}
                    aria-label={isBusy ? "加入队列" : "发送消息"}
                    title={isBusy ? "加入排队队列 (Enter)" : "发送消息 (Enter)"}
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all ${
                      canSubmit
                        ? "bg-foreground text-background cursor-pointer hover:opacity-90 active:scale-95"
                        : "bg-accent text-muted-foreground/45 cursor-not-allowed"
                    }`}
                  >
                    <ArrowRight className="h-4 w-4 stroke-[2.2]" />
                  </button>
                )}

                {isBusy && (
                  <button
                    type="button"
                    onClick={() => void onCancel()}
                    aria-label="停止当前执行"
                    title="停止当前执行"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-accent transition-all hover:bg-destructive/15 active:scale-95 cursor-pointer"
                  >
                    <span className="h-2.5 w-2.5 rounded-[2.5px] bg-destructive" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
