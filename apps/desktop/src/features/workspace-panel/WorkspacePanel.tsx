import { useCallback, useEffect, useState } from "react";
import {
  FileText,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  Terminal as TerminalIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DaemonClient } from "@/lib/daemon";
import {
  isTauriRuntime,
  listenTerminalEvents,
  terminalClose,
  terminalOpen,
  terminalWrite,
} from "@/lib/native";
import type { WorkspaceGitSummary, WorkspaceTreeEntry } from "@/lib/types";

export function WorkspacePanel({
  client,
  workspacePath,
  sessionId,
}: {
  client: DaemonClient;
  workspacePath: string | null;
  sessionId: string | null;
}) {
  const [files, setFiles] = useState<WorkspaceTreeEntry[]>([]);
  const [git, setGit] = useState<WorkspaceGitSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{
    path: string;
    content: string;
  } | null>(null);

  // PTY 终端状态
  const [termId, setTermId] = useState<string | null>(null);
  const [termOutput, setTermOutput] = useState("");
  const [termCmd, setTermCmd] = useState("");
  const tauriMode = isTauriRuntime();

  const refresh = useCallback(async () => {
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
      // 忽略暂态加载错误
    } finally {
      setLoading(false);
    }
  }, [client, workspacePath]);

  useEffect(() => {
    setSelectedFile(null);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!tauriMode) return;
    let mounted = true;
    let activeId: string | null = null;

    const setup = async () => {
      const unlisten = await listenTerminalEvents(
        (id, data) => {
          if (mounted && id === activeId) {
            setTermOutput((prev) => (prev + data).slice(-16000));
          }
        },
        (id) => {
          if (mounted && id === activeId) {
            setTermOutput((prev) => prev + "\n[终端进程已退出]\n");
            setTermId(null);
          }
        }
      );
      if (workspacePath) {
        try {
          const id = await terminalOpen(workspacePath, 80, 22);
          activeId = id;
          if (mounted) setTermId(id);
        } catch (err) {
          if (mounted) setTermOutput(String(err));
        }
      }
      return unlisten;
    };

    const cleanupPromise = setup();
    return () => {
      mounted = false;
      void cleanupPromise.then((u) => u());
      if (activeId) void terminalClose(activeId);
    };
  }, [tauriMode, workspacePath]);

  const openFilePreview = async (entry: WorkspaceTreeEntry) => {
    if (entry.isDir || !workspacePath) return;
    try {
      const data = await client.workspaceFileContent(workspacePath, entry.path);
      setSelectedFile({ path: data.path, content: data.content });
    } catch (err) {
      setSelectedFile({ path: entry.path, content: String(err) });
    }
  };

  const sendTermCommand = async () => {
    if (!termId || !termCmd) return;
    await terminalWrite(termId, `${termCmd}\r`);
    setTermCmd("");
  };

  if (!workspacePath) {
    return (
      <aside className="hidden xl:flex w-[320px] shrink-0 items-center justify-center border-l border-border bg-background-subtle p-6 text-xs text-muted-foreground">
        选择或新建会话以查看工作区文件与变更
      </aside>
    );
  }

  return (
    <aside className="flex w-[330px] shrink-0 flex-col border-l border-border bg-background-subtle">
      <Tabs defaultValue="files" className="flex h-full flex-col">
        <div className="flex h-13 shrink-0 items-center justify-between border-b border-border px-3">
          <TabsList>
            <TabsTrigger value="files">文件</TabsTrigger>
            <TabsTrigger value="git">
              变更
              {git?.changes.length ? (
                <Badge variant="default" className="ml-0.5 px-1.5 py-0 text-[10px]">
                  {git.changes.length}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="terminal">终端</TabsTrigger>
          </TabsList>

          <Button
            size="icon"
            variant="ghost"
            onClick={() => void refresh()}
            aria-label="刷新工作区状态"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {/* 文件树与预览 */}
        <TabsContent value="files" className="flex-1 min-h-0 flex flex-col">
          <ScrollArea className={selectedFile ? "h-1/2 border-b border-border" : "flex-1"}>
            <div className="p-2 space-y-0.5">
              {files.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted-foreground">
                  工作区暂无文件
                </div>
              ) : (
                files.map((entry) => (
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
                ))
              )}
            </div>
          </ScrollArea>

          {selectedFile && (
            <div className="flex-1 min-h-0 flex flex-col bg-code-bg text-code-fg">
              <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px] font-mono">
                <span className="truncate">{selectedFile.path}</span>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  关闭
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-3 text-[11px] leading-5 font-mono whitespace-pre">
                {selectedFile.content || "（空文件）"}
              </pre>
            </div>
          )}
        </TabsContent>

        {/* Git 状态与 Diff */}
        <TabsContent value="git" className="flex-1 min-h-0 flex flex-col">
          <ScrollArea className="flex-1 p-3">
            {!git?.isRepo ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                当前目录不是 Git 仓库
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <GitBranch className="h-3.5 w-3.5 text-primary" />
                    {git.branch}
                  </span>
                  <Badge variant={git.dirty ? "warning" : "success"}>
                    {git.dirty ? "存在修改" : "工作区干净"}
                  </Badge>
                </div>

                {git.changes.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    暂无未提交文件变更
                  </div>
                ) : (
                  git.changes.map((ch) => (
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
                        <pre className="max-h-40 overflow-auto border-t border-border bg-code-bg p-2 text-[10px] font-mono text-code-fg whitespace-pre">
                          {ch.diff}
                        </pre>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </ScrollArea>
        </TabsContent>

        {/* PTY 交互终端与 CLI 互通面板 */}
        <TabsContent value="terminal" className="flex-1 min-h-0 flex flex-col p-3 gap-2">
          {tauriMode ? (
            <>
              <pre className="flex-1 overflow-auto rounded-lg border border-border bg-code-bg p-2.5 text-[11px] font-mono text-code-fg whitespace-pre-wrap">
                {termOutput || "正在初始化 Rust portable-pty 交互终端…"}
              </pre>
              <div className="flex gap-1.5">
                <Input
                  value={termCmd}
                  onChange={(e) => setTermCmd(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void sendTermCommand();
                  }}
                  placeholder={sessionId ? `试试 vibeone attach ${sessionId.slice(0, 8)}` : "输入终端命令…"}
                  className="h-8 text-xs font-mono bg-surface"
                />
                <Button size="sm" onClick={() => void sendTermCommand()}>
                  执行
                </Button>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-border bg-surface p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <TerminalIcon className="h-4 w-4 text-primary" />
                桌面与 CLI 实时会话互通
              </div>
              <p className="leading-relaxed text-muted-foreground">
                在 Tauri 原生桌面应用中此处将直接启动内置 Rust 交互终端；在任意外部终端中也可执行以下命令实时接管当前会话：
              </p>
              <pre className="rounded-lg bg-code-bg p-2.5 text-[11px] font-mono text-code-fg overflow-x-auto">
                {sessionId ? `vibeone attach ${sessionId}` : "vibeone list"}
              </pre>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </aside>
  );
}
