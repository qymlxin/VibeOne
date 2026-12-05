import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bookmark,
  Folder,
  GitBranch,
  Globe,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  BrowserDuotoneIcon,
  FilesDuotoneIcon,
  GitDiffDuotoneIcon,
  TerminalDuotoneIcon,
} from "@/components/ui/modern-icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { DaemonClient } from "@/lib/daemon";
import { loadPluginPanels, type LoadedPluginPanel } from "@/lib/plugin-runtime";
import { formatDuration } from "@/lib/utils";
import type {
  AppSnapshot,
  PluginInfo,
  SessionDetail,
  WebAnnotationItem,
  WorkspaceGitDiffEntry,
  WorkspaceGitSummary,
  WorkspacePreviewFile,
  WorkspaceTreeEntry,
} from "@/lib/types";
import { BrowserView } from "./BrowserView";
import { ChangesView } from "./ChangesView";
import { FileExplorerView } from "./FileExplorerView";
import { TerminalView } from "./TerminalView";

export interface ContextTabItem {
  id: string;
  kind:
    | "launcher"
    | "files"
    | "changes"
    | "run-changes"
    | "terminal"
    | "browser"
    | "artifacts"
    | "runs"
    | "plugin";
  title: string;
  runId?: string;
  changesSnapshot?: WorkspaceGitDiffEntry[];
  pluginPanel?: LoadedPluginPanel;
}

function TabIcon({ kind }: { kind: ContextTabItem["kind"] }) {
  switch (kind) {
    case "launcher":
      return <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
    case "files":
      return <Folder className="h-3.5 w-3.5 shrink-0" />;
    case "changes":
    case "run-changes":
      return <GitBranch className="h-3.5 w-3.5 shrink-0" />;
    case "terminal":
      return <TerminalIcon className="h-3.5 w-3.5 shrink-0" />;
    case "browser":
      return <Globe className="h-3.5 w-3.5 shrink-0" />;
    case "artifacts":
      return <Bookmark className="h-3.5 w-3.5 shrink-0" />;
    case "runs":
      return <Activity className="h-3.5 w-3.5 shrink-0" />;
    case "plugin":
      return <Plug className="h-3.5 w-3.5 shrink-0 text-primary" />;
  }
}

