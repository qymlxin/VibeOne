import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Bell,
  Bookmark,
  ChevronRight,
  Crown,
  FolderOpen,
  FolderPlus,
  Home,
  Layers,
  MessageSquare,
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
  AgentProfile,
  Project,
  RemoteStatus,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
} from "@/lib/types";
import type { CreateSessionKind } from "@/features/chat/CreateSessionDialog";

export type SidebarSpaceScope =
  | { kind: "project"; projectId: string }
  | { kind: "team"; groupId: string }
  | null;

interface SidebarProps {
  projects: Project[];
  activeProject: Project | null;
  sessions: SessionSummary[];
  spaceAgents: SpaceAgent[];
  groups: SpaceGroup[];
  profiles?: AgentProfile[];
  sidebarSpace?: SidebarSpaceScope;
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
  onEnterSpace?: (scope: SidebarSpaceScope) => void;
  onOpenNewProject: () => void;
  onOpenHome: () => void;
  onOpenNewSession: (opts?: {
    projectId?: string;
    kind?: CreateSessionKind;
    joinTeamId?: string;
  }) => void;
  onOpenArtifacts?: () => void;
  onOpenCode?: () => void;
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
  profiles = [],
  sidebarSpace = null,
  activeView,
  wsConnected,
  remote,
  pluginCount,
  themeMode,
  effectiveTheme,
  width = 228,
  floating = false,
  onSelectProject,
  onEnterSpace,
  onOpenNewProject,
  onOpenHome,
  onOpenNewSession,
  onOpenArtifacts,
  onOpenCode,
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

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of spaceAgents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [spaceAgents]);

  // 按项目归组会话（每个项目内将默认 Master 指挥官置顶，再按置顶与时间排序）+ 收集未归属任何项目的独立会话
  const { projectGroups, orphanSessions } = useMemo(() => {
    const assigned = new Set<string>();
    const sortProjSessions = (list: SessionSummary[]) =>
      [...list].sort((a, b) => {
        const aMaster = agentBySessionId.get(a.id)?.isMaster ? 1 : 0;
        const bMaster = agentBySessionId.get(b.id)?.isMaster ? 1 : 0;
        if (aMaster !== bMaster) return bMaster - aMaster;
        if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
        return b.updatedAt - a.updatedAt;
      });
    const pg = projects.map((proj) => {
      const list = nonArchivedSessions.filter((s) => {
        const hit =
          s.projectId === proj.id ||
          proj.paths.some((p) => s.workspacePath === p);
        if (hit) assigned.add(s.id);
        return hit;
      });
      return { project: proj, sessions: sortProjSessions(list) };
    });
    const orphans = nonArchivedSessions.filter((s) => !assigned.has(s.id));
    return { projectGroups: pg, orphanSessions: orphans };
  }, [projects, nonArchivedSessions, agentBySessionId]);

  const toggleProjectCollapse = (pid: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };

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
      {sidebarSpace ? (
        (() => {
          const isTeamSpace = sidebarSpace.kind === "team";
          const scopedTeam = isTeamSpace
            ? groups.find((g) => g.id === sidebarSpace.groupId) ?? null
            : null;
          const scopedProject = isTeamSpace
            ? projects.find((p) => p.id === scopedTeam?.projectId) ?? activeProject
            : projects.find((p) => p.id === sidebarSpace.projectId) ?? activeProject;

          const spaceTitle = isTeamSpace
            ? scopedTeam?.name ?? "Agent Team 空间"
            : scopedProject?.name ?? "项目空间";

          const spaceMaster = isTeamSpace
            ? spaceAgents.find(
                (a) =>
                  a.id === scopedTeam?.masterAgentId ||
                  (a.isMaster && a.teamId === scopedTeam?.id)
              ) ?? null
            : spaceAgents.find(
                (a) =>
                  a.projectId === scopedProject?.id &&
                  a.isMaster &&
                  !a.teamId
              ) ?? null;

          const spaceMembers = (
            isTeamSpace
              ? spaceAgents.filter(
                  (a) =>
                    !a.isMaster &&
                    Boolean(scopedTeam?.memberAgentIds.includes(a.id))
                )
              : spaceAgents.filter(
                  (a) => a.projectId === scopedProject?.id && !a.isMaster
                )
          ).filter((a) => {
            const q = query.trim().toLowerCase();
            if (!q) return true;
            return (
              a.name.toLowerCase().includes(q) ||
              a.role.toLowerCase().includes(q)
            );
          });

          const spaceTeams = isTeamSpace
            ? []
            : groups.filter((g) => g.projectId === scopedProject?.id);

          const modelLabelFor = (agent: SpaceAgent) => {
            const sess = agent.sessionId
              ? sessions.find((s) => s.id === agent.sessionId)
              : undefined;
            if (sess?.model) return sess.model;
            if (agent.model) return agent.model;
            const prof = profiles.find((p) => p.id === agent.profileId);
            return prof?.modelName || prof?.name || agent.profileId;
          };

          const statusTextFor = (agent: SpaceAgent) => {
            const sess = agent.sessionId
              ? sessions.find((s) => s.id === agent.sessionId)
              : undefined;
            if (sess?.status === "running") return "执行中";
            if (sess?.status === "waiting_approval") return "待确认";
            if (sess?.status === "error") return "需检查";
            return "就绪";
          };

          const masterActive =
            activeView.kind === "session" &&
            Boolean(spaceMaster?.sessionId) &&
            activeView.sessionId === spaceMaster?.sessionId;

          return (
            <>
              <div className="flex items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
                <button
                  type="button"
                  onClick={() => onEnterSpace?.(null)}
                  title="返回全局工作台"
                  aria-label="返回全局工作台"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-semibold leading-tight">
                    {spaceTitle}
                  </div>
                  <div className="truncate text-[10px] text-muted-foreground">
                    {isTeamSpace ? "群专属 Agent 空间" : "项目专属空间"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenNewSession({
                      projectId: scopedProject?.id,
                      kind: "agent",
                      joinTeamId: isTeamSpace ? scopedTeam?.id : undefined,
                    })
                  }
                  title={
                    isTeamSpace ? "新建本群专属 Agent" : "在该空间新建会话 / Agent"
                  }
                  aria-label="新建空间成员"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* 搜索空间成员 */}
              <div className="px-2.5 pb-2 space-y-1.5">
                <label className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2 py-1 text-muted-foreground focus-within:border-primary transition-all">
                  <Search className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <input
                    ref={searchInputRef}
                    aria-label="搜索空间成员"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索空间 Agent"
                    className="w-full min-w-0 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </label>

                {/* 若当前为群专属空间，置顶群聊主频道入口 */}
                {isTeamSpace && scopedTeam && (
                  <button
                    type="button"
                    onClick={() => onSelectGroup(scopedTeam.id)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer",
                      activeView.kind === "group" &&
                        activeView.groupId === scopedTeam.id
                        ? "bg-[var(--selected)] text-[var(--selected-fg)]"
                        : "bg-surface/60 text-foreground/85 hover:bg-accent"
                    )}
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="truncate flex-1 text-left">群聊主频道</span>
                    <span className="text-[10px] text-muted-foreground">
                      {scopedTeam.messages.length}
                    </span>
                  </button>
                )}
              </div>

              {/* 复刻原版置顶固定 Master 大卡片（不可删除） */}
              {spaceMaster && (
                <div className="px-2.5 pb-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      spaceMaster.sessionId &&
                      onSelectSession(spaceMaster.sessionId)
                    }
                    className={cn(
                      "flex w-full flex-col items-center gap-1 rounded-xl border px-3 py-3 text-center transition-colors cursor-pointer",
                      masterActive
                        ? "border-primary/40 bg-[var(--selected)]"
                        : "border-amber-500/25 bg-amber-500/[0.06] hover:bg-amber-500/[0.11]"
                    )}
                  >
                    <SessionAvatar
                      label={spaceMaster.name}
                      color={spaceMaster.avatarColor}
                      shape={spaceMaster.avatarShape}
                      size="lg"
                      isMaster
                      animated
                    />
                    <div className="mt-1 flex items-center gap-1 text-[13px] font-semibold">
                      <span>Master</span>
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-400">
                      <Shield className="h-2.5 w-2.5 shrink-0" />
                      <span>
                        {isTeamSpace ? "群总控" : "项目总控"} · 固定成员
                      </span>
                    </div>
                    <div className="truncate max-w-full text-[10px] font-mono text-muted-foreground">
                      {modelLabelFor(spaceMaster)} · {statusTextFor(spaceMaster)}
                    </div>
                  </button>
                </div>
              )}

              {/* 空间专属成员列表 */}
              <ScrollArea className="flex-1 px-2">
                <div className="space-y-3 py-1">
                  <section className="space-y-1">
                    <div className="flex items-center justify-between px-1.5 text-[10.5px] font-semibold text-muted-foreground">
                      <span>
                        {isTeamSpace ? "群专属 Agent" : "预设 Agent"} (
                        {spaceMembers.length})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNewSession({
                            projectId: scopedProject?.id,
                            kind: "agent",
                            joinTeamId: isTeamSpace
                              ? scopedTeam?.id
                              : undefined,
                          })
                        }
                        className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
                        title="新建 Agent"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    {spaceMembers.length === 0 ? (
                      <p className="px-2 py-2 text-[11px] leading-relaxed text-muted-foreground">
                        {isTeamSpace
                          ? "点击上方 + 为该群创建专属 Agent 成员。"
                          : "暂无预设 Agent，点击 + 创建或在单聊顶栏「设为 Agent」。"}
                      </p>
                    ) : (
                      spaceMembers.map((agent) => {
                        const active =
                          activeView.kind === "session" &&
                          activeView.sessionId === agent.sessionId;
                        return (
                          <button
                            key={agent.id}
                            type="button"
                            onClick={() =>
                              agent.sessionId &&
                              onSelectSession(agent.sessionId)
                            }
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer",
                              active
                                ? "bg-[var(--selected)] text-foreground font-medium"
                                : "text-foreground/85 hover:bg-accent"
                            )}
                          >
                            <SessionAvatar
                              label={agent.name}
                              color={agent.avatarColor}
                              shape={agent.avatarShape}
                              size="sm"
                              animated
                            />
                            <div className="min-w-0 flex-1 leading-tight">
                              <div className="truncate text-[12px] font-medium">
                                @{agent.name}
                              </div>
                              <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                                {modelLabelFor(agent)} · {statusTextFor(agent)}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </section>

                  {!isTeamSpace && spaceTeams.length > 0 && (
                    <section className="space-y-1">
                      <div className="flex items-center justify-between px-1.5 text-[10.5px] font-semibold text-muted-foreground">
                        <span>Agent Team ({spaceTeams.length})</span>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenNewSession({
                              projectId: scopedProject?.id,
                              kind: "team",
                            })
                          }
                          className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
                          title="新建 Agent Team"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      {spaceTeams.map((g) => (
                        <div
                          key={g.id}
                          className="group/team flex items-center gap-1 rounded-lg hover:bg-accent"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectGroup(g.id);
                              onEnterSpace?.({ kind: "team", groupId: g.id });
                            }}
                            className="flex flex-1 min-w-0 items-center gap-2 px-2 py-1.5 text-left text-[12px] cursor-pointer"
                          >
                            <Users className="h-3.5 w-3.5 text-primary shrink-0" />
                            <span className="truncate flex-1">{g.name}</span>
                            <span className="text-[10px] text-muted-foreground">
                              {g.memberAgentIds.length}
                            </span>
                          </button>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              </ScrollArea>

              {/* 空间底部快捷栏（复刻原版查看项目代码） */}
              <div className="border-t border-border px-2.5 py-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCode?.()}
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] text-foreground/85 hover:bg-accent cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>查看项目代码</span>
                </button>
                <span className="text-[10px] text-muted-foreground">
                  {scopedProject?.paths.length ?? 0} 目录
                </span>
              </div>
            </>
          );
        })()
      ) : (
      <>
      <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
        <Brand markClassName="h-[18px] w-[18px]" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="新建会话或项目"
              title="新建会话（选择类型与默认模型）"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => onOpenNewSession({ kind: "direct" })}>
              <MessageSquare className="h-3.5 w-3.5" />
              <span>新建单聊（选模型）</span>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">⌘N</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onOpenNewSession({ kind: "agent" })}>
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              <span>新建预设 Agent</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onOpenNewSession({ kind: "team" })}>
              <Users className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>新建 Agent Team</span>
            </DropdownMenuItem>
            <div className="my-1 h-px bg-border" />
            <DropdownMenuItem onClick={onOpenNewProject}>
              <FolderPlus className="h-3.5 w-3.5" />
              <span>新建项目</span>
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
                        onClick={() => {
                          onSelectProject(project.id);
                          onEnterSpace?.({ kind: "project", projectId: project.id });
                        }}
                        title={`进入「${project.name}」专属 Agent 空间`}
                        aria-label={`进入项目空间 ${project.name}`}
                        className="hidden group-hover/proj:inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-surface hover:text-primary cursor-pointer"
                      >
                        <Layers className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenNewSession({ projectId: project.id })}
                        title={`在「${project.name}」中新建会话（选类型与模型）`}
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

          {/* Agent Team 列表（点击进入协作主线，可一键切入群专属 Agent 空间） */}
          {groups.length > 0 && (
            <section className="space-y-0.5">
              <div className="flex items-center justify-between px-1.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground">
                <span>Agent Team</span>
                <button
                  type="button"
                  onClick={() => onOpenNewSession({ kind: "team" })}
                  title="新建 Agent Team"
                  className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              {groups.map((g) => {
                const active =
                  activeView.kind === "group" && activeView.groupId === g.id;
                return (
                  <div
                    key={g.id}
                    className={cn(
                      "group/team flex items-center gap-1 rounded-lg pr-1 transition-colors",
                      active
                        ? "bg-[var(--selected)] text-foreground font-medium"
                        : "text-foreground/80 hover:bg-accent"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectGroup(g.id)}
                      className="flex flex-1 min-w-0 items-center gap-2 px-2 py-1.5 text-[12px] cursor-pointer"
                    >
                      <Users className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="truncate flex-1 text-left">{g.name}</span>
                      <Crown className="h-3 w-3 shrink-0 text-amber-500/80" />
                    </button>
                    {onEnterSpace && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectGroup(g.id);
                          onEnterSpace({ kind: "team", groupId: g.id });
                        }}
                        title={`进入「${g.name}」群专属 Agent 空间`}
                        aria-label={`进入群空间 ${g.name}`}
                        className="hidden group-hover/team:inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-surface hover:text-primary cursor-pointer"
                      >
                        <Layers className="h-3 w-3" />
                      </button>
                    )}
                  </div>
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
      </>
      )}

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
