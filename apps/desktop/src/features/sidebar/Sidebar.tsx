import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Bell,
  Bookmark,
  ChevronRight,
  Crown,
  FolderOpen,
  FolderPlus,
  Home,
  Monitor,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plug,
  Plus,
  Search,
  Settings2,
  Shield,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Brand } from "@/components/ui/brand";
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
import { SessionAvatar } from "@/components/ui/session-avatar";
import { cn } from "@/lib/utils";
import type {
  Project,
  RemoteStatus,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
} from "@/lib/types";

interface SidebarProps {
  projects: Project[];
  activeProject: Project | null;
  sessions: SessionSummary[];
  spaceAgents: SpaceAgent[];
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
  themeMode: string;
  effectiveTheme: "light" | "dark";
  width?: number;
  floating?: boolean;
  onSelectProject: (projectId: string) => void;
  onOpenNewProject: () => void;
  onOpenHome: () => void;
  onOpenNewSession: (projectId?: string) => void;
  onOpenArtifacts?: () => void;
  onSelectSession: (id: string) => void;
  onSelectGroup: (id: string) => void;
  onPromoteSession?: (session: SessionSummary) => void;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onTogglePinSession: (id: string, pinned: boolean) => Promise<void>;
  onArchiveSession: (id: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onOpenSettings: (page?: string) => void;
  onChangeTheme: (theme: string) => void;
}

/**
 * 重构前经典左侧会话栏（Editorial Cobalt 紧凑优化版）：
 * - 顶部：品牌名 + 「+」新建下拉（新对话 / 新项目 / 项目空间）
 * - 快捷区：固定首页按钮 + 内联 `⌘K` 搜索框 + 待审批/产物/插件单行紧凑入口
 * - 主列表：按项目分组的可折叠会话树（带 22px SessionAvatar 彩色头像与柔和钴蓝选中态）+ 未归类最近会话
 * - 底部：工作主机在线状态 + 设置入口 + 亮/暗/跟随系统主题选择器
 */
export function Sidebar({
  projects,
  activeProject,
  sessions,
  spaceAgents,
  groups,
  activeView,
  wsConnected,
  remote,
  pluginCount,
  themeMode,
  effectiveTheme,
  width = 228,
  floating = false,
  onSelectProject,
  onOpenNewProject,
  onOpenHome,
  onOpenNewSession,
  onOpenArtifacts,
  onSelectSession,
  onSelectGroup,
  onPromoteSession,
  onRenameSession,
  onTogglePinSession,
  onArchiveSession,
  onDeleteSession,
  onOpenSettings,
  onChangeTheme,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameText, setRenameText] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  // ⌘K 全局聚焦侧边栏搜索框（还原原版快捷键）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const waitingSessions = useMemo(
    () => nonArchivedSessions.filter((s) => s.status === "waiting_approval"),
    [nonArchivedSessions]
  );

  // 按项目归组会话 + 收集未归属任何项目的独立会话
  const { projectGroups, orphanSessions } = useMemo(() => {
    const assigned = new Set<string>();
    const pg = projects.map((proj) => {
      const list = nonArchivedSessions.filter((s) => {
        const hit =
          s.projectId === proj.id ||
          proj.paths.some((p) => s.workspacePath === p);
        if (hit) assigned.add(s.id);
        return hit;
      });
      return { project: proj, sessions: list };
    });
    const orphans = nonArchivedSessions.filter((s) => !assigned.has(s.id));
    return { projectGroups: pg, orphanSessions: orphans };
  }, [projects, nonArchivedSessions]);

  const toggleProjectCollapse = (pid: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of spaceAgents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [spaceAgents]);

