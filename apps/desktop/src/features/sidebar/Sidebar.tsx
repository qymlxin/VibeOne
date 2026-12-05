import { useMemo, useState } from "react";
import {
  AlertCircle,
  Archive,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plug,
  Plus,
  PlusCircle,
  Search,
  Settings,
  Sun,
  Terminal,
  Trash2,
  Users,
  X,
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
import { isMacElectron } from "@/lib/native";
import { cn } from "@/lib/utils";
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
  onOpenArtifacts?: () => void;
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
  width = 252,
  floating = false,
  collapsed = false,
  onToggleCollapse,
  onSelectProject,
  onOpenNewProject,
  onOpenHome,
  onOpenNewSession,
  onOpenArtifacts,
  onSelectSession,
  onSelectGroup,
  onRenameSession,
  onTogglePinSession,
  onArchiveSession,
  onDeleteSession,
  onOpenSettings,
  onToggleTheme,
}: SidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() =>
    new Set(activeProject ? [activeProject.id] : [])
  );
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameText, setRenameText] = useState("");

  const macInset = isMacElectron();

  const nonArchivedSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((s) => {
      if (s.archived) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.workspacePath.toLowerCase().includes(q)
      );
    });
  }, [sessions, query]);

  const toggleProjectExpand = (pid: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };

  const renderSessionRow = (session: SessionSummary, indented = false) => {
    const isActive =
      activeView.kind === "session" && activeView.sessionId === session.id;
    return (
      <div
        key={session.id}
        role="button"
        tabIndex={0}
        onClick={() => onSelectSession(session.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectSession(session.id);
          }
        }}
        className={cn(
          "group relative flex items-center gap-2 rounded-lg py-1.5 text-[13px] transition-colors cursor-pointer",
          indented ? "pl-7 pr-2" : "px-2.5",
          isActive
            ? "bg-surface text-foreground font-medium shadow-2xs"
            : "text-foreground/80 hover:bg-accent"
        )}
      >
        <span className="truncate flex-1">{session.title}</span>

        {/* Trae 风格极简右侧状态指示（运行中蓝点 / 异常红圈叹号 / 置顶图标） */}
        <div className="flex items-center gap-1 shrink-0">
          {session.pinned && (
            <Pin className="h-3 w-3 text-muted-foreground/70 group-hover:hidden" />
          )}
          {session.status === "running" || session.status === "waiting_approval" ? (
            <span className="h-1.5 w-1.5 rounded-full bg-[#2f74ff] animate-pulse group-hover:hidden" />
          ) : session.status === "error" ? (
            <AlertCircle className="h-3.5 w-3.5 text-rose-500/85 group-hover:hidden" />
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                aria-label="会话操作"
                className="hidden group-hover:flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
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
                    置顶对话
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
      </div>
    );
  };

  return (
    <aside
      style={{ width }}
      className={cn(
        "flex h-full shrink-0 flex-col select-none bg-background text-foreground",
        floating &&
          "rounded-r-2xl border-r border-border bg-background/95 shadow-2xl backdrop-blur-md"
      )}
    >
      {/* 顶栏：macOS 红绿灯留白 + 收起/固定图标 + 全局搜索切换 */}
      <div
        className={cn(
          "app-drag-region flex shrink-0 items-center gap-1 px-3",
          macInset ? "h-11 pt-1 pl-20" : "h-10 pt-1"
        )}
      >
        {onToggleCollapse && (
          <Button
            size="icon"
            variant="ghost"
            className="app-no-drag h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={onToggleCollapse}
            title={collapsed ? "固定左侧边栏 (⌘B)" : "收起左侧边栏 (⌘B)"}
            aria-label={collapsed ? "固定左侧边栏" : "收起左侧边栏"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className={cn(
            "app-no-drag h-7 w-7 text-muted-foreground hover:text-foreground",
            searchOpen && "bg-accent text-foreground"
          )}
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setQuery("");
          }}
          title="搜索对话与项目"
          aria-label="搜索对话与项目"
        >
          <Search className="h-4 w-4" />
        </Button>
      </div>

      {/* 按需展开的搜索框 */}
      {searchOpen && (
        <div className="px-3 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索任务、项目或路径…"
              className="h-8 bg-surface pl-8 pr-7 text-xs rounded-lg"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="清除搜索"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 顶部快捷操作区（1:1 复刻 Trae CN Agent 左侧顶部结构） */}
      <div className="px-2.5 pb-2 space-y-1">
        <button
          type="button"
          onClick={onOpenNewSession}
          className={cn(
            "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors cursor-pointer",
            activeView.kind === "new_session"
              ? "bg-surface text-foreground shadow-2xs"
              : "bg-accent/70 text-foreground hover:bg-accent"
          )}
        >
          <span className="inline-flex items-center gap-2">
            <PlusCircle className="h-4 w-4 text-foreground/85" />
            新建任务
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">⌘N</span>
        </button>

        <button
          type="button"
          onClick={onOpenHome}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer",
            activeView.kind === "home"
              ? "bg-surface text-foreground font-medium shadow-2xs"
              : "text-foreground/85 hover:bg-accent"
          )}
        >
          <Users className="h-4 w-4 text-muted-foreground" />
          <span>项目空间</span>
          {groups.length > 0 && (
            <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
              {groups.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpenArtifacts?.()}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-foreground/85 hover:bg-accent transition-colors cursor-pointer"
        >
          <Bookmark className="h-4 w-4 text-muted-foreground" />
          <span>我的产物</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("plugins")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer",
            activeView.kind === "settings" && activeView.page === "plugins"
              ? "bg-surface text-foreground font-medium shadow-2xs"
              : "text-foreground/85 hover:bg-accent"
          )}
        >
          <Plug className="h-4 w-4 text-muted-foreground" />
          <span>插件中心</span>
          <span
            style={{
              backgroundColor: "var(--mint-bg)",
              color: "var(--mint-fg)",
            }}
            className="ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none"
          >
            {pluginCount} 活跃
          </span>
        </button>
      </div>

      {/* 主滚动列表区：Projects 项目树 + 最近对话 */}
      <ScrollArea className="flex-1 px-2.5">
        <div className="space-y-4 py-1.5">
          {/* Projects 项目树区块 */}
          <section className="space-y-0.5">
            <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => setProjectsOpen((v) => !v)}
                className="inline-flex items-center gap-1 font-medium hover:text-foreground cursor-pointer"
              >
                <span>项目</span>
                {projectsOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={onOpenNewProject}
                title="添加项目目录"
                aria-label="添加项目目录"
                className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

            {projectsOpen && (
              <div className="space-y-0.5">
                {projects.map((proj) => {
                  const isExpanded = expandedProjects.has(proj.id);
                  const isSelected = activeProject?.id === proj.id;
                  const projSessions = nonArchivedSessions.filter(
                    (s) =>
                      s.projectId === proj.id ||
                      proj.paths.some((p) => s.workspacePath === p)
                  );
                  return (
                    <div key={proj.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(proj.id);
                          toggleProjectExpand(proj.id);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer",
                          isSelected
                            ? "text-foreground font-medium hover:bg-accent"
                            : "text-foreground/80 hover:bg-accent"
                        )}
                      >
                        {isExpanded ? (
                          <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate flex-1 text-left">{proj.name}</span>
                        {projSessions.length > 0 && (
                          <span className="text-[11px] text-muted-foreground/70 tabular-nums">
                            {projSessions.length}
                          </span>
                        )}
                      </button>
                      {isExpanded && projSessions.length > 0 && (
                        <div className="mt-0.5 space-y-0.5">
                          {projSessions.slice(0, 8).map((s) => renderSessionRow(s, true))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 多 Agent 群聊（若存在） */}
          {groups.length > 0 && (
            <section className="space-y-0.5">
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                协作群聊
              </div>
              {groups.map((g) => {
                const active =
                  activeView.kind === "group" && activeView.groupId === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onSelectGroup(g.id)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer",
                      active
                        ? "bg-surface text-foreground font-medium shadow-2xs"
                        : "text-foreground/80 hover:bg-accent"
                    )}
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate flex-1 text-left">{g.name}</span>
                  </button>
                );
              })}
            </section>
          )}

          {/* 最近对话（对应截图 Default 分组） */}
          <section className="space-y-0.5">
            <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => setRecentOpen((v) => !v)}
                className="inline-flex items-center gap-1 font-medium hover:text-foreground cursor-pointer"
              >
                <span>最近对话</span>
                {recentOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={onOpenNewSession}
                title="新建对话"
                aria-label="新建对话"
                className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {recentOpen && (
              <div className="space-y-0.5">
                {nonArchivedSessions.length === 0 ? (
                  <div className="px-2.5 py-4 text-xs text-muted-foreground">
                    暂无历史对话
                  </div>
                ) : (
                  nonArchivedSessions.map((s) => renderSessionRow(s, false))
                )}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      {/* 底部极简工作台栏（对应截图左下角用户与设置区） */}
      <div className="mt-auto flex items-center justify-between gap-2 px-3 py-2.5 border-t border-border/60">
        <button
          type="button"
          onClick={() => onOpenSettings("general")}
          className="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-accent transition-colors cursor-pointer"
          title="打开设置中心"
        >
          <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
            V
            <span
              className={cn(
                "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-background",
                wsConnected ? "bg-emerald-500" : "bg-amber-500"
              )}
            />
          </span>
          <span className="truncate text-xs font-medium text-foreground">VibeOne</span>
          <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {remote.config.enabled ? "远程" : "Rust"}
          </span>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={onToggleTheme}
            title={effectiveTheme === "dark" ? "切换浅色模式" : "切换深色模式"}
            aria-label="切换主题"
          >
            {effectiveTheme === "dark" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={() => onOpenSettings("general")}
            title="设置中心"
            aria-label="设置"
          >
            <Settings className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* 重命名弹窗 */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(o) => !o && setRenameTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>重命名对话</DialogTitle>
          </DialogHeader>
          <Input
            value={renameText}
            onChange={(e) => setRenameText(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === "Enter" && renameTarget && renameText.trim()) {
                await onRenameSession(renameTarget.id, renameText.trim());
                setRenameTarget(null);
              }
            }}
            placeholder="输入新的对话标题"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                if (renameTarget && renameText.trim()) {
                  await onRenameSession(renameTarget.id, renameText.trim());
                  setRenameTarget(null);
                }
              }}
            >
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
