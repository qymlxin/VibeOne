import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  Activity,
  ArrowRight,
  AtSign,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  GitBranch,
  Globe,
  HelpCircle,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import {
  APPROVAL_POLICY_OPTIONS,
  ApprovalPolicyIcon,
  getApprovalPolicyMeta,
  resolveApprovalPolicy,
} from "@/lib/approval-policy";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import {
  AnnotateDuotoneIcon,
  EngineMarkIcon,
  SlashActionIcon,
} from "@/components/ui/modern-icons";
import { SessionAvatar } from "@/components/ui/session-avatar";
import {
  createInlinePillDom,
  serializeInlineEditor,
  type InlinePillSpec,
} from "@/features/chat/inline-pills";
import { GroupMemberModelPicker } from "@/features/spaces/GroupMemberModelPicker";
import type { DaemonClient } from "@/lib/daemon";
import { modelsForProfile } from "@/lib/models";
import { chooseWorkspaceFolder } from "@/lib/native";
import type {
  AgentProfile,
  AttachmentMeta,
  McpServerInfo,
  QueuedMessage,
  RuntimeConfig,
  SessionStatus,
  SessionSummary,
  SkillInfo,
  SpaceAgent,
  WebAnnotationItem,
  WorkspaceTreeEntry,
} from "@/lib/types";

interface ComposerContextChip {
  id: string;
  kind: "folder" | "git" | "browser" | "terminal";
  label: string;
  detail?: string;
  promptBlock: string;
}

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
  /** 群组模式：传入后左下角切换为「一体化连体三栏群成员模型配置器」 */
  groupModelConfig?: {
    members: SpaceAgent[];
    ownerAgentId?: string | null;
    sessions: SessionSummary[];
    onUpdateMemberModel: (
      agent: SpaceAgent,
      profileId: string,
      model: string
    ) => Promise<void>;
  };
  externalDraftText?: string;
  onConsumeExternalDraft?: () => void;
  webAnnotations?: WebAnnotationItem[];
  onRemoveWebAnnotation?: (id: number) => void;
  onClearWebAnnotations?: () => void;
  heroMode?: boolean;
  /** 自定义输入框占位引导语（如群组模式提示默认负责人与 @ 成员） */
  placeholder?: string;
  onSend: (text: string, attachments: AttachmentMeta[]) => Promise<void>;
  onCancel: () => Promise<void>;
  onQueueAction: (
    action: "pause" | "resume" | "remove" | "clear",
    messageId?: string
  ) => Promise<void>;
  onOpenPanelTab: (tabKind: string) => void;
}

const BUILTIN_SLASH_COMMANDS = [
  { id: "plan", label: "plan", desc: "先梳理实现步骤与计划清单，确认后再动手" },
  { id: "init", label: "init", desc: "分析当前项目并生成或更新 AGENTS.md 规范" },
  { id: "files", label: "files", desc: "打开右侧工作区文件浏览器", panel: true },
  { id: "changes", label: "changes", desc: "查看当前 Git 分支与代码差异", panel: true },
  { id: "terminal", label: "terminal", desc: "打开当前项目目录的交互式终端", panel: true },
  { id: "browser", label: "browser", desc: "打开内置网页预览与圈选批注", panel: true },
  { id: "artifacts", label: "artifacts", desc: "查看本会话已保存的代码与文本产物", panel: true },
  { id: "runs", label: "runs", desc: "查看本会话的工具调用与执行明细", panel: true },
  { id: "ask", label: "ask", desc: "发起结构化补充信息表单" },
];

