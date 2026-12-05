import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  FileText,
  Folder,
  GitBranch,
  Image as ImageIcon,
  Pause,
  Play,
  Plus,
  Shield,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import type { DaemonClient } from "@/lib/daemon";
import type {
  AgentProfile,
  AttachmentMeta,
  QueuedMessage,
  RuntimeConfig,
  SessionStatus,
  SkillInfo,
  SpaceAgent,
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
  queuedMessages: QueuedMessage[];
  queuePaused: boolean;
  spaceAgents: SpaceAgent[];
  externalDraftText?: string;
  onConsumeExternalDraft?: () => void;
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
  queuedMessages,
  queuePaused,
  spaceAgents,
  externalDraftText,
  onConsumeExternalDraft,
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
  const [refFiles, setRefFiles] = useState<WorkspaceTreeEntry[]>([]);
  const [skills, setSkills] = useState<SkillInfo[]>([]);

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
      .workspaceSkills(workspacePath)
      .then((list) => {
        if (!stale) setSkills(list);
      })
      .catch(() => {});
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
      })),
    ...refFiles.map((f) => ({
      kind: f.isDir ? ("dir" as const) : ("file" as const),
      value: `@${f.path} `,
      title: f.path,
      desc: f.isDir ? "目录" : "文件",
    })),
  ].slice(0, 12);

  const slashOptions = [
    ...BUILTIN_SLASH_COMMANDS.filter((c) =>
      `${c.label} ${c.desc}`.toLowerCase().includes(pickerQuery.toLowerCase())
    ).map((c) => ({
      kind: "command" as const,
      id: c.id,
      title: c.label,
      desc: c.desc,
    })),
    ...skills
      .filter((s) =>
        `${s.name} ${s.description}`.toLowerCase().includes(pickerQuery.toLowerCase())
      )
      .map((s) => ({
        kind: "skill" as const,
        id: s.id,
        title: `/${s.name}`,
        desc: s.description,
      })),
  ].slice(0, 12);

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
    if ((!trimmed && attachments.length === 0) || sending) return;
    setSending(true);
    setPickerMode(null);
    try {
      const sentAtts = [...attachments];
      setText("");
      setAttachments([]);
      await onSend(trimmed, sentAtts);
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

  const modelLabel =
    activeProfile?.name ||
    (config.modelApiKey.trim() ? config.modelName || "自定义模型" : "内置演示引擎");
  const workspaceName =
    workspacePath.split("/").filter(Boolean).pop() || workspacePath || "当前工作区";
  const canSubmit = (Boolean(text.trim()) || attachments.length > 0) && !sending;

  return (
    <div className={heroMode ? "w-full" : "px-4 pb-3 pt-1.5 bg-background"}>
      <div className={`relative mx-auto ${heroMode ? "max-w-2xl" : "max-w-[740px]"} space-y-1.5`}>
        {queuedMessages.length > 0 && (
          <div className="rounded-xl border border-border bg-background-subtle px-3 py-2 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">
                排队队列 ({queuedMessages.length}){" "}
                {queuePaused ? "· 已暂停" : "· 当前轮次完成后自动发送"}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px]"
                  onClick={() =>
                    void onQueueAction(queuePaused ? "resume" : "pause")
                  }
                >
                  {queuePaused ? (
                    <>
                      <Play className="h-3 w-3" />
                      继续
                    </>
                  ) : (
                    <>
                      <Pause className="h-3 w-3" />
                      暂停
                    </>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px] text-destructive"
                  onClick={() => void onQueueAction("clear")}
                >
                  <Trash2 className="h-3 w-3" />
                  清空
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              {queuedMessages.map((q) => (
                <div
                  key={q.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-background-subtle px-2.5 py-1 text-[11px]"
                >
                  <span className="truncate text-muted-foreground">{q.content}</span>
                  <button
                    type="button"
                    onClick={() => void onQueueAction("remove", q.id)}
                    className="text-muted-foreground hover:text-destructive cursor-pointer"
                    aria-label="撤回排队消息"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {pickerMode &&
          ((pickerMode === "@" && atOptions.length > 0) ||
            (pickerMode === "/" && slashOptions.length > 0)) && (
            <div className="absolute bottom-full left-0 right-0 z-30 mb-2 max-h-60 overflow-y-auto rounded-xl border border-border bg-surface p-1.5 shadow-xl">
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {pickerMode === "@" ? "引用工作区文件或 Agent" : "命令与本地技能 (.agents/skills)"}
              </div>
              {pickerMode === "@"
                ? atOptions.map((item, idx) => (
                    <button
                      key={`${item.kind}-${item.title}`}
                      type="button"
                      onClick={() => applySelection(idx)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                        idx === pickerIndex
                          ? "bg-accent text-accent-foreground"
                          : "hover:bg-surface-elevated"
                      }`}
                    >
                      {item.kind === "dir" ? (
                        <Folder className="h-3.5 w-3.5 text-primary shrink-0" />
                      ) : item.kind === "agent" ? (
                        <AtSign className="h-3.5 w-3.5 text-primary shrink-0" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      )}
                      <span className="font-mono text-[11px] truncate">{item.title}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground truncate max-w-[160px]">
                        {item.desc}
                      </span>
                    </button>
                  ))
                : slashOptions.map((item, idx) => (
                    <button
                      key={`${item.kind}-${item.id}`}
                      type="button"
                      onClick={() => applySelection(idx)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                        idx === pickerIndex
                          ? "bg-accent text-accent-foreground"
                          : "hover:bg-surface-elevated"
                      }`}
                    >
                      {item.kind === "skill" ? (
                        <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                      ) : (
                        <Slash className="h-3.5 w-3.5 text-primary shrink-0" />
                      )}
                      <span className="font-mono text-[11px] font-medium shrink-0">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-muted-foreground truncate">
                        {item.desc}
                      </span>
                    </button>
                  ))}
            </div>
          )}

        {/* 重构前经典单层 Editorial Cobalt 聚焦光环输入卡片（紧凑高效版） */}
        <div className="rounded-xl border border-border bg-surface shadow-[var(--card-shadow)] transition-all focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background-subtle px-2 py-0.5 text-[11px]"
                >
                  {att.kind === "image" ? (
                    <ImageIcon className="h-3 w-3 text-primary" />
                  ) : (
                    <FileText className="h-3 w-3 text-primary" />
                  )}
                  <span className="max-w-[140px] truncate">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                    }
                    className="text-muted-foreground hover:text-destructive cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <Textarea
            ref={textareaRef}
            rows={2}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              updatePickerTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              isBusy
                ? "当前正在执行：新发送的消息将自动进入排队…"
                : "输入任务或问题，@ 引用上下文，/ 呼出命令与技能"
            }
            className={`${heroMode ? "min-h-[60px]" : "min-h-[42px]"} max-h-40 border-0 bg-transparent px-3 pt-2.5 pb-1 text-[13px] shadow-none focus-visible:shadow-none placeholder:text-muted-foreground/65`}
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

          {/* 紧凑单行工具栏：附件 / 权限策略 / @ / / / 工作区菜单 + 右侧档案切换与钴蓝发送键 */}
          <div className="flex items-center justify-between gap-1.5 px-2 pb-2 pt-0.5">
            <div className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
                disabled={uploading || attachments.length >= 5}
                onClick={() => fileInputRef.current?.click()}
                title="上传文件或图片附件"
                aria-label="上传附件"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
                      config.autoApproveRead
                        ? "text-amber-700 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/18"
                        : "text-foreground/80 hover:bg-accent"
                    }`}
                  >
                    {config.autoApproveRead ? (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{config.autoApproveRead ? "只读免审" : "严格审批"}</span>
                    <ChevronDown className="h-3 w-3 opacity-70" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuItem
                    onClick={() => void client.updateConfig({ autoApproveRead: true })}
                    className="flex items-start gap-2 py-2"
                  >
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 text-amber-600 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span>只读免审（推荐）</span>
                        {config.autoApproveRead && <Check className="h-3.5 w-3.5 text-emerald-500" />}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        读取与搜索自动放行，修改文件与终端命令需确认
                      </p>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => void client.updateConfig({ autoApproveRead: false })}
                    className="flex items-start gap-2 py-2"
                  >
                    <Shield className="mt-0.5 h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span>严格审批</span>
                        {!config.autoApproveRead && <Check className="h-3.5 w-3.5 text-emerald-500" />}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        每次工具调用均由人工确认后再执行
                      </p>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
                onClick={() => {
                  const next = `${text}${text && !text.endsWith(" ") ? " " : ""}@`;
                  setText(next);
                  setPickerMode("@");
                  setPickerQuery("");
                  textareaRef.current?.focus();
                }}
                title="引用文件或 Agent (@)"
                aria-label="引用文件"
              >
                <AtSign className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
                onClick={() => {
                  const next = `${text}${text && !text.endsWith(" ") ? " " : ""}/`;
                  setText(next);
                  setPickerMode("/");
                  setPickerQuery("");
                  textareaRef.current?.focus();
                }}
                title="命令与技能 (/)"
                aria-label="命令与技能"
              >
                <Slash className="h-3.5 w-3.5" />
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="hidden sm:inline-flex h-7 max-w-[160px] items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
                    title={workspacePath}
                  >
                    <Folder className="h-3 w-3 shrink-0" />
                    <span className="truncate">{workspaceName}</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <div className="px-2 py-1.5 text-[10.5px] font-mono text-muted-foreground truncate border-b border-border">
                    {workspacePath}
                  </div>
                  <DropdownMenuItem onClick={() => onOpenPanelTab("files")}>
                    <Folder className="h-3.5 w-3.5" />
                    打开工作区文件树
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onOpenPanelTab("changes")}>
                    <GitBranch className="h-3.5 w-3.5" />
                    查看 Git 变更 Diff
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onOpenPanelTab("terminal")}>
                    <TerminalIcon className="h-3.5 w-3.5" />
                    在工作区打开终端
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
                    title="切换 Agent 引擎或模型配置档案"
                  >
                    <span className="max-w-[125px] truncate">{modelLabel}</span>
                    <ChevronDown className="h-3 w-3 opacity-70" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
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
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium">{prof.name}</div>
                          <div className="truncate font-mono text-[10px] text-muted-foreground">
                            {prof.loopPlugin === "builtin.loop.acp"
                              ? prof.acpCommand || "ACP"
                              : prof.modelName || "ReAct"}
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>

              {isBusy && (
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-7 rounded-md px-2 text-[11.5px]"
                  onClick={() => void onCancel()}
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  停止
                </Button>
              )}

              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleSubmit()}
                aria-label={isBusy ? "加入队列" : "发送消息"}
                title={isBusy ? "加入队列" : "发送消息 (Enter)"}
                className={`flex h-7 w-7 items-center justify-center rounded-md transition-all ${
                  canSubmit
                    ? "bg-primary text-primary-foreground cursor-pointer hover:brightness-105 active:scale-95 shadow-2xs"
                    : "bg-accent text-muted-foreground/45 cursor-not-allowed"
                }`}
              >
                <ArrowUp className="h-3.5 w-3.5 stroke-[2.3]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
