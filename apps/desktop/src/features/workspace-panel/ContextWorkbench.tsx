import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bookmark,
  Folder,
  GitBranch,
  Globe,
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
      return <Plus className="h-3.5 w-3.5 shrink-0 text-primary" />;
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
    { id: "tab-launcher", kind: "launcher", title: "新标签页" },
    { id: "tab-files", kind: "files", title: "文件" },
    { id: "tab-changes", kind: "changes", title: "Git Diff" },
    { id: "tab-browser", kind: "browser", title: "浏览器" },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-launcher");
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
      setActiveTabId(existing.id);
      return;
    }
    const id = `tab-${kind}-${Date.now()}`;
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
      style={{ width: expanded ? Math.max(width, 640) : width }}
      className="right-drawer-container flex h-full shrink-0 flex-col overflow-hidden border-l border-border bg-surface"
    >
      {/* 紧凑 40px 顶部多标签条（Codex 风格胶囊标签 + 新增启动器按钮） */}
      <header className="flex h-[40px] shrink-0 items-center justify-between gap-1 border-b border-border bg-[var(--bar)] px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className={`group inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors shrink-0 ${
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
                    <Badge variant="default" className="h-4 px-1 py-0 text-[9.5px] tabular-nums">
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

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
                aria-label="新增工作区标签页"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="rounded-xl">
              <DropdownMenuItem onClick={() => openOrAddTab("launcher", "新标签页")}>
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                新标签页启动器
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("files", "文件")}>
                <Folder className="h-3.5 w-3.5" />
                文件预览
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("changes", "Git Diff")}>
                <GitBranch className="h-3.5 w-3.5" />
                Git Diff 审阅
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("terminal", "终端")}>
                <TerminalIcon className="h-3.5 w-3.5" />
                集成终端
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("browser", "浏览器")}>
                <Globe className="h-3.5 w-3.5" />
                内置浏览器
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("artifacts", "产物")}>
                <Bookmark className="h-3.5 w-3.5" />
                已保存产物
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("runs", "执行记录")}>
                <Activity className="h-3.5 w-3.5" />
                执行记录明细
              </DropdownMenuItem>
              {pluginPanels.length > 0 && <div className="my-1 h-px bg-border" />}
              {pluginPanels.map((pp) => (
                <DropdownMenuItem
                  key={`${pp.pluginId}:${pp.panelId}`}
                  onClick={() => openOrAddTab("plugin", pp.title, pp)}
                >
                  <Plug className="h-3.5 w-3.5 text-primary" />
                  插件：{pp.title}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="app-no-drag flex items-center gap-0.5 shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={() => void refreshWorkspace()}
            aria-label="刷新工作区"
            title="刷新工作区"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={onToggleExpand}
            aria-label={expanded ? "还原面板宽度" : "加宽面板"}
            title={expanded ? "还原面板宽度" : "加宽面板"}
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={onClosePanel}
            aria-label="收起右侧面板"
            title="收起右侧面板"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* Codex 风格「+ 新标签页」现代启动器（定制 Duotone 矢量图标，彻底告别系统 Emoji） */}
      {activeTab?.kind === "launcher" && (
        <ScrollArea className="flex-1 bg-background/50">
          <div className="mx-auto max-w-[520px] space-y-6 px-5 py-7">
            <form onSubmit={handleLauncherSubmit} className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/75" />
              <input
                value={launcherQuery}
                onChange={(e) => setLauncherQuery(e.target.value)}
                placeholder="搜索工作区文件或输入网址（如 localhost:5174）"
                className="h-11 w-full rounded-full border border-border bg-surface pl-10 pr-4 text-[13px] text-foreground shadow-xs placeholder:text-muted-foreground/70 transition-all focus:border-primary focus:ring-3 focus:ring-primary/15"
              />
            </form>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5 text-[12px] font-medium text-muted-foreground">
                <span>快速打开</span>
                <span className="font-mono text-[11px] opacity-75">
                  {workspaceName}
                </span>
              </div>

              <div className="v4-launcher-grid">
                <button
                  type="button"
                  onClick={() => openOrAddTab("files", "文件")}
                  className="v4-bento-card group flex min-w-0 flex-col items-start gap-3 p-4 text-left cursor-pointer"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-transform group-hover:scale-105">
                    <FilesDuotoneIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 w-full space-y-0.5">
                    <div className="truncate text-[13.5px] font-semibold text-foreground">
                      文件预览
                    </div>
                    <div className="truncate text-[11.5px] text-muted-foreground">
                      @pierre/trees · SVG / HTML / 源码
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => openOrAddTab("changes", "Git Diff")}
                  className="v4-bento-card group flex min-w-0 flex-col items-start gap-3 p-4 text-left cursor-pointer"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 transition-transform group-hover:scale-105">
                    <GitDiffDuotoneIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 w-full space-y-0.5">
                    <div className="truncate text-[13.5px] font-semibold text-foreground">
                      Git Diff
                    </div>
                    <div className="truncate text-[11.5px] text-muted-foreground">
                      {git
                        ? `${git.changes.length} 个文件变更 · ${git.branch || "HEAD"}`
                        : "审阅工作区代码差异"}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => openOrAddTab("terminal", "终端")}
                  className="v4-bento-card group flex min-w-0 flex-col items-start gap-3 p-4 text-left cursor-pointer"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-500/20 bg-amber-500/12 text-amber-600 dark:text-amber-400 transition-transform group-hover:scale-105">
                    <TerminalDuotoneIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 w-full space-y-0.5">
                    <div className="truncate text-[13.5px] font-semibold text-foreground">
                      集成终端
                    </div>
                    <div className="truncate text-[11.5px] text-muted-foreground">
                      本地 zsh · 实时 PTY 交互
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => openOrAddTab("browser", "浏览器")}
                  className="v4-bento-card group flex min-w-0 flex-col items-start gap-3 p-4 text-left cursor-pointer"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/20 bg-sky-500/12 text-sky-600 dark:text-sky-400 transition-transform group-hover:scale-105">
                    <BrowserDuotoneIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 w-full space-y-0.5">
                    <div className="truncate text-[13.5px] font-semibold text-foreground">
                      内置浏览器
                    </div>
                    <div className="truncate text-[11.5px] text-muted-foreground">
                      网页预览与可视化圈选批注
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {/* 快捷工作区文件 */}
            {filteredLauncherFiles.length > 0 && (
              <div className="space-y-2">
                <div className="px-0.5 text-[11.5px] font-medium text-muted-foreground">
                  {launcherQuery.trim() ? "匹配文件" : "快速预览工作区文件"}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {filteredLauncherFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => {
                        openOrAddTab("files", "文件");
                        void openPathPreview(f.path, "preview");
                      }}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-[11.5px] font-mono text-foreground/85 transition-colors hover:border-primary/40 hover:text-primary cursor-pointer"
                    >
                      <Folder className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="truncate">{f.path}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 常用本地服务直达 */}
            <div className="space-y-2">
              <div className="px-0.5 text-[11.5px] font-medium text-muted-foreground">
                一键打开本地预览服务
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  "http://127.0.0.1:5173",
                  "http://127.0.0.1:5174",
                  "http://127.0.0.1:3000",
                ].map((url) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => {
                      setPendingBrowserUrl(url);
                      openOrAddTab("browser", "浏览器");
                    }}
                    className="rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-mono text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary cursor-pointer"
                  >
                    {url}
                  </button>
                ))}
              </div>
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
