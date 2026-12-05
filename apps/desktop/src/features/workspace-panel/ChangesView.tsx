import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  GitBranch,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Rows2,
  Save,
  Search,
  Send,
  Trash2,
  WrapText,
  X,
} from "lucide-react";
import { CodeEditor } from "@/components/ui/code-editor";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import {
  PierrePatchView,
  Virtualizer,
  type DiffLineAnnotation,
} from "@/components/ui/pierre-code";
import type { DaemonClient } from "@/lib/daemon";
import type {
  WorkspaceGitDiffEntry,
  WorkspaceGitSummary,
  WorkspaceTreeEntry,
} from "@/lib/types";

interface InlineReviewComment {
  id: string;
  filePath: string;
  line: number;
  side: "additions" | "deletions";
  body: string;
}

type DiffAnnotationPayload =
  | { kind: "saved"; comment: InlineReviewComment }
  | { kind: "composer"; filePath: string; line: number; side: "additions" | "deletions" };

function splitFilePath(fullPath: string): { name: string; dir: string } {
  const idx = fullPath.lastIndexOf("/");
  if (idx < 0) return { name: fullPath, dir: "" };
  return { name: fullPath.slice(idx + 1), dir: fullPath.slice(0, idx) };
}

function gitStatusGlyph(status: string): { text: string; cls: string } {
  if (status === "??" || status === "A") {
    return { text: "+", cls: "border-emerald-500/70 text-emerald-600 dark:text-emerald-400" };
  }
  if (status === "D") {
    return { text: "−", cls: "border-rose-500/70 text-rose-600 dark:text-rose-400" };
  }
  if (status === "R") {
    return { text: "R", cls: "border-amber-500/70 text-amber-600 dark:text-amber-400" };
  }
  return { text: "M", cls: "border-primary/60 text-primary" };
}

function flattenWorkspaceFiles(entries: WorkspaceTreeEntry[]): WorkspaceTreeEntry[] {
  return entries.filter((node) => !node.isDir);
}

