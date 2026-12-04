import { useMemo, useState } from "react";
import {
  FolderPlus,
  MessageSquarePlus,
  Moon,
  Plug,
  Search,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { cn, formatTimeAgo } from "@/lib/utils";
import type { SessionSummary, Workspace } from "@/lib/types";

interface SidebarProps {
  workspaces: Workspace[];
  sessions: SessionSummary[];
  activeSessionId: string | null;
  wsConnected: boolean;
  pluginCount: number;
  theme: "light" | "dark";
  onSelectSession: (id: string) => void;
  onNewSession: (workspacePath?: string) => void;
  onDeleteSession: (id: string) => void;
  onAddWorkspace: () => void;
  onOpenPlugins: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export function Sidebar({
  workspaces,
  sessions,
  activeSessionId,
  wsConnected,
  pluginCount,
  theme,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onAddWorkspace,
  onOpenPlugins,
  onOpenSettings,
  onToggleTheme,
}: SidebarProps) {
  const [query, setQuery] = useState("");

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.workspacePath.toLowerCase().includes(q)
    );
  }, [sessions, query]);

  const workspaceMap = useMemo(() => {
    const map = new Map<string, Workspace>();
    for (const w of workspaces) map.set(w.path, w);
    return map;
  }, [workspaces]);

  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-r border-border bg-background-subtle select-none">
      {/* 品牌头部与快速操作 */}
      <div className="flex items-center justify-between px-3.5 pt-3.5 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground text-xs font-bold shadow-xs">
            V2
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight">VibeOne</div>
            <div className="text-[10px] text-muted-foreground">Rust 微内核工作台</div>
          </div>
        </div>
        <Button
          size="icon"
          variant="ghost"
          onClick={onAddWorkspace}
          title="添加工作区目录"
          aria-label="添加工作区目录"
        >
          <FolderPlus className="h-4 w-4" />
        </Button>
      </div>

      <div className="px-3 pb-2.5 space-y-2">
        <Button
          className="w-full justify-start"
          onClick={() => onNewSession(workspaces[0]?.path)}
        >
          <MessageSquarePlus className="h-4 w-4" />
          新建对话
        </Button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索会话或工作区…"
            className="h-8 pl-8 text-xs bg-surface"
          />
        </div>
      </div>

      <Separator />

      {/* 会话列表 */}
      <ScrollArea className="flex-1 px-2 py-2">
        {filteredSessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
            {sessions.length === 0 ? "暂无会话，点击上方按钮开始" : "没有匹配的会话"}
          </div>
        ) : (
          <div className="space-y-1">
            {filteredSessions.map((session) => {
              const isActive = session.id === activeSessionId;
              const wsName =
                workspaceMap.get(session.workspacePath)?.name ??
                session.workspacePath.split("/").pop() ??
                "工作区";
              return (
                <div
                  key={session.id}
                  className={cn(
                    "group relative flex items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer",
                    isActive
                      ? "bg-surface text-foreground shadow-xs border border-border"
                      : "text-muted-foreground hover:bg-surface/60 hover:text-foreground border border-transparent"
                  )}
                  onClick={() => onSelectSession(session.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectSession(session.id);
                    }
                  }}
                >
                  <span
                    className={cn(
                      "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                      session.status === "running"
                        ? "bg-primary animate-pulse"
                        : session.status === "waiting_approval"
                          ? "bg-amber-500 animate-pulse"
                          : session.status === "error"
                            ? "bg-destructive"
                            : "bg-muted-foreground/40"
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">
                      {session.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      <span className="truncate max-w-[110px]">{wsName}</span>
                      <span>·</span>
                      <span className="shrink-0">{formatTimeAgo(session.updatedAt)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="删除会话"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(session.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive transition-opacity cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>

      <Separator />

      {/* 底部工具栏与 Daemon 互通状态 */}
      <div className="p-2.5 space-y-1.5">
        <div className="grid grid-cols-3 gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="justify-center px-2"
            onClick={onOpenPlugins}
          >
            <Plug className="h-3.5 w-3.5" />
            <span>插件 ({pluginCount})</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="justify-center px-2"
            onClick={onOpenSettings}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>设置</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="justify-center px-2"
            onClick={onToggleTheme}
            aria-label="切换亮暗主题"
          >
            {theme === "dark" ? (
              <>
                <Sun className="h-3.5 w-3.5" />
                <span>亮色</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5" />
                <span>暗色</span>
              </>
            )}
          </Button>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11px]">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                wsConnected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
              )}
            />
            <span className="text-muted-foreground">
              {wsConnected ? "Daemon 已连接 · CLI 可互通" : "正在重连 Daemon…"}
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
