import { useMemo, useState } from "react";
import {
  Archive,
  FolderPlus,
  Home,
  MessageSquarePlus,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plug,
  Plus,
  Search,
  Settings,
  Sun,
  Terminal,
  Trash2,
  Users,
  Wifi,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { isMacElectron } from "@/lib/native";
import { cn, formatTimeAgo } from "@/lib/utils";
import type {
  Project,
  RemoteStatus,
  SessionSummary,
  SpaceGroup,
} from "@/lib/types";

interface SidebarProps {
  projects: Project[];
  activeProject: Project | null;
  sessions: SessionSummary[];
  groups: SpaceGroup[];
  activeView:
    | { kind: "home" }
    | { kind: "new_session" }
    | { kind: "session"; sessionId: string }
    | { kind: "group"; groupId: string }
    | { kind: "settings"; page: string };
  wsConnected: boolean;
  remote: RemoteStatus;
  pluginCount: number;
  effectiveTheme: "light" | "dark";
  width?: number;
  floating?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenNewProject: () => void;
  onOpenHome: () => void;
  onOpenNewSession: () => void;
  onCreateQuickAgent: () => void;
  onCreateQuickGroup: () => void;
  onSelectSession: (id: string) => void;
  onSelectGroup: (id: string) => void;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onTogglePinSession: (id: string, pinned: boolean) => Promise<void>;
  onArchiveSession: (id: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onOpenSettings: (page?: string) => void;
  onToggleTheme: () => void;
}

export function Sidebar({
  projects,
  activeProject,
  sessions,
  groups,
  activeView,
  wsConnected,
  remote,
  pluginCount,
  effectiveTheme,
  width = 264,
  floating = false,
  collapsed = false,
  onToggleCollapse,
  onSelectProject,
  onOpenNewProject,
  onOpenHome,
  onOpenNewSession,
  onCreateQuickAgent,
  onCreateQuickGroup,
  onSelectSession,
  onSelectGroup,
  onRenameSession,
  onTogglePinSession,
  onArchiveSession,
  onDeleteSession,
  onOpenSettings,
  onToggleTheme,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameText, setRenameText] = useState("");

  const visibleSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((s) => {
      if (s.archived) return false;
      if (activeProject && s.projectId && s.projectId !== activeProject.id) {
        return false;
      }
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.workspacePath.toLowerCase().includes(q)
      );
    });
  }, [sessions, activeProject, query]);

  const pinnedSessions = useMemo(
    () => visibleSessions.filter((s) => s.pinned),
    [visibleSessions]
  );
  const regularSessions = useMemo(
    () => visibleSessions.filter((s) => !s.pinned),
    [visibleSessions]
  );

  const visibleGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups.filter((g) => {
      if (activeProject && g.projectId !== activeProject.id) return false;
      if (!q) return true;
      return g.name.toLowerCase().includes(q);
    });
  }, [groups, activeProject, query]);

  const renderSessionRow = (session: SessionSummary) => {
    const isActive =
      activeView.kind === "session" && activeView.sessionId === session.id;
    return (
      <div
        key={session.id}
        className={cn(
          "group relative flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer",
          isActive
            ? "bg-surface text-foreground shadow-xs border border-border"
            : "text-muted-foreground hover:bg-surface/65 hover:text-foreground border border-transparent"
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
        <div className="relative">
          <SessionAvatar
            label={session.title}
            color={session.avatarColor}
            shape={session.avatarShape}
            size="sm"
          />
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-background-subtle",
              session.status === "running"
                ? "bg-primary animate-pulse"
                : session.status === "waiting_approval"
                  ? "bg-amber-500 animate-pulse"
                  : session.status === "error"
                    ? "bg-destructive"
                    : "bg-emerald-500/80"
            )}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-xs font-medium text-foreground">
              {session.title}
            </span>
            {session.queueCount > 0 && (
              <span className="shrink-0 rounded bg-accent px-1 text-[9px] font-mono text-accent-foreground">
                +{session.queueCount}
              </span>
            )}
          </div>
          <div className="truncate text-[10px] text-muted-foreground">
            {formatTimeAgo(session.updatedAt)} · {session.turnCount} 轮
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`操作 ${session.title}`}
              onClick={(e) => e.stopPropagation()}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-1 text-muted-foreground hover:bg-surface-elevated hover:text-foreground cursor-pointer"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                void onTogglePinSession(session.id, !session.pinned);
              }}
            >
              {session.pinned ? (
                <>
                  <PinOff className="h-3.5 w-3.5" />
                  取消置顶
                </>
              ) : (
                <>
                  <Pin className="h-3.5 w-3.5" />
                  置顶会话
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                setRenameTarget(session);
                setRenameText(session.title);
              }}
            >
              <Pencil className="h-3.5 w-3.5" />
              重命名
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                void navigator.clipboard?.writeText(`vibeone attach ${session.id}`);
              }}
            >
              <Terminal className="h-3.5 w-3.5" />
              复制 CLI 接管命令
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                void onArchiveSession(session.id);
              }}
            >
              <Archive className="h-3.5 w-3.5" />
              归档会话
            </DropdownMenuItem>
            <div className="my-1 h-px bg-border" />
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                void onDeleteSession(session.id);
              }}
              className="text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
              彻底删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const macInset = isMacElectron();

  return (
    <aside
      style={{ width }}
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-background-subtle select-none",
        floating && "rounded-r-2xl shadow-2xl bg-background-subtle/95 backdrop-blur-md"
      )}
    >
      {/* macOS 原生红绿灯拖拽条 + Trae SOLO 风格收起/固定控制 */}
      <div
        className={cn(
          "app-drag-region flex shrink-0 items-center justify-between px-3",
          macInset ? "h-10 pt-1 pl-20" : "h-9 border-b border-border/50"
        )}
      >
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground/90">
          VibeOne
        </span>
        {onToggleCollapse && (
          <Button
            size="icon"
            variant="ghost"
            className="app-no-drag h-6 w-6 text-muted-foreground hover:text-foreground"
            onClick={onToggleCollapse}
            title={collapsed ? "固定左侧边栏 (⌘B)" : "收起左侧边栏 (⌘B)"}
            aria-label={collapsed ? "固定左侧边栏" : "收起左侧边栏"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </Button>
        )}
      </div>

      {/* 项目切换与多功能新建菜单 */}
      <div className="px-3 pb-3 pt-2 space-y-2.5">
        <ProjectSwitcher
          projects={projects}
          activeProject={activeProject}
          onSelectProject={onSelectProject}
          onNewProject={onOpenNewProject}
        />

        <div className="flex items-center gap-1.5">
          <Button
            variant={activeView.kind === "home" ? "secondary" : "ghost"}
            size="sm"
            className="flex-1 justify-start"
            onClick={onOpenHome}
          >
            <Home className="h-3.5 w-3.5 text-primary" />
            项目空间
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" aria-label="新建选项">
                <Plus className="h-3.5 w-3.5" />
                新建
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onOpenNewSession}>
                <MessageSquarePlus className="h-3.5 w-3.5" />
                新建对话
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onCreateQuickAgent}>
                <Users className="h-3.5 w-3.5" />
                新建空间 Agent
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onCreateQuickGroup}>
                <Users className="h-3.5 w-3.5" />
                新建多 Agent 群聊
              </DropdownMenuItem>
              <div className="my-1 h-px bg-border" />
              <DropdownMenuItem onClick={onOpenNewProject}>
                <FolderPlus className="h-3.5 w-3.5" />
                新建工程项目…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索对话、群聊或路径…"
            className="h-8 pl-8 text-xs bg-surface"
          />
        </div>
      </div>

      <Separator />

      {/* 置顶会话、多 Agent 群聊与最近会话 */}
      <ScrollArea className="flex-1 px-2 py-2">
        <div className="space-y-4">
          {pinnedSessions.length > 0 && (
            <section className="space-y-1">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                置顶对话
              </div>
              {pinnedSessions.map(renderSessionRow)}
            </section>
          )}

          {visibleGroups.length > 0 && (
            <section className="space-y-1">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                多 Agent 协作群聊
              </div>
              {visibleGroups.map((group) => {
                const isActive =
                  activeView.kind === "group" && activeView.groupId === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => onSelectGroup(group.id)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer",
                      isActive
                        ? "bg-surface text-foreground shadow-xs border border-border"
                        : "text-muted-foreground hover:bg-surface/65 hover:text-foreground border border-transparent"
                    )}
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                      <Users className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-foreground">
                        {group.name}
                      </div>
                      <div className="truncate text-[10px] text-muted-foreground">
                        {group.memberAgentIds.length} 位成员 · {group.messages.length} 条消息
                      </div>
                    </div>
                  </button>
                );
              })}
            </section>
          )}

          <section className="space-y-1">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              最近对话
            </div>
            {regularSessions.length === 0 && pinnedSessions.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                暂无会话，点击右上角「新建」开始
              </div>
            ) : (
              regularSessions.map(renderSessionRow)
            )}
          </section>
        </div>
      </ScrollArea>

      <Separator />

      {/* 底部工具与连接状态 */}
      <div className="p-2.5 space-y-1.5">
        <div className="grid grid-cols-3 gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="justify-center px-1.5"
            onClick={() => onOpenSettings("plugins")}
          >
            <Plug className="h-3.5 w-3.5" />
            <span>插件({pluginCount})</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="justify-center px-1.5"
            onClick={() => onOpenSettings("general")}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>设置</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="justify-center px-1.5"
            onClick={onToggleTheme}
            aria-label="切换亮暗主题"
          >
            {effectiveTheme === "dark" ? (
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
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                wsConnected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
              )}
            />
            <span className="truncate text-muted-foreground">
              {wsConnected ? "Daemon 互通中" : "重连中…"}
            </span>
          </div>
          {remote.listenUrl && (
            <button
              type="button"
              onClick={() => onOpenSettings("remote")}
              className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline cursor-pointer shrink-0"
              title={remote.listenUrl}
            >
              <Wifi className="h-3 w-3" />
              远程已开
            </button>
          )}
        </div>
      </div>

      {/* 重命名弹窗 */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>重命名对话</DialogTitle>
          </DialogHeader>
          <form
            className="p-5 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!renameTarget || !renameText.trim()) return;
              await onRenameSession(renameTarget.id, renameText.trim());
              setRenameTarget(null);
            }}
          >
            <Input
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              placeholder="输入新标题…"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRenameTarget(null)}
              >
                取消
              </Button>
              <Button type="submit" size="sm">
                保存
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