function DiffFileSection({
  entry,
  diffStyle,
  wrapLines,
  selected,
  open,
  comments,
  composingAt,
  draftComment,
  onDraftChange,
  onStartComment,
  onCancelComment,
  onSubmitComment,
  onDeleteComment,
  onToggle,
  onSelect,
  onSwitchToEdit,
  onRevertFile,
}: {
  entry: WorkspaceGitDiffEntry;
  diffStyle: "unified" | "split";
  wrapLines: boolean;
  selected: boolean;
  open: boolean;
  comments: InlineReviewComment[];
  composingAt: { filePath: string; line: number; side: "additions" | "deletions" } | null;
  draftComment: string;
  onDraftChange: (v: string) => void;
  onStartComment: (filePath: string, line: number, side: "additions" | "deletions") => void;
  onCancelComment: () => void;
  onSubmitComment: () => void;
  onDeleteComment: (id: string) => void;
  onToggle: () => void;
  onSelect: () => void;
  onSwitchToEdit: (path: string) => void;
  onRevertFile: (path: string) => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const { name, dir } = splitFilePath(entry.path);
  const hasDiff = Boolean(entry.diff && entry.diff.trim());

  useEffect(() => {
    if (selected) {
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selected]);

  const annotations = useMemo<DiffLineAnnotation<DiffAnnotationPayload>[]>(() => {
    const list: DiffLineAnnotation<DiffAnnotationPayload>[] = comments
      .filter((c) => c.filePath === entry.path)
      .map((c) => ({
        side: c.side,
        lineNumber: c.line,
        metadata: { kind: "saved", comment: c },
      }));
    if (composingAt && composingAt.filePath === entry.path) {
      list.push({
        side: composingAt.side,
        lineNumber: composingAt.line,
        metadata: {
          kind: "composer",
          filePath: composingAt.filePath,
          line: composingAt.line,
          side: composingAt.side,
        },
      });
    }
    return list;
  }, [comments, composingAt, entry.path]);

  const renderAnnotation = useCallback(
    (ann: DiffLineAnnotation<DiffAnnotationPayload>) => {
      const data = ann.metadata;
      if (!data) return null;
      if (data.kind === "saved") {
        return (
          <div className="my-1.5 mx-3 max-w-[560px] overflow-hidden rounded-xl border border-border-strong bg-popover text-foreground shadow-sm font-sans">
            <div className="flex items-center justify-between border-b border-border bg-background-subtle/80 px-2.5 py-1 text-[11px] text-muted-foreground">
              <span className="font-mono">
                {name} : L{data.comment.line} · 审阅批注
              </span>
              <button
                type="button"
                onClick={() => onDeleteComment(data.comment.id)}
                className="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
              >
                删除
              </button>
            </div>
            <div className="whitespace-pre-wrap px-3 py-2 text-[12px] leading-relaxed">
              {data.comment.body}
            </div>
          </div>
        );
      }

      return (
        <div className="my-1.5 mx-3 max-w-[560px] overflow-hidden rounded-xl border border-border-strong bg-popover text-foreground shadow-[var(--popover-shadow)] font-sans">
          <div className="flex items-center justify-between border-b border-border bg-background-subtle/80 px-2.5 py-1 text-[11px] text-muted-foreground">
            <span className="font-mono">
              添加批注 · {name} : L{data.line}
            </span>
            <span>⌘↵ 提交</span>
          </div>
          <div className="p-2.5">
            <textarea
              autoFocus
              rows={2}
              value={draftComment}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  onSubmitComment();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onCancelComment();
                }
              }}
              placeholder="写下修改建议（将精确携带文件路径与行号发送给 Agent）…"
              className="w-full resize-none bg-transparent text-[12px] leading-relaxed text-foreground placeholder:text-muted-foreground outline-none"
            />
          </div>
          <div className="flex items-center justify-between border-t border-border bg-background-subtle/60 px-2.5 py-1.5">
            <span className="text-[10.5px] text-muted-foreground">
              提交后可批量发给 Agent 修改
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onCancelComment}
                className="rounded-lg border border-border bg-surface px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!draftComment.trim()}
                onClick={onSubmitComment}
                className="rounded-lg bg-foreground px-2.5 py-0.5 text-[11px] font-medium text-background hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                添加批注
              </button>
            </div>
          </div>
        </div>
      );
    },
    [draftComment, name, onCancelComment, onDeleteComment, onDraftChange, onSubmitComment]
  );

  return (
    <article
      ref={cardRef}
      className="min-w-0 border-b border-border bg-background last:border-b-0"
    >
      {/* 极简粘性文件头（Codex + Antigravity 风格） */}
      <div className="sticky top-0 z-10 flex h-9 items-center justify-between gap-2 border-b border-border bg-background-subtle/95 px-3 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => {
            onToggle();
            onSelect();
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <FileTypeIcon path={entry.path} size={14} />
          <span className="truncate font-mono text-[12px] font-semibold text-foreground">
            {name}
          </span>
          {dir && (
            <span className="hidden sm:inline min-w-0 truncate font-mono text-[11px] text-muted-foreground/75">
              {dir}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <span className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
            {entry.additions > 0 && (
              <span className="text-emerald-600 dark:text-emerald-400">
                +{entry.additions}
              </span>
            )}
            {entry.deletions > 0 && (
              <span className="text-rose-600 dark:text-rose-400">
                −{entry.deletions}
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={() => onSwitchToEdit(entry.path)}
            className="rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            title="切入源码编辑该文件"
          >
            编辑
          </button>
          <button
            type="button"
            onClick={() => onRevertFile(entry.path)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-destructive cursor-pointer"
            title="撤销此文件未提交更改"
            aria-label={`撤销 ${name}`}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>

      {open && (
        <div className="bg-background">
          {hasDiff ? (
            <PierrePatchView<DiffAnnotationPayload>
              patch={entry.diff}
              path={entry.path}
              diffStyle={diffStyle}
              overflow={wrapLines ? "wrap" : "scroll"}
              collapsed={false}
              disableFileHeader
              enableLineComments
              lineAnnotations={annotations}
              renderAnnotation={renderAnnotation}
              onAddLineComment={(line, side) => onStartComment(entry.path, line, side)}
            />
          ) : (
            <div className="flex items-center justify-between px-4 py-3 text-[12px] text-muted-foreground">
              <span>暂无文本差异内容（可能为二进制文件、仅权限变更或空文件）</span>
              <button
                type="button"
                onClick={() => onSwitchToEdit(entry.path)}
                className="rounded-md border border-border px-2 py-0.5 text-[11px] hover:bg-accent hover:text-foreground cursor-pointer"
              >
                查看源码
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * 新一代 Codex × Antigravity 融合代码审阅与可编辑工作台：
 * - 单文件 Diff 审阅 / 全部更改连续流 / CodeMirror 6 同文件无缝源码编辑
 * - 行级 `+` 内联批注 → 一键汇总发送给 Agent 修改
 * - 右侧可折叠双分区文件树（所有更改 / 已更改的文件 / 所有文件）
 * - 支持按轮次筛选、撤销单文件、外部 IDE（Cursor / VS Code / Finder）一键打开
 */
export function ChangesView({
  client,
  workspacePath,
  git,
  workspaceFiles = [],
  overrideChanges,
  lastTurnFiles = [],
  title = "所有更改",
  focusPath,
  onRefreshGit,
  onInsertReviewPrompt,
  onNotify,
}: {
  client?: DaemonClient;
  workspacePath?: string | null;
  git: WorkspaceGitSummary | null;
  workspaceFiles?: WorkspaceTreeEntry[];
  overrideChanges?: WorkspaceGitDiffEntry[];
  lastTurnFiles?: string[];
  title?: string;
  focusPath?: string | null;
  onRefreshGit?: () => void;
  onInsertReviewPrompt?: (text: string) => void;
  onNotify?: (msg: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(640);
  const [diffStyle, setDiffStyle] = useState<"unified" | "split">("unified");
  const [wrapLines, setWrapLines] = useState(true);
  const [scope, setScope] = useState<"all" | "last_turn">("all");
  const [mode, setMode] = useState<"diff" | "edit">("diff");
  const [activePath, setActivePath] = useState<string | "__all__">(
    focusPath || "__all__"
  );
  const [treeFilter, setTreeFilter] = useState("");
  const [showTree, setShowTree] = useState(false);
  const [userToggledTree, setUserToggledTree] = useState(false);
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  // CodeMirror 6 编辑状态
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editorSource, setEditorSource] = useState("");
  const [savedSource, setSavedSource] = useState("");
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  // Antigravity 风格行级内联批注
  const [comments, setComments] = useState<InlineReviewComment[]>([]);
  const [composingAt, setComposingAt] = useState<{
    filePath: string;
    line: number;
    side: "additions" | "deletions";
  } | null>(null);
  const [draftComment, setDraftComment] = useState("");

  // 监测面板宽度：宽屏自动展示右侧 Codex 双分区文件树，窄屏自动折叠留出 100% 代码宽度
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) {
        setContainerWidth(w);
        if (!userToggledTree) {
          setShowTree(w >= 620);
        }
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [userToggledTree]);

  const allChanges = useMemo(
    () => overrideChanges ?? git?.changes ?? [],
    [overrideChanges, git]
  );

  const lastTurnSet = useMemo(() => new Set(lastTurnFiles), [lastTurnFiles]);

  const scopedChanges = useMemo(() => {
    if (scope === "last_turn" && lastTurnSet.size > 0) {
      const matched = allChanges.filter(
        (c) =>
          lastTurnSet.has(c.path) ||
          lastTurnFiles.some((p) => c.path.endsWith(p) || p.endsWith(c.path))
      );
      return matched.length > 0 ? matched : allChanges;
    }
    return allChanges;
  }, [allChanges, scope, lastTurnSet, lastTurnFiles]);

  const flatAllFiles = useMemo(
    () => flattenWorkspaceFiles(workspaceFiles),
    [workspaceFiles]
  );

  const filteredChanged = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q) return scopedChanges;
    return scopedChanges.filter((c) => c.path.toLowerCase().includes(q));
  }, [scopedChanges, treeFilter]);

  const filteredAllFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    const base = flatAllFiles.slice(0, 260);
    if (!q) return base;
    return base.filter((f) => f.path.toLowerCase().includes(q));
  }, [flatAllFiles, treeFilter]);

  useEffect(() => {
    if (focusPath) {
      setActivePath(focusPath);
      setMode("diff");
      setCollapsedMap((prev) => ({ ...prev, [focusPath]: false }));
    }
  }, [focusPath]);

  // 加载源码到 CodeMirror 6 编辑器
  const loadFileForEdit = useCallback(
    async (filePath: string) => {
      if (!client || !workspacePath) return;
      setEditingPath(filePath);
      setActivePath(filePath);
      setMode("edit");
      setEditorLoading(true);
      setEditorError(null);
      try {
        const res = await client.workspaceFileContent(workspacePath, filePath);
        const raw = res.rawContent ?? res.content.replace(/^\d+: /gm, "");
        setEditorSource(raw);
        setSavedSource(raw);
      } catch (err) {
        setEditorError(err instanceof Error ? err.message : "读取文件失败");
      } finally {
        setEditorLoading(false);
      }
    },
    [client, workspacePath]
  );

  const isDirty = mode === "edit" && editingPath !== null && editorSource !== savedSource;

  const handleSaveFile = useCallback(async () => {
    if (!client || !workspacePath || !editingPath || !isDirty || saving) return;
    setSaving(true);
    try {
      await client.writeWorkspaceFile(workspacePath, editingPath, editorSource);
      setSavedSource(editorSource);
      setSavedToast(true);
      window.setTimeout(() => setSavedToast(false), 1600);
      onRefreshGit?.();
      onNotify?.(`已保存 ${splitFilePath(editingPath).name}`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "保存文件失败");
    } finally {
      setSaving(false);
    }
  }, [client, workspacePath, editingPath, isDirty, saving, editorSource, onRefreshGit, onNotify]);

  const handleRevertFile = useCallback(
    async (targetPath: string) => {
      if (!client || !workspacePath) return;
      try {
        await client.revertWorkspaceGitFiles(workspacePath, [targetPath]);
        onRefreshGit?.();
        onNotify?.(`已撤销 ${splitFilePath(targetPath).name} 的未提交更改`);
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : "撤销更改失败");
      }
    },
    [client, workspacePath, onRefreshGit, onNotify]
  );

  const handleOpenExternal = useCallback(
    async (app: "cursor" | "vscode" | "finder" | "default") => {
      if (!client || !workspacePath) return;
      const target = activePath === "__all__" ? undefined : activePath;
      try {
        await client.openWorkspaceExternal(workspacePath, target, app);
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : "无法启动外部应用");
      }
    },
    [client, workspacePath, activePath, onNotify]
  );

  const submitComment = useCallback(() => {
    if (!composingAt || !draftComment.trim()) return;
    setComments((prev) => [
      ...prev,
      {
        id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        filePath: composingAt.filePath,
        line: composingAt.line,
        side: composingAt.side,
        body: draftComment.trim(),
      },
    ]);
    setComposingAt(null);
    setDraftComment("");
  }, [composingAt, draftComment]);

  const handleSendAllCommentsToAgent = useCallback(() => {
    if (comments.length === 0) return;
    const lines = comments.map(
      (c, idx) => `${idx + 1}. [${c.filePath}:L${c.line}] ${c.body}`
    );
    const prompt = `请根据以下 ${comments.length} 条代码审阅批注进行修改：\n${lines.join("\n")}`;
    onInsertReviewPrompt?.(prompt);
    setComments([]);
    onNotify?.(`已将 ${comments.length} 条行内批注填入对话输入框`);
  }, [comments, onInsertReviewPrompt, onNotify]);

  const totalAdditions = scopedChanges.reduce((sum, c) => sum + c.additions, 0);
  const totalDeletions = scopedChanges.reduce((sum, c) => sum + c.deletions, 0);
  const canSplit = containerWidth >= 640;
  const effectiveDiffStyle = canSplit ? diffStyle : "unified";

  const visibleDiffEntries = useMemo(() => {
    if (activePath === "__all__") return scopedChanges;
    const exact = scopedChanges.find((c) => c.path === activePath);
    return exact ? [exact] : scopedChanges;
  }, [activePath, scopedChanges]);

  const currentBreadcrumb =
    activePath === "__all__"
      ? { dir: git?.branch || "", name: title }
      : splitFilePath(activePath);

  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 min-w-0 flex-col bg-background overflow-hidden"
    >
      {/* 极简单行高定工具栏（融合 Codex 面包屑/轮次胶囊/差异编辑切换/打开IDE + Antigravity 审阅控件） */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {activePath === "__all__" ? (
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <FileTypeIcon path={activePath} size={14} />
          )}
          {activePath !== "__all__" && (
            <div className="flex min-w-0 items-center gap-1 font-mono text-[12px]">
              {currentBreadcrumb.dir && (
                <span className="hidden md:inline truncate text-muted-foreground/80">
                  {currentBreadcrumb.dir.split("/").slice(-1)[0]} /
                </span>
              )}
              <span className="truncate font-semibold text-foreground">
                {currentBreadcrumb.name}
              </span>
            </div>
          )}

          {/* 范围筛选胶囊（可切换「所有更改 / 上一轮」，单文件态点 × 切入源码编辑） */}
          {mode === "diff" && (
            <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border-strong bg-background-subtle pl-2 pr-1.5 text-[11px] font-medium text-foreground">
              <button
                type="button"
                onClick={() =>
                  setScope((prev) =>
                    prev === "all" && lastTurnFiles.length > 0 ? "last_turn" : "all"
                  )
                }
                className="inline-flex items-center gap-0.5 cursor-pointer"
                title={
                  lastTurnFiles.length > 0
                    ? "点击切换「所有更改 / 上一轮改动」"
                    : "当前显示工作区全部未提交更改"
                }
              >
                <span>{scope === "last_turn" ? "上一轮" : title}</span>
                {lastTurnFiles.length > 0 && <ChevronDown className="h-3 w-3 text-muted-foreground" />}
              </button>
              {activePath !== "__all__" && (
                <button
                  type="button"
                  onClick={() => void loadFileForEdit(activePath)}
                  title="退出差异视图并切入源码编辑"
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </span>
          )}

          {mode === "diff" && scopedChanges.length > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">+{totalAdditions}</span>
              <span className="text-rose-600 dark:text-rose-400">−{totalDeletions}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* 差异 / 编辑 瞬间互切分段 */}
          <div className="inline-flex h-7 items-center rounded-lg border border-border bg-background-subtle p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setMode("diff")}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer ${
                mode === "diff"
                  ? "bg-surface text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              差异
            </button>
            <button
              type="button"
              onClick={() => {
                const target =
                  activePath !== "__all__"
                    ? activePath
                    : scopedChanges[0]?.path ?? flatAllFiles[0]?.path;
                if (target) void loadFileForEdit(target);
              }}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer ${
                mode === "edit"
                  ? "bg-surface text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              编辑
            </button>
          </div>

          {mode === "edit" && isDirty && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveFile()}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-foreground px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
              title="保存修改到磁盘 (⌘S)"
            >
              {savedToast ? <Check className="h-3 w-3" /> : <Save className="h-3 w-3" />}
              <span>{saving ? "保存中…" : "保存"}</span>
            </button>
          )}

          {mode === "diff" && canSplit && (
            <button
              type="button"
              onClick={() =>
                setDiffStyle((prev) => (prev === "unified" ? "split" : "unified"))
              }
              title={effectiveDiffStyle === "split" ? "切回统一视图" : "切换双栏并排对比"}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                effectiveDiffStyle === "split"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {effectiveDiffStyle === "split" ? (
                <Rows2 className="h-3.5 w-3.5" />
              ) : (
                <Columns2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {mode === "diff" && (
            <button
              type="button"
              onClick={() => setWrapLines((v) => !v)}
              title={wrapLines ? "关闭自动换行" : "开启自动换行"}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                wrapLines
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <WrapText className="h-3.5 w-3.5" />
            </button>
          )}

          {/* 外部 IDE 打开下拉（Codex 同款，紧凑统一色系） */}
          {client && workspacePath && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-surface px-2 text-[11.5px] font-medium text-foreground/90 transition-colors hover:bg-accent cursor-pointer"
                  title="在外部编辑器或 Finder 中打开"
                >
                  <ExternalLink className="h-3 w-3 text-muted-foreground" />
                  <span className="hidden sm:inline">打开</span>
                  <ChevronDown className="h-3 w-3 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => void handleOpenExternal("cursor")}>
                  在 Cursor 中打开
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleOpenExternal("vscode")}>
                  在 VS Code 中打开
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleOpenExternal("finder")}>
                  在 Finder 中显示
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleOpenExternal("default")}>
                  使用系统默认应用
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <button
            type="button"
            onClick={() => {
              setUserToggledTree(true);
              setShowTree((v) => !v);
            }}
            title={showTree ? "收起文件树抽屉" : "展开双分区文件树"}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              showTree
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* 主体：左 Diff / CodeMirror 6 源码编辑 + 右 Codex 双分区文件树 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {mode === "edit" && editingPath ? (
            <div className="flex h-full min-h-0 flex-col">
              {editorLoading ? (
                <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                  正在加载源码…
                </div>
              ) : editorError ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-destructive">
                  <p>{editorError}</p>
                  <button
                    type="button"
                    onClick={() => setMode("diff")}
                    className="rounded-lg border border-border bg-surface px-3 py-1 text-foreground hover:bg-accent cursor-pointer"
                  >
                    返回差异视图
                  </button>
                </div>
              ) : (
                <>
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <CodeEditor
                      path={editingPath}
                      value={editorSource}
                      onChange={setEditorSource}
                      onSave={() => void handleSaveFile()}
                    />
                  </div>
                  <footer className="flex h-7 shrink-0 items-center justify-between border-t border-border bg-background-subtle px-3 font-mono text-[10.5px] text-muted-foreground">
                    <span className="truncate">{editingPath} · UTF-8</span>
                    <span className="shrink-0">
                      {isDirty ? "● 未保存改动（⌘S 保存）" : "✓ 已同步磁盘"} · 共{" "}
                      {editorSource.split("\n").length} 行
                    </span>
                  </footer>
                </>
              )}
            </div>
          ) : !git && !overrideChanges ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
              <GitBranch className="h-6 w-6 opacity-35" />
              <p>正在检查当前工作区 Git 状态…</p>
            </div>
          ) : scopedChanges.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
              <GitBranch className="h-6 w-6 opacity-35" />
              <p className="font-medium text-foreground">工作区干净，暂无未提交改动</p>
              <p className="text-[11.5px]">
                {git?.isRepo
                  ? `当前分支 ${git.branch || "HEAD"} · 可在右侧文件树点击任意文件直接编辑`
                  : "当前目录尚未初始化 Git 仓库"}
              </p>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto pb-16">
              <Virtualizer className="min-w-0">
                {visibleDiffEntries.map((entry) => (
                  <DiffFileSection
                    key={entry.path}
                    entry={entry}
                    diffStyle={effectiveDiffStyle}
                    wrapLines={wrapLines}
                    selected={activePath === entry.path}
                    open={!collapsedMap[entry.path]}
                    comments={comments}
                    composingAt={composingAt}
                    draftComment={draftComment}
                    onDraftChange={setDraftComment}
                    onStartComment={(fp, line, side) => {
                      setComposingAt({ filePath: fp, line, side });
                      setDraftComment("");
                    }}
                    onCancelComment={() => {
                      setComposingAt(null);
                      setDraftComment("");
                    }}
                    onSubmitComment={submitComment}
                    onDeleteComment={(id) =>
                      setComments((prev) => prev.filter((c) => c.id !== id))
                    }
                    onToggle={() =>
                      setCollapsedMap((prev) => ({
                        ...prev,
                        [entry.path]: !prev[entry.path],
                      }))
                    }
                    onSelect={() => setActivePath(entry.path)}
                    onSwitchToEdit={(fp) => void loadFileForEdit(fp)}
                    onRevertFile={(fp) => void handleRevertFile(fp)}
                  />
                ))}
              </Virtualizer>
            </div>
          )}

          {/* Antigravity 风格：底部悬浮行内批注汇总条 */}
          {comments.length > 0 && mode === "diff" && (
            <div className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-border-strong bg-popover/95 px-3 py-1.5 text-[11.5px] text-foreground shadow-[var(--popover-shadow)] backdrop-blur-md">
              <span className="font-medium">已添加 {comments.length} 条行内批注</span>
              <button
                type="button"
                onClick={() => setComments([])}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                清空
              </button>
              <button
                type="button"
                onClick={handleSendAllCommentsToAgent}
                className="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-[11.5px] font-medium text-background hover:opacity-90 cursor-pointer"
              >
                <Send className="h-3 w-3" />
                发送给 Agent 修改
              </button>
            </div>
          )}
        </div>

        {/* Codex 风格右侧双分区文件树（所有更改 / 已更改的文件 / 所有文件） */}
        {showTree && (
          <aside className="flex w-[224px] shrink-0 flex-col border-l border-border bg-background-subtle/75 overflow-hidden">
            <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
              <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-border bg-surface px-2 py-1">
                <Search className="h-3 w-3 shrink-0 text-muted-foreground" />
                <input
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder="筛选文件..."
                  className="w-full min-w-0 bg-transparent text-[11.5px] text-foreground placeholder:text-muted-foreground/75 outline-none"
                />
                {treeFilter && (
                  <button
                    type="button"
                    onClick={() => setTreeFilter("")}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              {onRefreshGit && (
                <button
                  type="button"
                  onClick={onRefreshGit}
                  title="刷新变更与文件树"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-1.5">
              {/* 置顶「所有更改」总览入口 */}
              <button
                type="button"
                onClick={() => {
                  setActivePath("__all__");
                  setMode("diff");
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium transition-colors cursor-pointer ${
                  activePath === "__all__" && mode === "diff"
                    ? "border border-border bg-surface text-foreground shadow-2xs"
                    : "text-foreground/85 hover:bg-accent"
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  所有更改
                </span>
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    +{totalAdditions}
                  </span>{" "}
                  <span className="text-rose-600 dark:text-rose-400">
                    −{totalDeletions}
                  </span>
                </span>
              </button>

              {/* 分区 1：已更改的文件 */}
              <div>
                <div className="px-2 pb-1 text-[10.5px] font-medium text-muted-foreground">
                  已更改的文件 · {filteredChanged.length}
                </div>
                {filteredChanged.length === 0 ? (
                  <div className="px-2 py-1.5 text-[11px] text-muted-foreground/75">
                    无匹配变更文件
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {filteredChanged.map((c) => {
                      const { name, dir } = splitFilePath(c.path);
                      const isSel = activePath === c.path && mode === "diff";
                      const badge = gitStatusGlyph(c.status);
                      return (
                        <button
                          key={c.path}
                          type="button"
                          onClick={() => {
                            setActivePath(c.path);
                            setMode("diff");
                            setCollapsedMap((prev) => ({ ...prev, [c.path]: false }));
                          }}
                          title={c.path}
                          className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            isSel
                              ? "bg-accent text-foreground font-medium"
                              : "text-foreground/80 hover:bg-accent/65 hover:text-foreground"
                          }`}
                        >
                          <FileTypeIcon path={c.path} size={13} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-[11.5px] leading-tight">
                              {name}
                            </div>
                            {dir && (
                              <div className="truncate font-mono text-[10px] text-muted-foreground/75">
                                {dir}
                              </div>
                            )}
                          </div>
                          <span
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9.5px] font-bold ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 分区 2：所有文件（点击直接进入 CodeMirror 6 可编辑源码） */}
              {filteredAllFiles.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[10.5px] font-medium text-muted-foreground">
                    所有文件 · 点击直接编辑
                  </div>
                  <div className="space-y-0.5">
                    {filteredAllFiles.map((f) => {
                      const isSel = activePath === f.path && mode === "edit";
                      return (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => void loadFileForEdit(f.path)}
                          title={f.path}
                          className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left transition-colors cursor-pointer ${
                            isSel
                              ? "bg-accent text-foreground font-medium"
                              : "text-foreground/75 hover:bg-accent/65 hover:text-foreground"
                          }`}
                        >
                          <FileTypeIcon path={f.path} size={13} />
                          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                            {f.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