  const renderSessionRow = (session: SessionSummary) => {
    const isActive =
      activeView.kind === "session" && activeView.sessionId === session.id;
    const boundAgent = agentBySessionId.get(session.id) ?? null;
    const isProtectedMaster = Boolean(boundAgent?.isMaster);
    const kindPrefix = boundAgent
      ? boundAgent.isMaster
        ? "Master"
        : "Agent"
      : "单聊";
    const statusLabel =
      session.status === "running"
        ? "执行中"
        : session.status === "waiting_approval"
          ? "待确认"
          : session.status === "error"
            ? "异常"
            : `${kindPrefix} · ${session.turnCount} 轮`;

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
          "group relative flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors cursor-pointer",
          isActive
            ? "bg-[var(--selected)] text-foreground font-medium"
            : "text-foreground/80 hover:bg-accent hover:text-foreground"
        )}
      >
        <SessionAvatar
          label={boundAgent?.name || session.title}
          color={boundAgent?.avatarColor || session.avatarColor}
          shape={boundAgent?.avatarShape || session.avatarShape}
          size="sm"
          variant={boundAgent ? "agent" : "direct"}
          isMaster={isProtectedMaster}
          animated={Boolean(boundAgent)}
        />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[12px]">{session.title}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="truncate">{statusLabel}</span>
            {session.pinned && <Pin className="h-2.5 w-2.5 shrink-0 opacity-75" />}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {session.status === "running" ? (
            <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse group-hover:hidden" />
          ) : session.status === "waiting_approval" ? (
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse group-hover:hidden" />
          ) : session.status === "error" ? (
            <AlertCircle className="h-3 w-3 text-destructive group-hover:hidden" />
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
            <DropdownMenuContent align="end" className="w-44">
              {!boundAgent && onPromoteSession && (
                <>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      onPromoteSession(session);
                    }}
                    className="text-primary"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    转为 Agent（设置预设）
                  </DropdownMenuItem>
                  <div className="my-1 h-px bg-border" />
                </>
              )}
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
              {isProtectedMaster ? (
                <>
                  <div className="my-1 h-px bg-border" />
                  <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                    <Shield className="h-3.5 w-3.5 shrink-0" />
                    <span>Master 会话不可删除</span>
                  </div>
                </>
              ) : (
                <>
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
                </>
              )}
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
        "flex h-full shrink-0 flex-col select-none bg-[var(--sidebar)] text-foreground",
        floating
          ? "border-r border-border shadow-2xl"
          : "border-r border-border"
      )}
    >
      {/* 顶部品牌 + 「+」新建菜单（紧凑高度，使用官方 VibeOne Logo） */}
      <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
        <Brand markClassName="h-[18px] w-[18px]" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="新建会话或项目"
              title="新建会话或项目"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => onOpenNewSession()}>
              <Plus className="h-3.5 w-3.5" />
              <span>新建对话</span>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">⌘N</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onOpenNewProject}>
              <FolderPlus className="h-3.5 w-3.5" />
              <span>新建项目</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onOpenHome}>
              <Users className="h-3.5 w-3.5" />
              <span>项目空间与协作</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* 固定首页 + 内联 ⌘K 搜索框 + 紧凑快捷导航 */}
      <div className="px-2.5 pb-1.5 space-y-1">
        <button
          type="button"
          onClick={onOpenHome}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer",
            activeView.kind === "home"
              ? "bg-[var(--selected)] text-[var(--selected-fg)]"
              : "text-foreground/80 hover:bg-accent hover:text-foreground"
          )}
        >
          <Home className="h-3.5 w-3.5 shrink-0" />
          <span>首页</span>
          {groups.length > 0 && (
            <span className="ml-auto text-[10.5px] text-muted-foreground tabular-nums">
              {groups.length} Team
            </span>
          )}
        </button>

        {/* 经典内联 ⌘K 搜索框 */}
        <label className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2 py-1 text-muted-foreground focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition-all">
          <Search className="h-3.5 w-3.5 shrink-0 opacity-75" />
          <input
            ref={searchInputRef}
            aria-label="搜索会话"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索会话"
            className="w-full min-w-0 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus-visible:shadow-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清除搜索"
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          ) : (
            <kbd className="shrink-0 font-mono text-[10px] text-muted-foreground/75">⌘K</kbd>
          )}
        </label>

        {/* 紧凑快捷工具条（待确认审批 + 产物 + 插件中心） */}
        <div className="flex items-center gap-1 pt-0.5">
          {waitingSessions.length > 0 && (
            <button
              type="button"
              onClick={() => onSelectSession(waitingSessions[0].id)}
              className="flex flex-1 items-center justify-center gap-1 rounded-md bg-amber-500/12 px-1.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 cursor-pointer transition-colors"
              title="跳转至待确认审批的会话"
            >
              <Bell className="h-3 w-3 shrink-0" />
              <span>待审批 {waitingSessions.length}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenArtifacts?.()}
            className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer transition-colors"
            title="打开已保存的产物面板"
          >
            <Bookmark className="h-3 w-3 shrink-0" />
            <span>产物</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenSettings("plugins")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] cursor-pointer transition-colors",
              activeView.kind === "settings" && activeView.page === "plugins"
                ? "bg-[var(--selected)] text-[var(--selected-fg)] font-medium"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
            title="打开插件中心"
          >
            <Plug className="h-3 w-3 shrink-0" />
            <span>插件</span>
            {pluginCount > 0 && (
              <span className="font-mono text-[10px] opacity-80">{pluginCount}</span>
            )}
          </button>
        </div>
      </div>

      {/* 主会话列表滚动区：按项目分组 + 协作群聊 + 独立最近会话 */}
      <ScrollArea className="flex-1 px-2">
        <div className="space-y-2.5 py-1.5">
          {/* 按项目归组 */}
          {projectGroups.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground">
                <span>项目与会话</span>
                <button
                  type="button"
                  onClick={onOpenNewProject}
                  title="新建或导入项目"
                  aria-label="新建项目"
                  className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <FolderPlus className="h-3 w-3" />
                </button>
              </div>

              {projectGroups.map(({ project, sessions: projSessions }) => {
                const expanded =
                  Boolean(query.trim()) || !collapsedProjects.has(project.id);
                const isSelectedProject = activeProject?.id === project.id;

                return (
                  <section key={project.id} className="space-y-0.5">
                    <div className="group/proj flex items-center gap-0.5 rounded-md pr-1 hover:bg-accent/70 transition-colors">
                      <button
                        type="button"
                        onClick={() => toggleProjectCollapse(project.id)}
                        aria-expanded={expanded}
                        title={project.paths.join("\n")}
                        className={cn(
                          "flex flex-1 min-w-0 items-center gap-1.5 px-1.5 py-1 text-left text-[12px] font-medium cursor-pointer",
                          isSelectedProject ? "text-foreground" : "text-foreground/80"
                        )}
                      >
                        <ChevronRight
                          className={cn(
                            "h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150",
                            expanded && "rotate-90"
                          )}
                        />
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate flex-1">{project.name}</span>
                        <span className="text-[10.5px] font-normal text-muted-foreground tabular-nums">
                          {projSessions.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectProject(project.id)}
                        title={`进入项目空间「${project.name}」`}
                        aria-label={`进入项目空间 ${project.name}`}
                        className="hidden group-hover/proj:inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
                      >
                        <Users className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenNewSession(project.id)}
                        title={`在「${project.name}」中新建对话`}
                        aria-label={`在项目 ${project.name} 新建对话`}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>

                    {expanded && (
                      <div className="space-y-0.5 pl-1.5">
                        {projSessions.length > 0 ? (
                          projSessions.map(renderSessionRow)
                        ) : (
                          <div className="px-2.5 py-1 text-[11px] text-muted-foreground/75">
                            暂无对话，点击 + 开始
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {/* Agent Team 列表（如有） */}
          {groups.length > 0 && (
            <section className="space-y-0.5">
              <div className="px-1.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground">
                Agent Team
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
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] transition-colors cursor-pointer",
                      active
                        ? "bg-[var(--selected)] text-foreground font-medium"
                        : "text-foreground/80 hover:bg-accent"
                    )}
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate flex-1 text-left">{g.name}</span>
                    <Crown className="h-3 w-3 shrink-0 text-amber-500/80" />
                  </button>
                );
              })}
            </section>
          )}

          {/* 未归属具体项目的最近会话 */}
          {orphanSessions.length > 0 && (
            <section className="space-y-0.5">
              <div className="flex items-center justify-between px-1.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground">
                <span>其他对话</span>
                <button
                  type="button"
                  onClick={() => onOpenNewSession()}
                  title="新建对话"
                  className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-0.5">
                {orphanSessions.map(renderSessionRow)}
              </div>
            </section>
          )}

          {nonArchivedSessions.length === 0 && projectGroups.length === 0 && (
            <p className="px-2.5 py-6 text-center text-xs text-muted-foreground">
              {query ? "没有匹配的会话" : "点击右上角 + 开始新任务"}
            </p>
          )}
        </div>
      </ScrollArea>

      {/* 底部经典工作主机状态 + 设置与主题选择（紧凑双行） */}
      <div className="mt-auto border-t border-border px-2.5 py-2 space-y-1.5">
        <div className="flex items-center gap-2 px-1">
          <span
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              wsConnected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
            )}
          />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[11.5px] font-medium text-foreground">
              工作主机
            </div>
            <div className="truncate text-[10px] text-muted-foreground">
              {wsConnected
                ? remote.config.enabled
                  ? "本机 · 远程已开启"
                  : "本机 · 已连接"
                : "正在重连…"}
            </div>
          </div>
          <Monitor className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </div>

        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => onOpenSettings("general")}
            aria-label="连接与设置"
            title="设置中心"
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-colors cursor-pointer",
              activeView.kind === "settings"
                ? "bg-[var(--selected)] text-[var(--selected-fg)] font-medium"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>设置</span>
          </button>

          <label className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer">
            {effectiveTheme === "dark" ? (
              <Moon className="h-3 w-3 shrink-0" />
            ) : (
              <Sun className="h-3 w-3 shrink-0" />
            )}
            <select
              aria-label="主题模式"
              value={themeMode}
              onChange={(e) => onChangeTheme(e.target.value)}
              className="bg-transparent text-[11px] text-inherit focus:outline-none focus-visible:shadow-none cursor-pointer"
            >
              <option value="system">跟随系统</option>
              <option value="light">亮色</option>
              <option value="dark">暗色</option>
            </select>
          </label>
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