export function ContextWorkbench({
  client,
  snapshot,
  session,
  activeWorkspacePath,
  plugins,
  requestedTab,
  onConsumeRequestedTab,
  width,
  expanded,
  panelVisible = true,
  onToggleExpand,
  onClosePanel,
  onInsertDraft,
  onSendWebAnnotations,
  onNotify,
}: {
  client: DaemonClient;
  snapshot: AppSnapshot;
  session: SessionDetail | null;
  activeWorkspacePath?: string | null;
  plugins: PluginInfo[];
  requestedTab: {
    kind: string;
    key: string;
    runId?: string;
    changes?: WorkspaceGitDiffEntry[];
    filePath?: string;
    viewMode?: "preview" | "source";
  } | null;
  onConsumeRequestedTab: () => void;
  width: number;
  expanded: boolean;
  panelVisible?: boolean;
  onToggleExpand: () => void;
  onClosePanel: () => void;
  onInsertDraft: (text: string) => void;
  onSendWebAnnotations?: (items: WebAnnotationItem[]) => void;
  onNotify: (msg: string) => void;
}) {
  const workspacePath =
    session?.workspacePath ??
    activeWorkspacePath ??
    snapshot.workspaces[0]?.path ??
    null;

  const [tabs, setTabs] = useState<ContextTabItem[]>([
    { id: "tab-files", kind: "files", title: "文件" },
    { id: "tab-changes", kind: "changes", title: "Git Diff" },
    { id: "tab-browser", kind: "browser", title: "浏览器" },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-files");
  const [launcherQuery, setLauncherQuery] = useState("");
  const [pendingBrowserUrl, setPendingBrowserUrl] = useState<string | null>(null);

  // 文件与 Git 状态
  const [files, setFiles] = useState<WorkspaceTreeEntry[]>([]);
  const [git, setGit] = useState<WorkspaceGitSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<WorkspacePreviewFile | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preferredViewMode, setPreferredViewMode] = useState<"preview" | "source">("preview");
  const [focusedChangePath, setFocusedChangePath] = useState<string | null>(null);

  // 外部插件 UI 面板（包含 `~/.vibeone/plugins` 已安装插件）
  const [pluginPanels, setPluginPanels] = useState<LoadedPluginPanel[]>([]);

  useEffect(() => {
    let stale = false;
    const loadAll = async () => {
      const list: LoadedPluginPanel[] = [];
      for (const p of plugins) {
        if (p.manifest.enabled && p.manifest.appEntry && p.manifest.panels.length > 0) {
          try {
            const loaded = await loadPluginPanels(p, client, {
              getSnapshot: () => snapshot,
              insertText: onInsertDraft,
              notify: onNotify,
            });
            list.push(...loaded);
          } catch {
            // 忽略单个扩展脚本异常
          }
        }
      }
      if (!stale) setPluginPanels(list);
    };
    void loadAll();
    return () => {
      stale = true;
    };
  }, [plugins, client, snapshot, onInsertDraft, onNotify]);

  // 响应外部请求打开标签页（如 `/changes`、查看本轮变更）
  useEffect(() => {
    if (!requestedTab) return;
    if (requestedTab.kind === "run-changes") {
      const id = `run-changes-${requestedTab.runId ?? requestedTab.key}`;
      setTabs((prev) =>
        prev.some((t) => t.id === id)
          ? prev
          : [
              ...prev,
              {
                id,
                kind: "run-changes",
                title: "本轮变更",
                runId: requestedTab.runId,
                changesSnapshot: requestedTab.changes ?? [],
              },
            ]
      );
      setActiveTabId(id);
    } else {
      const existing = tabs.find((t) => t.kind === requestedTab.kind);
      if (existing) {
        setActiveTabId(existing.id);
      } else {
        const titles: Record<string, string> = {
          files: "文件",
          changes: "变更",
          terminal: "终端",
          browser: "网页",
          artifacts: "产物",
          runs: "执行记录",
        };
        const newTab: ContextTabItem = {
          id: `tab-${requestedTab.kind}-${Date.now()}`,
          kind: requestedTab.kind as ContextTabItem["kind"],
          title: titles[requestedTab.kind] ?? "新标签",
        };
        setTabs((prev) => [...prev, newTab]);
        setActiveTabId(newTab.id);
      }
      if (requestedTab.kind === "files" && requestedTab.filePath && workspacePath) {
        const targetRel = requestedTab.filePath;
        const mode = requestedTab.viewMode ?? "preview";
        void openPathPreview(targetRel, mode);
      } else if (requestedTab.kind === "changes" && requestedTab.filePath) {
        setFocusedChangePath(requestedTab.filePath);
      }
    }
    onConsumeRequestedTab();
  }, [requestedTab, tabs, workspacePath, client, onNotify, onConsumeRequestedTab]);

  const refreshWorkspace = useCallback(async () => {
    if (!workspacePath) return;
    setLoading(true);
    try {
      const [tree, gitSummary] = await Promise.all([
        client.workspaceFiles(workspacePath),
        client.workspaceGit(workspacePath),
      ]);
      setFiles(tree);
      setGit(gitSummary);
    } catch {
      // 忽略暂态读取错误
    } finally {
      setLoading(false);
    }
  }, [client, workspacePath]);

  useEffect(() => {
    setSelectedFile(null);
    setPreviewError(null);
    void refreshWorkspace();
  }, [refreshWorkspace]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const openOrAddTab = (
    kind: ContextTabItem["kind"],
    title: string,
    panel?: LoadedPluginPanel
  ) => {
    const existing = tabs.find(
      (t) => t.kind === kind && (!panel || t.pluginPanel?.panelId === panel.panelId)
    );
    if (existing) {
      // 如果当前正停留在临时的「新标签页」，切过去后顺手清理临时新标签页
      if (activeTab?.kind === "launcher" && kind !== "launcher") {
        setTabs((prev) => prev.filter((t) => t.id !== activeTab.id));
      }
      setActiveTabId(existing.id);
      return;
    }
    const id = `tab-${kind}-${Date.now()}`;
    // 如果当前处于「新标签页」，直接就地转化为目标工具标签（像 Chrome/Codex 标签行为，不留空标签）
    if (activeTab?.kind === "launcher" && kind !== "launcher") {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id ? { id, kind, title, pluginPanel: panel } : t
        )
      );
      setActiveTabId(id);
      return;
    }
    setTabs((prev) => [...prev, { id, kind, title, pluginPanel: panel }]);
    setActiveTabId(id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (activeTabId === id && next[0]) setActiveTabId(next[0].id);
      return next;
    });
  };

  const inferPreviewType = (filePath: string): WorkspacePreviewFile["previewType"] => {
    const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "svg") return "svg";
    if (ext === "html" || ext === "htm") return "html";
    if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
    return "code";
  };

  const openPathPreview = async (
    targetPath: string,
    mode: "preview" | "source" = "preview"
  ) => {
    if (!workspacePath) return;
    const cleanTarget = targetPath.replace(/^\/+/, "");
    setPreferredViewMode(mode);
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const data = await client.workspaceFilePreview(workspacePath, cleanTarget);
      setSelectedFile(data);
    } catch (primaryErr) {
      // 容错降级：若旧版 daemon 尚无 `/v2/workspace/preview`，自动降级到 `/v2/workspace/file`
      try {
        const fallback = await client.workspaceFileContent(workspacePath, cleanTarget);
        setSelectedFile({
          path: fallback.path || cleanTarget,
          absolutePath: `${workspacePath.replace(/\/+$/, "")}/${cleanTarget}`,
          previewType: inferPreviewType(cleanTarget),
          mimeType: "text/plain; charset=utf-8",
          size: fallback.content.length,
          totalLines: fallback.totalLines,
          content: fallback.content,
        });
      } catch {
        const msg =
          primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        setPreviewError(`无法加载 ${cleanTarget}：${msg}`);
        onNotify(`无法预览文件：${msg}`);
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const openFilePreview = async (
    entry: WorkspaceTreeEntry,
    mode: "preview" | "source" = "preview"
  ) => {
    if (entry.isDir) return;
    await openPathPreview(entry.path, mode);
  };

  const hasTerminalTab = tabs.some((t) => t.kind === "terminal");
  const hasBrowserTab = tabs.some((t) => t.kind === "browser");

  const workspaceName =
    workspacePath?.split("/").filter(Boolean).pop() ?? "工作区";

  const flatFiles = files.filter((f) => {
    if (f.isDir) return false;
    const base = f.path.split("/").pop() ?? f.path;
    return !base.startsWith(".");
  });
  const filteredLauncherFiles = launcherQuery.trim()
    ? flatFiles
        .filter((f) =>
          f.path.toLowerCase().includes(launcherQuery.trim().toLowerCase())
        )
        .slice(0, 6)
    : flatFiles.slice(0, 5);

  const handleLauncherSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = launcherQuery.trim();
    if (!raw) return;
    if (
      raw.includes("://") ||
      raw.startsWith("localhost") ||
      raw.startsWith("127.0.0.1") ||
      /^[a-z0-9-]+\.[a-z]{2,}/i.test(raw)
    ) {
      setPendingBrowserUrl(raw);
      openOrAddTab("browser", "浏览器");
      setLauncherQuery("");
      return;
    }
    const hit = flatFiles.find((f) =>
      f.path.toLowerCase().includes(raw.toLowerCase())
    );
    if (hit) {
      openOrAddTab("files", "文件");
      void openPathPreview(hit.path, "preview");
      setLauncherQuery("");
    }
  };

  return (
    <aside
      style={expanded ? undefined : { width }}
      className={
        expanded
          ? "right-drawer-container flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-surface"
          : "right-drawer-container flex h-full shrink-0 flex-col overflow-hidden border-l border-border bg-surface"
      }
    >
      {/* 紧凑 40px 顶部多标签条：只保留一个简洁「+」点击即开「新标签页」，彻底消除重复 */}
      <header className="flex h-[40px] shrink-0 items-center justify-between gap-1.5 border-b border-border bg-[var(--bar)] px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className={`group inline-flex h-[28px] items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-medium transition-colors shrink-0 ${
                  active
                    ? "bg-surface text-foreground shadow-2xs ring-1 ring-border/70"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <TabIcon kind={tab.kind} />
                  <span>{tab.title}</span>
                  {tab.kind === "changes" && git?.changes.length ? (
                    <Badge variant="secondary" className="h-4 px-1.5 py-0 text-[9.5px] tabular-nums">
                      {git.changes.length}
                    </Badge>
                  ) : null}
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => closeTab(tab.id)}
                    aria-label={`关闭 ${tab.title}`}
                    className={`${active ? "opacity-55" : "hidden group-hover:inline-flex opacity-55"} hover:opacity-100 cursor-pointer`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

          {!tabs.some((t) => t.kind === "launcher") && (
            <Button
              size="icon"
              variant="ghost"
              onClick={() => openOrAddTab("launcher", "新标签页")}
              className="h-7 w-7 shrink-0 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="打开新标签页"
              title="新建标签页（文件 / Git Diff / 终端 / 浏览器 / 扩展）"
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        <div className="app-no-drag flex items-center gap-1 shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground"
            onClick={() => void refreshWorkspace()}
            aria-label="刷新工作区"
            title="刷新工作区"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>

          {expanded ? (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-label="退出全屏"
              title="退出全屏并恢复分屏 (Esc)"
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 text-[11px] font-medium text-foreground shadow-2xs transition-colors hover:bg-accent whitespace-nowrap cursor-pointer"
            >
              <Minimize2 className="h-3 w-3" />
              <span>退出全屏</span>
            </button>
          ) : (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground"
              onClick={onToggleExpand}
              aria-label="全屏查看右侧工作台"
              title="全屏查看右侧工作台"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
          )}

          {!expanded && (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground"
              onClick={onClosePanel}
              aria-label="收起右侧面板"
              title="收起右侧面板"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </header>

      {/* 极简现代单色圆角「新标签页」启动器（告别杂色与胶囊堆砌） */}
      {activeTab?.kind === "launcher" && (
        <ScrollArea className="flex-1 bg-background/40">
          <div className="mx-auto max-w-[460px] space-y-5 px-5 py-8">
            <form onSubmit={handleLauncherSubmit} className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" />
              <input
                value={launcherQuery}
                onChange={(e) => setLauncherQuery(e.target.value)}
                placeholder="搜索文件或输入 URL（如 localhost:5174）"
                className="h-10 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-[12.5px] text-foreground placeholder:text-muted-foreground/65 transition-colors focus:border-foreground/40"
              />
            </form>

            {/* 统一单色高定 2×2 紧凑圆角卡片 */}
            <div className="v4-launcher-grid">
              {[
                {
                  kind: "files" as const,
                  title: "文件预览",
                  meta: `${flatFiles.length} 个工作区文件`,
                  Icon: FilesDuotoneIcon,
                },
                {
                  kind: "changes" as const,
                  title: "Git Diff",
                  meta: git
                    ? `${git.changes.length} 处变更 · ${git.branch || "HEAD"}`
                    : "代码差异审阅",
                  Icon: GitDiffDuotoneIcon,
                },
                {
                  kind: "terminal" as const,
                  title: "集成终端",
                  meta: "本机 zsh · 实时 PTY",
                  Icon: TerminalDuotoneIcon,
                },
                {
                  kind: "browser" as const,
                  title: "内置浏览器",
                  meta: "预览网页与圈选批注",
                  Icon: BrowserDuotoneIcon,
                },
              ].map(({ kind, title, meta, Icon }) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => openOrAddTab(kind, title === "文件预览" ? "文件" : title === "集成终端" ? "终端" : title === "内置浏览器" ? "浏览器" : title)}
                  className="group flex min-w-0 flex-col items-start gap-2.5 rounded-2xl border border-border bg-surface p-3.5 text-left transition-all hover:border-foreground/25 hover:bg-surface-elevated cursor-pointer"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-border/80 bg-background-subtle text-foreground/85 transition-transform group-hover:scale-105">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 w-full">
                    <div className="truncate text-[13px] font-semibold text-foreground">
                      {title}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {meta}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            {/* 统一长条列表：快速直达最近文件与常用本地服务（替代杂乱胶囊群） */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1 text-[11px] font-medium text-muted-foreground">
                <span>{launcherQuery.trim() ? "匹配结果" : "快速直达"}</span>
                <span className="font-mono opacity-75">{workspaceName}</span>
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-surface divide-y divide-border/60">
                {filteredLauncherFiles.slice(0, 3).map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => {
                      openOrAddTab("files", "文件");
                      void openPathPreview(f.path, "preview");
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12px] transition-colors hover:bg-accent cursor-pointer"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-foreground/90">{f.path}</span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">预览</span>
                  </button>
                ))}
                {!launcherQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingBrowserUrl("http://127.0.0.1:5174");
                      openOrAddTab("browser", "浏览器");
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12px] transition-colors hover:bg-accent cursor-pointer"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono text-foreground/90">http://127.0.0.1:5174</span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">本地服务</span>
                  </button>
                )}
              </div>
            </div>

            {/* 底部极简附加工具行（产物 / 执行记录 / 已安装插件面板） */}
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-1 text-[11.5px] text-muted-foreground">
              <button
                type="button"
                onClick={() => openOrAddTab("artifacts", "产物")}
                className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
              >
                <Bookmark className="h-3 w-3" />
                已保存产物
              </button>
              <button
                type="button"
                onClick={() => openOrAddTab("runs", "执行记录")}
                className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
              >
                <Activity className="h-3 w-3" />
                执行记录
              </button>
              {pluginPanels.map((pp) => (
                <button
                  key={`${pp.pluginId}:${pp.panelId}`}
                  type="button"
                  onClick={() => openOrAddTab("plugin", pp.title, pp)}
                  className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
                >
                  <Plug className="h-3 w-3" />
                  {pp.title}
                </button>
              ))}
            </div>
          </div>
        </ScrollArea>
      )}

      {/* 全能应用内文件预览器（SVG/HTML/Markdown/图片/Shiki 源码 + 右侧目录树） */}
      {activeTab?.kind === "files" && (
        <FileExplorerView
          workspaceName={workspaceName}
          files={files}
          selectedFile={selectedFile}
          preferredViewMode={preferredViewMode}
          loading={loading || previewLoading}
          errorMessage={previewError}
          canSaveArtifact={Boolean(session)}
          onOpenFile={(entry, mode) => void openFilePreview(entry, mode)}
          onOpenPath={(fp, mode) => void openPathPreview(fp, mode)}
          onCloseFile={() => {
            setSelectedFile(null);
            setPreviewError(null);
          }}
          onSaveArtifact={async (path, content) => {
            if (!session) return;
            await client.saveArtifact(session.id, { title: path, path, content });
            onNotify(`已将 ${path} 采集为会话产物`);
          }}
        />
      )}

      {/* Git 变更与 Diff（1:1 复刻 @pierre/diffs Virtualizer ChangeStack + @pierre/trees 变更树） */}
      {(activeTab?.kind === "changes" || activeTab?.kind === "run-changes") && (
        <ChangesView
          git={git}
          overrideChanges={
            activeTab.kind === "run-changes"
              ? activeTab.changesSnapshot ?? []
              : undefined
          }
          title={activeTab.kind === "run-changes" ? "本轮变更" : "工作区变更"}
          focusPath={focusedChangePath}
        />
      )}

      {/* 交互终端（直连 Rust Daemon PTY WebSocket，保持挂载保留 Shell 会话） */}
      {hasTerminalTab && (
        <TerminalView
          client={client}
          workspacePath={workspacePath}
          sessionId={session?.id ?? null}
          visible={panelVisible && activeTab?.kind === "terminal"}
        />
      )}

      {/* 原生网页预览 + 可视化圈选批注（保持挂载并通过 visible 同步原生子 Webview 显隐） */}
      {hasBrowserTab && (
        <BrowserView
          visible={panelVisible && activeTab?.kind === "browser"}
          initialUrl={pendingBrowserUrl}
          onConsumeInitialUrl={() => setPendingBrowserUrl(null)}
          onSendAnnotations={onSendWebAnnotations}
          onChooseTool={(toolKind) => {
            const labels: Record<string, string> = {
              changes: "Git Diff",
              files: "文件",
              terminal: "终端",
            };
            openOrAddTab(toolKind, labels[toolKind] ?? "工具");
          }}
        />
      )}

      {/* 已保存产物 */}
      {activeTab?.kind === "artifacts" && (
        <ScrollArea className="flex-1 p-3">
          {!session || session.artifacts.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12 px-4 text-center">
              <Bookmark className="h-5 w-5 text-muted-foreground/60 mb-2" />
              <p className="text-xs font-medium text-foreground">暂无已保存产物</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                可在对话回复或文件预览中点击「存为产物」沉淀重要代码与输出。
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {session.artifacts.map((art) => (
                <div
                  key={art.id}
                  className="rounded-xl border border-border bg-surface overflow-hidden text-xs"
                >
                  <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-background-subtle/50">
                    <span className="font-mono font-medium truncate">{art.title}</span>
                    <button
                      type="button"
                      onClick={() => void client.deleteArtifact(session.id, art.id)}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                      aria-label="删除产物"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <pre className="max-h-56 overflow-auto p-3 text-[11px] font-mono bg-[#fafbfd] dark:bg-[#0b101b] text-foreground whitespace-pre-wrap">
                    {art.content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      )}

      {/* 执行记录明细 */}
      {activeTab?.kind === "runs" && (
        <ScrollArea className="flex-1 p-3">
          {!session || session.turns.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12 px-4 text-center">
              <Activity className="h-5 w-5 text-muted-foreground/60 mb-2" />
              <p className="text-xs font-medium text-foreground">当前会话尚无执行记录</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {[...session.turns].reverse().map((turn) => (
                <div
                  key={turn.id}
                  className="rounded-xl border border-border bg-surface p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{turn.userMessage}</span>
                    <Badge
                      variant={
                        turn.status === "idle"
                          ? "success"
                          : turn.status === "error"
                            ? "destructive"
                            : "default"
                      }
                    >
                      {turn.status}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground font-mono tabular-nums">
                    <span>{turn.steps.length} 步骤</span>
                    {turn.usage ? <span>{formatDuration(turn.usage.durationMs)}</span> : null}
                    {turn.changedFiles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const id = `run-changes-${turn.id}`;
                          setTabs((prev) =>
                            prev.some((t) => t.id === id)
                              ? prev
                              : [
                                  ...prev,
                                  {
                                    id,
                                    kind: "run-changes",
                                    title: "本轮变更",
                                    runId: turn.id,
                                    changesSnapshot: turn.changedFiles,
                                  },
                                ]
                          );
                          setActiveTabId(id);
                        }}
                        className="text-primary hover:underline cursor-pointer"
                      >
                        查看 {turn.changedFiles.length} 处变更
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      )}

      {/* 外部插件 UI 面板 */}
      {activeTab?.kind === "plugin" && activeTab.pluginPanel && (
        <div className="flex flex-1 min-h-0 flex-col overflow-auto bg-surface">
          <activeTab.pluginPanel.Component
            session={
              session
                ? {
                    id: session.id,
                    workspace: session.workspacePath,
                    title: session.title,
                  }
                : { id: "default", workspace: workspacePath ?? "", title: "" }
            }
            visible
            theme={document.documentElement.classList.contains("dark") ? "dark" : "light"}
          />
        </div>
      )}
    </aside>
  );
}
