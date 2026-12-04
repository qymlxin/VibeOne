import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bookmark,
  BookmarkPlus,
  ExternalLink,
  FileText,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  Maximize2,
  Minimize2,
  Plug,
  Plus,
  RefreshCw,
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
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { DaemonClient } from "@/lib/daemon";
import {
  isTauriRuntime,
  listenTerminalEvents,
  openExternalUrl,
  terminalClose,
  terminalOpen,
  terminalWrite,
} from "@/lib/native";
import { loadPluginPanels, type LoadedPluginPanel } from "@/lib/plugin-runtime";
import { formatDuration } from "@/lib/utils";
import type {
  AppSnapshot,
  PluginInfo,
  SessionDetail,
  WorkspaceGitDiffEntry,
  WorkspaceGitSummary,
  WorkspaceTreeEntry,
} from "@/lib/types";

export interface ContextTabItem {
  id: string;
  kind:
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

export function ContextWorkbench({
  client,
  snapshot,
  session,
  plugins,
  requestedTab,
  onConsumeRequestedTab,
  width,
  expanded,
  onToggleExpand,
  onClosePanel,
  onInsertDraft,
  onNotify,
}: {
  client: DaemonClient;
  snapshot: AppSnapshot;
  session: SessionDetail | null;
  plugins: PluginInfo[];
  requestedTab: {
    kind: string;
    key: string;
    runId?: string;
    changes?: WorkspaceGitDiffEntry[];
  } | null;
  onConsumeRequestedTab: () => void;
  width: number;
  expanded: boolean;
  onToggleExpand: () => void;
  onClosePanel: () => void;
  onInsertDraft: (text: string) => void;
  onNotify: (msg: string) => void;
}) {
  const workspacePath = session?.workspacePath ?? snapshot.workspaces[0]?.path ?? null;

  const [tabs, setTabs] = useState<ContextTabItem[]>([
    { id: "tab-files", kind: "files", title: "文件" },
    { id: "tab-changes", kind: "changes", title: "变更" },
    { id: "tab-terminal", kind: "terminal", title: "终端" },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-files");

  // 文件与 Git 状态
  const [files, setFiles] = useState<WorkspaceTreeEntry[]>([]);
  const [fileFilter, setFileFilter] = useState("");
  const [git, setGit] = useState<WorkspaceGitSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{
    path: string;
    content: string;
  } | null>(null);

  // 多终端实例管理
  const [terminals, setTerminals] = useState<
    Array<{ id: string; title: string; ptyId: string | null; output: string }>
  >([]);
  const [activeTermKey, setActiveTermKey] = useState<string>("");
  const [termInput, setTermInput] = useState("");
  const tauriMode = isTauriRuntime();

  // 内置浏览器预览
  const [browserUrl, setBrowserUrl] = useState("http://127.0.0.1:4173");
  const [activeBrowserUrl, setActiveBrowserUrl] = useState("http://127.0.0.1:4173");

  // 外部插件 UI 面板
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

  // 处理外部请求打开指定标签（如 Composer `/changes` 或 “查看本轮变更”）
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
    }
    onConsumeRequestedTab();
  }, [requestedTab, tabs, onConsumeRequestedTab]);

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
    void refreshWorkspace();
  }, [refreshWorkspace]);

  const spawnPtyTerminal = useCallback(async () => {
    if (!tauriMode || !workspacePath) return;
    const key = `term-${Date.now()}`;
    const ptyId = await terminalOpen(workspacePath, 80, 22);
    setTerminals((prev) => [
      ...prev,
      { id: key, title: `终端 #${prev.length + 1}`, ptyId, output: "" },
    ]);
    setActiveTermKey(key);
  }, [tauriMode, workspacePath]);

  useEffect(() => {
    if (!tauriMode) return;
    let mounted = true;
    const unlistenPromise = listenTerminalEvents(
      (ptyId, data) => {
        if (!mounted) return;
        setTerminals((prev) =>
          prev.map((t) =>
            t.ptyId === ptyId ? { ...t, output: (t.output + data).slice(-16000) } : t
          )
        );
      },
      (ptyId) => {
        if (!mounted) return;
        setTerminals((prev) =>
          prev.map((t) =>
            t.ptyId === ptyId
              ? { ...t, ptyId: null, output: `${t.output}\n[进程已结束]\n` }
              : t
          )
        );
      }
    );
    return () => {
      mounted = false;
      void unlistenPromise.then((u) => u());
    };
  }, [tauriMode]);

  useEffect(() => {
    if (tauriMode && workspacePath && terminals.length === 0) {
      void spawnPtyTerminal().catch(() => {});
    }
  }, [tauriMode, workspacePath, terminals.length, spawnPtyTerminal]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const openOrAddTab = (kind: ContextTabItem["kind"], title: string, panel?: LoadedPluginPanel) => {
    const existing = tabs.find(
      (t) =>
        t.kind === kind &&
        (!panel || t.pluginPanel?.panelId === panel.panelId)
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

  const openFilePreview = async (entry: WorkspaceTreeEntry) => {
    if (entry.isDir || !workspacePath) return;
    try {
      const data = await client.workspaceFileContent(workspacePath, entry.path);
      setSelectedFile({ path: data.path, content: data.content });
    } catch (err) {
      setSelectedFile({ path: entry.path, content: String(err) });
    }
  };

  const filteredFiles = files.filter((f) =>
    !fileFilter.trim()
      ? true
      : f.path.toLowerCase().includes(fileFilter.trim().toLowerCase())
  );

  const currentTerm =
    terminals.find((t) => t.id === activeTermKey) ?? terminals[0] ?? null;

  return (
    <aside
      style={{ width: expanded ? Math.max(width, 540) : width }}
      className="flex h-full shrink-0 flex-col border-l border-border bg-background-subtle transition-[width] duration-150"
    >
      {/* 顶部多标签条 */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-1 border-b border-border px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className={`group inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition-colors shrink-0 ${
                  active
                    ? "bg-surface text-foreground shadow-xs border border-border"
                    : "text-muted-foreground hover:bg-surface/60"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>{tab.title}</span>
                  {tab.kind === "changes" && git?.changes.length ? (
                    <Badge variant="default" className="px-1 py-0 text-[9px]">
                      {git.changes.length}
                    </Badge>
                  ) : null}
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => closeTab(tab.id)}
                    aria-label={`关闭 ${tab.title}`}
                    className="opacity-60 hover:opacity-100 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label="新增工作区标签页">
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => openOrAddTab("files", "文件")}>
                <Folder className="h-3.5 w-3.5" />
                文件浏览器
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("changes", "变更")}>
                <GitBranch className="h-3.5 w-3.5" />
                Git 变更与 Diff
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("terminal", "终端")}>
                <TerminalIcon className="h-3.5 w-3.5" />
                交互终端
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openOrAddTab("browser", "网页")}>
                <Globe className="h-3.5 w-3.5" />
                内置网页预览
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

        <div className="flex items-center gap-0.5 shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            onClick={() => void refreshWorkspace()}
            aria-label="刷新"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            onClick={onToggleExpand}
            aria-label={expanded ? "还原面板宽度" : "加宽面板"}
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
            className="h-7 w-7"
            onClick={onClosePanel}
            aria-label="收起右侧面板"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* 内容区 */}
      {activeTab?.kind === "files" && (
        <div className="flex flex-1 min-h-0 flex-col">
          <div className="border-b border-border p-2">
            <Input
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
              placeholder="过滤文件路径…"
              className="h-7 text-xs bg-surface"
            />
          </div>
          <ScrollArea className={selectedFile ? "h-1/2 border-b border-border" : "flex-1"}>
            <div className="p-2 space-y-0.5">
              {filteredFiles.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void openFilePreview(entry)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-surface cursor-pointer"
                >
                  {entry.isDir ? (
                    <Folder className="h-3.5 w-3.5 text-primary shrink-0" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span className="truncate font-mono text-[11px]">{entry.path}</span>
                </button>
              ))}
            </div>
          </ScrollArea>

          {selectedFile && (
            <div className="flex flex-1 min-h-0 flex-col bg-code-bg text-code-fg">
              <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px] font-mono">
                <span className="truncate">{selectedFile.path}</span>
                <div className="flex items-center gap-2">
                  {session && (
                    <button
                      type="button"
                      onClick={async () => {
                        await client.saveArtifact(session.id, {
                          title: selectedFile.path,
                          path: selectedFile.path,
                          content: selectedFile.content,
                        });
                        onNotify(`已将 ${selectedFile.path} 采集为会话产物`);
                      }}
                      className="inline-flex items-center gap-1 text-sky-300 hover:text-white cursor-pointer"
                    >
                      <BookmarkPlus className="h-3 w-3" />
                      存为产物
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedFile(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    关闭
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-auto p-3 text-[11px] leading-5 font-mono whitespace-pre">
                {selectedFile.content || "（空文件）"}
              </pre>
            </div>
          )}
        </div>
      )}

      {(activeTab?.kind === "changes" || activeTab?.kind === "run-changes") && (
        <ScrollArea className="flex-1 p-3">
          {activeTab.kind === "changes" && git && (
            <div className="mb-3 flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-mono">
                <GitBranch className="h-3.5 w-3.5 text-primary" />
                {git.isRepo ? git.branch : "非 Git 仓库"}
              </span>
              {git.isRepo && (
                <Badge variant={git.dirty ? "warning" : "success"}>
                  {git.dirty ? "存在未提交更改" : "干净"}
                </Badge>
              )}
            </div>
          )}

          <div className="space-y-3">
            {(activeTab.kind === "run-changes"
              ? activeTab.changesSnapshot ?? []
              : git?.changes ?? []
            ).map((ch) => (
              <div
                key={ch.path}
                className="rounded-lg border border-border bg-surface overflow-hidden text-xs"
              >
                <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] truncate">
                    <GitCommitHorizontal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    {ch.path}
                  </span>
                  <span className="shrink-0 font-mono text-[11px]">
                    <span className="text-emerald-500">+{ch.additions}</span>{" "}
                    <span className="text-rose-500">-{ch.deletions}</span>
                  </span>
                </div>
                {ch.diff && (
                  <pre className="max-h-44 overflow-auto border-t border-border bg-code-bg p-2 text-[10px] font-mono text-code-fg whitespace-pre">
                    {ch.diff}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </ScrollArea>
      )}

      {activeTab?.kind === "terminal" && (
        <div className="flex flex-1 min-h-0 flex-col p-3 gap-2">
          {tauriMode ? (
            <>
              <div className="flex items-center gap-1 overflow-x-auto pb-1">
                {terminals.map((t) => (
                  <div
                    key={t.id}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] border cursor-pointer ${
                      t.id === currentTerm?.id
                        ? "border-primary bg-accent text-accent-foreground"
                        : "border-border bg-surface text-muted-foreground"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveTermKey(t.id)}
                      className="cursor-pointer"
                    >
                      {t.title}
                    </button>
                    {terminals.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (t.ptyId) void terminalClose(t.ptyId);
                          setTerminals((prev) => prev.filter((x) => x.id !== t.id));
                        }}
                        className="hover:text-destructive cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => void spawnPtyTerminal()}
                >
                  <Plus className="h-3 w-3" />
                  新终端
                </Button>
              </div>
              <pre className="flex-1 overflow-auto rounded-lg border border-border bg-code-bg p-2.5 text-[11px] font-mono text-code-fg whitespace-pre-wrap">
                {currentTerm?.output || "正在初始化 Rust portable-pty 交互终端…"}
              </pre>
              <div className="flex gap-1.5">
                <Input
                  value={termInput}
                  onChange={(e) => setTermInput(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === "Enter" && currentTerm?.ptyId && termInput) {
                      await terminalWrite(currentTerm.ptyId, `${termInput}\r`);
                      setTermInput("");
                    }
                  }}
                  placeholder={
                    session
                      ? `试试 vibeone attach ${session.id.slice(0, 8)}`
                      : "输入终端命令回车执行…"
                  }
                  className="h-8 text-xs font-mono bg-surface"
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    if (currentTerm?.ptyId && termInput) {
                      await terminalWrite(currentTerm.ptyId, `${termInput}\r`);
                      setTermInput("");
                    }
                  }}
                >
                  执行
                </Button>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-border bg-surface p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <TerminalIcon className="h-4 w-4 text-primary" />
                桌面与 CLI 实时会话互通
              </div>
              <p className="leading-relaxed text-muted-foreground">
                在 Tauri 原生桌面端可打开多个 `portable-pty` 交互终端；在任意系统终端中执行以下命令可实时同步本会话与审批：
              </p>
              <pre className="rounded-lg bg-code-bg p-2.5 text-[11px] font-mono text-code-fg overflow-x-auto">
                {session ? `vibeone attach ${session.id}` : "vibeone list"}
              </pre>
            </div>
          )}
        </div>
      )}

      {activeTab?.kind === "browser" && (
        <div className="flex flex-1 min-h-0 flex-col p-2.5 gap-2">
          <div className="flex gap-1.5">
            <Input
              value={browserUrl}
              onChange={(e) => setBrowserUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") setActiveBrowserUrl(browserUrl);
              }}
              placeholder="输入预览地址（如 http://127.0.0.1:4173）"
              className="h-8 text-xs font-mono bg-surface"
            />
            <Button size="sm" onClick={() => setActiveBrowserUrl(browserUrl)}>
              访问
            </Button>
            <Button
              size="icon"
              variant="outline"
              className="h-8 w-8 shrink-0"
              onClick={() => void openExternalUrl(activeBrowserUrl)}
              title="在外部系统浏览器中打开"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </div>
          <iframe
            title="工作区网页预览"
            src={activeBrowserUrl}
            className="flex-1 w-full rounded-xl border border-border bg-white"
          />
        </div>
      )}

      {activeTab?.kind === "artifacts" && (
        <ScrollArea className="flex-1 p-3">
          {!session || session.artifacts.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              暂无已保存产物，可在对话回复或文件预览中点击「存为产物」。
            </div>
          ) : (
            <div className="space-y-3">
              {session.artifacts.map((art) => (
                <div
                  key={art.id}
                  className="rounded-xl border border-border bg-surface overflow-hidden text-xs"
                >
                  <div className="flex items-center justify-between px-3 py-2 border-b border-border">
                    <span className="font-medium truncate">{art.title}</span>
                    <button
                      type="button"
                      onClick={() => void client.deleteArtifact(session.id, art.id)}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                      aria-label="删除产物"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <pre className="max-h-48 overflow-auto p-3 text-[11px] font-mono bg-code-bg text-code-fg whitespace-pre-wrap">
                    {art.content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      )}

      {activeTab?.kind === "runs" && (
        <ScrollArea className="flex-1 p-3">
          {!session || session.turns.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              暂无执行记录
            </div>
          ) : (
            <div className="space-y-3">
              {session.turns.map((t, idx) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-border bg-surface p-3 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">第 {idx + 1} 轮</span>
                    <Badge variant="outline">{t.status}</Badge>
                  </div>
                  <div className="text-muted-foreground truncate">{t.userMessage}</div>
                  {t.usage && (
                    <div className="text-[11px] text-muted-foreground font-mono">
                      耗时 {formatDuration(t.usage.durationMs)} · 工具 {t.usage.toolCalls} 次 ·{" "}
                      {t.usage.inputTokens + t.usage.outputTokens} tokens
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      )}

      {activeTab?.kind === "plugin" && activeTab.pluginPanel && (
        <ScrollArea className="flex-1 p-3">
          <activeTab.pluginPanel.Component
            workspaceId={snapshot.workspaces[0]?.id}
            sessionId={session?.id}
            theme={document.documentElement.classList.contains("dark") ? "dark" : "light"}
          />
        </ScrollArea>
      )}
    </aside>
  );
}