function SlashCommandIcon({ id }: { id: string }) {
  const cls = "h-4 w-4 shrink-0 text-muted-foreground";
  switch (id) {
    case "plan":
    case "init":
      return (
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-600 dark:bg-violet-500/18 dark:text-violet-300">
          <SlashActionIcon id={id} className="h-3.5 w-3.5" />
        </span>
      );
    case "files":
      return <Folder className={cls} strokeWidth={1.75} />;
    case "changes":
      return <GitBranch className={cls} strokeWidth={1.75} />;
    case "terminal":
      return <TerminalIcon className={cls} strokeWidth={1.75} />;
    case "browser":
      return <Globe className={cls} strokeWidth={1.75} />;
    case "artifacts":
      return <Bookmark className={cls} strokeWidth={1.75} />;
    case "runs":
      return <Activity className={cls} strokeWidth={1.75} />;
    case "ask":
      return <HelpCircle className={cls} strokeWidth={1.75} />;
    default:
      return (
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-600 dark:bg-violet-500/18 dark:text-violet-300">
          <SlashActionIcon id={id} className="h-3.5 w-3.5" />
        </span>
      );
  }
}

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
  groupModelConfig,
  externalDraftText,
  onConsumeExternalDraft,
  webAnnotations = [],
  onRemoveWebAnnotation,
  onClearWebAnnotations,
  heroMode = false,
  placeholder,
  onSend,
  onCancel,
  onQueueAction,
  onOpenPanelTab,
}: ComposerProps) {
  const [hasEditorContent, setHasEditorContent] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [contextChips, setContextChips] = useState<ComposerContextChip[]>([]);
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

  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const isComposingRef = useRef(false);
  const activeTriggerLenRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isBusy = status === "running" || status === "waiting_approval";

  const syncEditorState = () => {
    const el = editorRef.current;
    if (!el) {
      setHasEditorContent(false);
      return;
    }
    // 清除浏览器在清空 contenteditable 后残留的孤立 <br>
    if (
      el.childNodes.length === 1 &&
      el.firstChild?.nodeName === "BR" &&
      !el.textContent?.trim()
    ) {
      el.innerHTML = "";
    }
    const serialized = serializeInlineEditor(el);
    setHasEditorContent(serialized.length > 0);
  };

  const rememberCaretRange = () => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  };

  const getActiveOrSavedRange = (): Range | null => {
    const el = editorRef.current;
    if (!el) return null;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      return sel.getRangeAt(0);
    }
    if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
      return savedRangeRef.current.cloneRange();
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    return range;
  };

  const insertPlainTextAtCaret = (value: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const range = getActiveOrSavedRange();
    if (!range) return;
    range.deleteContents();
    const textNode = document.createTextNode(value);
    range.insertNode(textNode);
    const nextRange = document.createRange();
    nextRange.setStartAfter(textNode);
    nextRange.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(nextRange);
    savedRangeRef.current = nextRange.cloneRange();
    syncEditorState();
  };

  /** 在当前光标位置嵌入一个原子行内高亮引用小块（与前后文字自然组成顺序） */
  const insertInlinePill = (spec: InlinePillSpec, replaceTriggerLen = 0) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const range = getActiveOrSavedRange();
    if (!range) return;

    if (
      replaceTriggerLen > 0 &&
      range.startContainer.nodeType === Node.TEXT_NODE
    ) {
      const startOffset = Math.max(0, range.startOffset - replaceTriggerLen);
      range.setStart(range.startContainer, startOffset);
      range.deleteContents();
    }

    const pillEl = createInlinePillDom(spec, () => {
      syncEditorState();
      editorRef.current?.focus();
    });
    const trailingSpace = document.createTextNode("\u00A0");
    range.insertNode(trailingSpace);
    range.insertNode(pillEl);

    const nextRange = document.createRange();
    nextRange.setStartAfter(trailingSpace);
    nextRange.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(nextRange);
    savedRangeRef.current = nextRange.cloneRange();
    activeTriggerLenRef.current = 0;
    syncEditorState();
  };

  useEffect(() => {
    if (!externalDraftText) return;
    const trimmed = externalDraftText.trim();
    // 外部传入 `@成员名` 点名时，直接把高亮小块插在当前光标所在文字流里
    if (trimmed.startsWith("@")) {
      const targetName = trimmed.slice(1).trim();
      const matched = spaceAgents.find(
        (a) => a.name === targetName || (a.isMaster && targetName === "Leader")
      );
      if (matched) {
        const displayName = matched.isMaster ? "Leader" : matched.name;
        insertInlinePill({
          kind: "agent",
          label: `@${displayName}`,
          promptValue: `@${matched.name}`,
          detail: matched.isMaster ? "项目总控" : matched.role || "协作成员",
          avatarColor: matched.avatarColor,
        });
        onConsumeExternalDraft?.();
        return;
      }
    }
    insertPlainTextAtCaret(externalDraftText);
    onConsumeExternalDraft?.();
  }, [externalDraftText, onConsumeExternalDraft, spaceAgents]);

  const detectInlineTrigger = () => {
    if (isComposingRef.current) return;
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
      setPickerMode(null);
      activeTriggerLenRef.current = 0;
      return;
    }
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) {
      setPickerMode(null);
      activeTriggerLenRef.current = 0;
      return;
    }
    const before = (node.textContent ?? "").slice(0, sel.anchorOffset);
    const match = before.match(/(?:^|[\s\u00A0])([@/])([^\s\u00A0]*)$/);
    if (!match) {
      setPickerMode(null);
      activeTriggerLenRef.current = 0;
      return;
    }
    const symbol = match[1] as "@" | "/";
    const query = match[2] ?? "";
    activeTriggerLenRef.current = symbol.length + query.length;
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

  const atAgentOptions = spaceAgents
    .filter((a) =>
      `${a.name} ${a.role}`.toLowerCase().includes(pickerQuery.toLowerCase())
    )
    .map((a) => ({
      kind: "agent" as const,
      key: `agent-${a.id}`,
      value: `@${a.name} `,
      title: a.isMaster ? "Leader" : a.name,
      desc: a.isMaster ? "项目总控" : a.role || "协作成员",
      agent: a,
    }));

  const atFileOptions = refFiles.slice(0, 12).map((f) => {
    const parts = f.path.split("/");
    const name = parts.pop() || f.path;
    const parent = parts.join("/");
    return {
      kind: f.isDir ? ("dir" as const) : ("file" as const),
      key: `file-${f.path}`,
      value: `@${f.path} `,
      title: name,
      fullPath: f.path,
      desc: parent || (f.isDir ? "工作区目录" : "工作区根目录"),
    };
  });

  const atToolOptions = [
    {
      kind: "tool" as const,
      key: "tool-browser",
      panelKind: "browser",
      value: "",
      title: "内置浏览器",
      desc: "打开网页预览并圈选页面元素直接对话",
    },
    {
      kind: "tool" as const,
      key: "tool-changes",
      panelKind: "changes",
      value: "",
      title: "Git 变更",
      desc: "查看当前分支修改与代码差异",
    },
  ].filter(
    (t) =>
      !pickerQuery.trim() ||
      `${t.title} ${t.desc}`.toLowerCase().includes(pickerQuery.toLowerCase())
  );

  const atOptions = [...atAgentOptions, ...atFileOptions, ...atToolOptions];

  const allSlashOptions = [
    ...BUILTIN_SLASH_COMMANDS.filter((c) =>
      `${c.label} ${c.desc}`.toLowerCase().includes(pickerQuery.toLowerCase())
    ).map((c) => ({
      kind: "command" as const,
      id: c.id,
      title: c.label,
      desc: c.desc,
      hasArrow: Boolean(c.panel),
      source: "常用操作",
    })),
    ...skills
      .filter((s) =>
        `${s.name} ${s.description} ${s.source}`.toLowerCase().includes(pickerQuery.toLowerCase())
      )
      .map((s) => ({
        kind: "skill" as const,
        id: s.id,
        title: `prompts:${s.name}`,
        desc: s.description || "本地已安装技能",
        hasArrow: false,
        source:
          s.source === "codex"
            ? "Codex"
            : s.source === "claude"
              ? "Claude"
              : s.source === "workspace"
                ? "项目"
                : "全局",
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
        hasArrow: false,
        source: m.source === "codex" ? "Codex MCP" : "Claude MCP",
      })),
  ];

  const slashOptions = allSlashOptions
    .filter((item) => slashCategory === "all" || item.kind === slashCategory)
    .slice(0, 24);

  const applySelection = (idx: number) => {
    const replaceLen = activeTriggerLenRef.current;

    if (pickerMode === "@") {
      const opt = atOptions[idx];
      if (!opt) return;
      setPickerMode(null);

      if (opt.kind === "tool") {
        const el = editorRef.current;
        const range = getActiveOrSavedRange();
        if (el && range && replaceLen > 0 && range.startContainer.nodeType === Node.TEXT_NODE) {
          const sOff = Math.max(0, range.startOffset - replaceLen);
          range.setStart(range.startContainer, sOff);
          range.deleteContents();
          syncEditorState();
        }
        activeTriggerLenRef.current = 0;
        onOpenPanelTab(opt.panelKind);
        editorRef.current?.focus();
        return;
      }
      if (opt.kind === "agent") {
        insertInlinePill(
          {
            kind: "agent",
            label: `@${opt.title}`,
            promptValue: `@${opt.agent.name}`,
            detail: opt.desc,
            avatarColor: opt.agent.avatarColor,
          },
          replaceLen
        );
        return;
      }
      if (opt.kind === "dir") {
        insertInlinePill(
          {
            kind: "folder",
            label: opt.title,
            promptValue: `@${opt.fullPath}`,
            detail: opt.fullPath,
          },
          replaceLen
        );
        return;
      }
      insertInlinePill(
        {
          kind: "file",
          label: opt.title,
          promptValue: `@${opt.fullPath}`,
          detail: opt.fullPath,
        },
        replaceLen
      );
    } else if (pickerMode === "/") {
      const opt = slashOptions[idx];
      if (!opt) return;
      setPickerMode(null);

      if (opt.kind === "command") {
        if (opt.id === "ask") {
          insertInlinePill(
            {
              kind: "command",
              label: "/ask",
              promptValue: "ask: 确认运行参数",
              detail: "发起结构化补充信息表单",
            },
            replaceLen
          );
        } else if (opt.id === "plan") {
          insertInlinePill(
            {
              kind: "command",
              label: "/plan",
              promptValue: "/plan",
              detail: "先梳理实现步骤与计划清单，确认后再动手",
            },
            replaceLen
          );
        } else if (opt.id === "init") {
          insertInlinePill(
            {
              kind: "command",
              label: "/init",
              promptValue: "/init",
              detail: "分析当前项目并生成或更新 AGENTS.md 规范",
            },
            replaceLen
          );
        } else {
          const range = getActiveOrSavedRange();
          if (range && replaceLen > 0 && range.startContainer.nodeType === Node.TEXT_NODE) {
            const sOff = Math.max(0, range.startOffset - replaceLen);
            range.setStart(range.startContainer, sOff);
            range.deleteContents();
            syncEditorState();
          }
          activeTriggerLenRef.current = 0;
          onOpenPanelTab(opt.id);
          editorRef.current?.focus();
        }
      } else if (opt.kind === "mcp") {
        insertInlinePill(
          {
            kind: "mcp",
            label: `/${opt.title}`,
            promptValue: `/${opt.title}`,
            detail: opt.desc,
          },
          replaceLen
        );
      } else {
        const skillName = opt.title.replace(/^prompts:/, "");
        insertInlinePill(
          {
            kind: "skill",
            label: `/${skillName}`,
            promptValue: `/${skillName}`,
            detail: opt.desc,
          },
          replaceLen
        );
      }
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

  const pushContextChip = (chip: ComposerContextChip) => {
    setContextChips((prev) => {
      const next = prev.filter((item) => item.id !== chip.id);
      return [...next, chip];
    });
    window.setTimeout(() => editorRef.current?.focus(), 20);
  };

  const attachFolderContext = async () => {
    const chosen = await chooseWorkspaceFolder();
    const targetPath = chosen || workspacePath;
    if (!targetPath) return;
    const base = targetPath.split("/").filter(Boolean).pop() || targetPath;
    pushContextChip({
      id: `folder:${targetPath}`,
      kind: "folder",
      label: base,
      detail: targetPath,
      promptBlock: `[目录上下文] ${targetPath}`,
    });
  };

  const attachGitDiffContext = async () => {
    if (!workspacePath) return;
    try {
      const git = await client.workspaceGit(workspacePath);
      if (!git.isRepo || git.changes.length === 0) {
        pushContextChip({
          id: "git:clean",
          kind: "git",
          label: `Git · ${git.branch || "工作区干净"}`,
          detail: "当前无未提交变更",
          promptBlock: `[Git 上下文] 分支：${git.branch || "HEAD"}，当前工作区无未提交变更。`,
        });
        return;
      }
      const list = git.changes
        .slice(0, 15)
        .map((c) => `- ${c.status} ${c.path} (+${c.additions}/-${c.deletions})`)
        .join("\n");
      const totalAdd = git.changes.reduce((sum, c) => sum + c.additions, 0);
      const totalDel = git.changes.reduce((sum, c) => sum + c.deletions, 0);
      pushContextChip({
        id: "git:diff",
        kind: "git",
        label: `变更 · ${git.changes.length} 个文件`,
        detail: `${git.branch || "HEAD"} (+${totalAdd} -${totalDel})`,
        promptBlock: `[Git 变更上下文 · 分支 ${git.branch || "HEAD"}]\n${list}`,
      });
    } catch {
      pushContextChip({
        id: "git:path",
        kind: "git",
        label: "当前 Git 变更",
        detail: workspacePath,
        promptBlock: `[Git 变更上下文] 请检查工作区 ${workspacePath} 的当前未提交改动。`,
      });
    }
  };

  const attachBrowserContext = () => {
    const currentUrl =
      window.localStorage.getItem("vibeone.browser.lastUrl") ||
      (webAnnotations[0]?.url ?? "");
    if (currentUrl) {
      let shortLabel = currentUrl;
      try {
        const u = new URL(currentUrl);
        shortLabel = `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
      } catch {
        // 保持原始字符串
      }
      pushContextChip({
        id: `browser:${currentUrl}`,
        kind: "browser",
        label: shortLabel.slice(0, 28),
        detail: currentUrl,
        promptBlock: `[当前网页上下文] URL: ${currentUrl}`,
      });
    } else {
      onOpenPanelTab("browser");
      pushContextChip({
        id: "browser:active",
        kind: "browser",
        label: "内置浏览器页面",
        detail: "已关联当前内置浏览器预览页",
        promptBlock: "[当前网页上下文] 请参考当前内置浏览器正在预览的页面内容。",
      });
    }
  };

  const attachTerminalContext = () => {
    const dirName = workspacePath.split("/").filter(Boolean).pop() || workspacePath || "终端";
    pushContextChip({
      id: `terminal:${workspacePath}`,
      kind: "terminal",
      label: `终端 · ${dirName}`,
      detail: workspacePath,
      promptBlock: `[终端上下文] 当前项目终端目录：${workspacePath}`,
    });
  };

  const handleSubmit = async () => {
    const trimmed = serializeInlineEditor(editorRef.current);
    if (
      (!trimmed &&
        attachments.length === 0 &&
        webAnnotations.length === 0 &&
        contextChips.length === 0) ||
      sending
    ) {
      return;
    }
    setSending(true);
    setPickerMode(null);
    try {
      const sentAtts = [...attachments];
      const prefixBlocks: string[] = [];
      if (contextChips.length > 0) {
        prefixBlocks.push(contextChips.map((c) => c.promptBlock).join("\n"));
      }
      if (webAnnotations.length > 0) {
        const lines = webAnnotations.map(
          (ann, i) =>
            `${i + 1}. [${ann.label}${ann.selector ? ` · ${ann.selector}` : ""}]（页面：${ann.url}${ann.xPercent != null && ann.yPercent != null ? `，位置 ${Math.round(ann.xPercent)}%, ${Math.round(ann.yPercent)}%` : ""}）：${ann.note || "请重点检查该区域"}`
        );
        prefixBlocks.push(`【网页可视化批注（共 ${webAnnotations.length} 条）】\n${lines.join("\n")}`);
        onClearWebAnnotations?.();
      }
      const prefix = prefixBlocks.join("\n\n");
      const finalContent = prefix ? (trimmed ? `${prefix}\n\n${trimmed}` : prefix) : trimmed;
      if (editorRef.current) {
        editorRef.current.innerHTML = "";
      }
      savedRangeRef.current = null;
      activeTriggerLenRef.current = 0;
      setHasEditorContent(false);
      setAttachments([]);
      setContextChips([]);
      await onSend(finalContent, sentAtts);
    } finally {
      setSending(false);
      editorRef.current?.focus();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isComposingRef.current || e.nativeEvent.isComposing) return;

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

    // Backspace 一键整块删除紧贴光标左侧的行内高亮小块（或最开头删除块级上下文芯片）
    if (e.key === "Backspace") {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (el && sel && sel.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (range.startContainer.nodeType === Node.TEXT_NODE) {
          const textNode = range.startContainer;
          const prev = textNode.previousSibling;
          const prevIsPill =
            prev &&
            prev.nodeType === Node.ELEMENT_NODE &&
            (prev as HTMLElement).classList.contains("vibe-inline-pill");
          if (range.startOffset === 0 && prevIsPill) {
            e.preventDefault();
            (prev as HTMLElement).remove();
            syncEditorState();
            return;
          }
          if (
            range.startOffset === 1 &&
            prevIsPill &&
            /^[\s\u00A0]$/.test((textNode.textContent ?? "")[0] ?? "")
          ) {
            e.preventDefault();
            textNode.textContent = (textNode.textContent ?? "").slice(1);
            (prev as HTMLElement).remove();
            syncEditorState();
            return;
          }
        } else if (range.startContainer === el && range.startOffset > 0) {
          const prev = el.childNodes[range.startOffset - 1];
          if (
            prev &&
            prev.nodeType === Node.ELEMENT_NODE &&
            (prev as HTMLElement).classList.contains("vibe-inline-pill")
          ) {
            e.preventDefault();
            (prev as HTMLElement).remove();
            syncEditorState();
            return;
          }
        }
        if (!hasEditorContent && contextChips.length > 0) {
          e.preventDefault();
          setContextChips((prev) => prev.slice(0, -1));
          return;
        }
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (e.clipboardData?.files?.length) {
      e.preventDefault();
      void uploadFiles(e.clipboardData.files);
      return;
    }
    const plain = e.clipboardData?.getData("text/plain");
    if (plain) {
      e.preventDefault();
      insertPlainTextAtCaret(plain);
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
    (hasEditorContent ||
      attachments.length > 0 ||
      webAnnotations.length > 0 ||
      contextChips.length > 0) &&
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
    insertPlainTextAtCaret(hasEditorContent ? `\n${item.content}` : item.content);
    if (item.attachments?.length) {
      setAttachments((prev) => [...prev, ...item.attachments].slice(0, 5));
    }
    void onQueueAction("remove", item.id);
    window.setTimeout(() => editorRef.current?.focus(), 20);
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

        {/* ==================== 极简单列浮窗：/ Actions 与 @ Mentions（紧凑桌面比例 + 统一弹窗色系） ==================== */}
        {pickerMode && (
          <div
            data-composer-picker={pickerMode}
            className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-xl border border-border-strong bg-popover shadow-[var(--popover-shadow)]"
          >
            {pickerMode === "/" && (skills.length > 0 || mcpServers.length > 0) && (
              <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: "all", label: "全部" },
                      { id: "command", label: "操作" },
                      ...(skills.length > 0 ? [{ id: "skill" as const, label: `技能 (${skills.length})` }] : []),
                      ...(mcpServers.length > 0 ? [{ id: "mcp" as const, label: `MCP (${mcpServers.length})` }] : []),
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setSlashCategory(cat.id);
                        setPickerIndex(0);
                      }}
                      className={`rounded-lg px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                        slashCategory === cat.id
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setPickerMode(null)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                  aria-label="关闭菜单"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="max-h-[296px] overflow-y-auto p-1.5">
              {pickerMode === "@" ? (
                atOptions.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    未找到匹配的成员或工作区文件
                  </div>
                ) : (
                  <div className="space-y-1">
                    {atAgentOptions.length > 0 && (
                      <div>
                        <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground">
                          成员
                        </div>
                        {atAgentOptions.map((item) => {
                          const idx = atOptions.indexOf(item);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              onMouseEnter={() => setPickerIndex(idx)}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySelection(idx);
                              }}
                              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                                idx === pickerIndex
                                  ? "bg-accent text-foreground"
                                  : "text-foreground/90 hover:bg-accent/60"
                              }`}
                            >
                              <SessionAvatar
                                label={item.agent.name}
                                color={item.agent.avatarColor}
                                shape={item.agent.avatarShape}
                                size="xs"
                                variant="agent"
                                isMaster={item.agent.isMaster}
                                animated={false}
                                className="h-5 w-5"
                              />
                              <span className="shrink-0 font-medium text-foreground">
                                @{item.title}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                                {item.desc}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {atFileOptions.length > 0 && (
                      <div>
                        <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground">
                          工作区文件
                        </div>
                        {atFileOptions.map((item) => {
                          const idx = atOptions.indexOf(item);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              onMouseEnter={() => setPickerIndex(idx)}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySelection(idx);
                              }}
                              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] transition-colors cursor-pointer ${
                                idx === pickerIndex
                                  ? "bg-accent text-foreground"
                                  : "text-foreground/90 hover:bg-accent/60"
                              }`}
                            >
                              {item.kind === "dir" ? (
                                <Folder className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                              ) : (
                                <FileTypeIcon path={item.fullPath} size={15} />
                              )}
                              <span className="shrink-0 font-medium text-foreground">
                                {item.title}
                              </span>
                              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground">
                                {item.desc}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {atToolOptions.length > 0 && (
                      <div>
                        <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground">
                          工作台工具
                        </div>
                        {atToolOptions.map((item) => {
                          const idx = atOptions.indexOf(item);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              onMouseEnter={() => setPickerIndex(idx)}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySelection(idx);
                              }}
                              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                                idx === pickerIndex
                                  ? "bg-accent text-foreground"
                                  : "text-foreground/90 hover:bg-accent/60"
                              }`}
                            >
                              {item.panelKind === "browser" ? (
                                <Globe className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                              ) : (
                                <GitBranch className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                              )}
                              <span className="shrink-0 font-medium text-foreground">
                                {item.title}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                                {item.desc}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )
              ) : slashOptions.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  未找到匹配的操作、技能或 MCP 工具
                </div>
              ) : (
                <div className="space-y-0.5">
                  {slashOptions.map((item, idx) => (
                    <button
                      key={`${item.kind}-${item.id}`}
                      type="button"
                      onMouseEnter={() => setPickerIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySelection(idx);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                        idx === pickerIndex
                          ? "bg-accent text-foreground"
                          : "text-foreground/90 hover:bg-accent/60"
                      }`}
                    >
                      {item.kind === "mcp" ? (
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-600 dark:bg-violet-500/18 dark:text-violet-300">
                          <SlashActionIcon id="mcp" className="h-3.5 w-3.5" />
                        </span>
                      ) : item.kind === "skill" ? (
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-600 dark:bg-violet-500/18 dark:text-violet-300">
                          <SlashActionIcon id={item.title.replace(/^prompts:/, "")} className="h-3.5 w-3.5" />
                        </span>
                      ) : (
                        <SlashCommandIcon id={item.id} />
                      )}
                      <span className="shrink-0 font-medium text-foreground">
                        {item.title}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {item.desc}
                      </span>
                      {item.hasArrow ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                      ) : item.kind !== "command" ? (
                        <span className="shrink-0 text-[11px] text-muted-foreground/70">
                          {item.source}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== Antigravity 风格双层柔和圆角 4 态输入框 ==================== */}
        <div
          data-composer-shell
          className="rounded-[22px] border border-border bg-accent/55 p-1 transition-colors focus-within:border-foreground/30"
        >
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

            {/* 块级上下文芯片（文件夹/Git/网页/终端）+ 附件缩略图条 */}
            {(attachments.length > 0 || contextChips.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-3.5 py-2">
                {contextChips.map((chip) => (
                  <div
                    key={chip.id}
                    title={chip.detail || chip.label}
                    className="inline-flex h-[26px] max-w-[210px] items-center gap-1.5 rounded-lg border border-border-strong/75 bg-foreground/[0.045] pl-2 pr-1 text-[11.5px] font-medium text-foreground"
                  >
                    {chip.kind === "folder" ? (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : chip.kind === "git" ? (
                      <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : chip.kind === "browser" ? (
                      <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate leading-none">{chip.label}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setContextChips((prev) =>
                          prev.filter((item) => item.id !== chip.id)
                        );
                        editorRef.current?.focus();
                      }}
                      aria-label={`移除上下文 ${chip.label}`}
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-black/10 hover:text-destructive dark:hover:bg-white/15 cursor-pointer"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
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

            {/* 真正的行内混排高亮引用富文本编辑框（@成员 / @文件 / /技能 直接嵌在文字流里自由组合顺序） */}
            <div
              ref={editorRef}
              role="textbox"
              aria-multiline="true"
              aria-label="消息输入框"
              contentEditable
              suppressContentEditableWarning
              spellCheck={false}
              data-placeholder={
                placeholder ??
                (isBusy
                  ? "正在执行中，输入内容回车将自动加入排队…"
                  : "输入任何问题，@ 引用文件或成员，/ 呼出技能与命令")
              }
              onInput={() => {
                rememberCaretRange();
                syncEditorState();
                detectInlineTrigger();
              }}
              onKeyUp={rememberCaretRange}
              onMouseUp={rememberCaretRange}
              onBlur={rememberCaretRange}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
                rememberCaretRange();
                syncEditorState();
                detectInlineTrigger();
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              className={`vibe-inline-editor ${heroMode ? "min-h-[54px]" : "min-h-[46px]"} max-h-44 overflow-y-auto bg-transparent px-4 pt-3 pb-1.5 text-[14px] leading-[1.82] tracking-[0.006em] text-foreground`}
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
                      aria-label="添加上下文"
                      title="添加上下文（文件、引用 @、操作 /、浏览器）"
                      className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    sideOffset={6}
                    className="w-[184px] rounded-xl border border-border-strong bg-popover p-1 shadow-[var(--popover-shadow)]"
                  >
                    <div className="px-2 pb-1 pt-0.5 text-[10.5px] font-medium text-muted-foreground">
                      添加上下文
                    </div>
                    <DropdownMenuItem
                      disabled={uploading || attachments.length >= 5}
                      onClick={() => fileInputRef.current?.click()}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>文件与图片</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => void attachFolderContext()}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <Folder className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>文件夹目录</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        insertPlainTextAtCaret(hasEditorContent ? " @" : "@");
                        activeTriggerLenRef.current = 1;
                        setPickerMode("@");
                        setPickerQuery("");
                        setPickerIndex(0);
                      }}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <AtSign className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>引用文件 / 成员</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        insertPlainTextAtCaret(hasEditorContent ? " /" : "/");
                        activeTriggerLenRef.current = 1;
                        setPickerMode("/");
                        setPickerQuery("");
                        setSlashCategory("all");
                        setPickerIndex(0);
                      }}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <SlashActionIcon className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>操作与技能</span>
                    </DropdownMenuItem>
                    <div className="my-1 h-px bg-border/70" />
                    <DropdownMenuItem
                      onClick={() => void attachGitDiffContext()}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <GitBranch className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>当前 Git 变更</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={attachBrowserContext}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <Globe className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>当前网页上下文</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={attachTerminalContext}
                      className="gap-2 rounded-lg px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <TerminalIcon className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>当前终端上下文</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* 群组模式：一体化连体三栏群成员模型配置器；单 Agent 模式：彩色品牌引擎 + 模型选择 */}
                {groupModelConfig ? (
                  <GroupMemberModelPicker
                    client={client}
                    members={groupModelConfig.members}
                    ownerAgentId={groupModelConfig.ownerAgentId}
                    sessions={groupModelConfig.sessions}
                    profiles={profiles}
                    onUpdateMemberModel={groupModelConfig.onUpdateMemberModel}
                  />
                ) : (
                  <>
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
                            acpCommand={activeProfile?.acpCommand}
                            badge
                            badgeSize="sm"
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
                                sessionId &&
                                void client.patchSessionMeta(sessionId, { profileId: prof.id })
                              }
                              className="flex items-center justify-between gap-2"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <EngineMarkIcon
                                  loopPlugin={prof.loopPlugin}
                                  name={prof.name}
                                  acpCommand={prof.acpCommand}
                                  badge
                                  badgeSize="sm"
                                />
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
                            sessionId &&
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
                                  sessionId &&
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
                                if (sessionId) {
                                  void client.patchSessionMeta(sessionId, {
                                    model: customModelDraft.trim(),
                                  });
                                }
                                setCustomModelDraft("");
                              }
                            }}
                            placeholder="输入自定义模型 ID 回车应用…"
                            className="w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-foreground/50"
                          />
                        </div>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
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
