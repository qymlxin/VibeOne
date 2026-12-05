import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  ChevronDown,
  ChevronRight,
  Crown,
  Folder,
  FolderPlus,
  Home,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodexHoverCard } from "@/components/ui/codex-hover-card";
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
import {
  EngineMarkIcon,
  MobileAppDuotoneIcon,
} from "@/components/ui/modern-icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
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
    | { kind: "project_overview"; projectId: string }
    | { kind: "new_session" }
    | { kind: "session"; sessionId: string }
    | { kind: "group"; groupId: string }
    | { kind: "settings"; page: string };
  wsConnected: boolean;
  remote: RemoteStatus;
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
  onSelectSession: (id: string) => void;
  onSelectGroup: (id: string) => void;
  onPromoteSession?: (session: SessionSummary) => void;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onTogglePinSession: (id: string, pinned: boolean) => Promise<void>;
  onArchiveSession: (id: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onOpenSettings: (page?: string) => void;
}

function formatCompactAgo(ts: number): string {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

/**
 * VibeOne v4 现代圆角双模式侧边栏：
 * 1) 全局首页模式（参考图状态优先动态流）：
 *    - 顶部极简三行（搜索 / 新会话 / 移动端 APP [Beta]）
 *    - 可折叠胶囊状态分组（待复核 / 进行中 / 已完成），每行带左侧 3px 彩色指示条 + 引擎标记 + 流向语法 + 相对时间
 * 2) 项目统一 IM 协作空间模式：
 *    - 彻底取消冗余的「群聊主频道」
 *    - 置顶显示项目唯一固定 Leader Agent + Agent 群组（多成员缩略图拼贴 + 负责人标签）+ 单 Agent 成员 + 项目单聊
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
  width = 256,
  floating = false,
  onSelectProject,
  onEnterSpace,
  onOpenNewProject,
  onOpenHome,
  onOpenNewSession,
  onSelectSession,
  onSelectGroup,
  onPromoteSession,
  onRenameSession,
  onTogglePinSession,
  onArchiveSession,
  onDeleteSession,
  onOpenSettings,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameText, setRenameText] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 20);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const agentById = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of spaceAgents) map.set(a.id, a);
    return map;
  }, [spaceAgents]);

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of spaceAgents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [spaceAgents]);

  const projectById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const nonArchivedSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions
      .filter((s) => {
        if (s.archived) return false;
        if (!q) return true;
        const bound = agentBySessionId.get(s.id);
        return (
          s.title.toLowerCase().includes(q) ||
          s.workspacePath.toLowerCase().includes(q) ||
          Boolean(bound?.name.toLowerCase().includes(q)) ||
          Boolean(bound?.role.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [sessions, query, agentBySessionId]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // 判断当前是否处于项目 IM 协作空间模式
  const scopedProject = useMemo(() => {
    if (!sidebarSpace) return null;
    if (sidebarSpace.kind === "project") {
      return projects.find((p) => p.id === sidebarSpace.projectId) ?? activeProject;
    }
    const g = groups.find((item) => item.id === sidebarSpace.groupId);
    return projects.find((p) => p.id === g?.projectId) ?? activeProject;
  }, [sidebarSpace, projects, groups, activeProject]);

  // 全局模式按状态分组：待复核 / 进行中 / 已完成
  const feedBuckets = useMemo(() => {
    const review: SessionSummary[] = [];
    const running: SessionSummary[] = [];
    const done: SessionSummary[] = [];
    for (const s of nonArchivedSessions) {
      if (s.status === "waiting_approval" || s.status === "error") {
        review.push(s);
      } else if (s.status === "running") {
        running.push(s);
      } else {
        done.push(s);
      }
    }
    return { review, running, done };
  }, [nonArchivedSessions]);

  const renderSessionMenu = (session: SessionSummary, isProtectedMaster: boolean, boundAgent: SpaceAgent | null) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label="会话操作"
          className="hidden group-hover:flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44 rounded-xl">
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
              转为单 Agent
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
        {isProtectedMaster ? (
          <>
            <div className="my-1 h-px bg-border" />
            <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span>项目唯一 Leader 不可删除</span>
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
  );

  // 渲染全局模式下的单条状态流会话（纯色引擎标记 + 专属 Agent 头像 + 相对时间，去掉多余彩条）
  const renderFeedRow = (session: SessionSummary) => {
    const isActive =
      activeView.kind === "session" && activeView.sessionId === session.id;
    const boundAgent = agentBySessionId.get(session.id) ?? null;
    const isProtectedMaster = Boolean(boundAgent?.isMaster);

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
          "group relative flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors cursor-pointer",
          isActive
            ? "bg-surface text-foreground font-medium shadow-2xs ring-1 ring-border/70"
            : "text-foreground/82 hover:bg-accent hover:text-foreground"
        )}
      >
        {/* 引擎矢量标记 */}
        <EngineMarkIcon
          loopPlugin={session.loopPlugin}
          className="text-muted-foreground/85"
        />

        {/* 标题或 User -> Agent 流向语法 */}
        <div className="min-w-0 flex-1 flex items-center gap-1.5 text-[12.5px]">
          {boundAgent ? (
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <SessionAvatar
                label={boundAgent.name}
                color={boundAgent.avatarColor}
                shape={boundAgent.avatarShape}
                size="xs"
                variant="agent"
                isMaster={isProtectedMaster}
                animated={false}
                className="h-4 w-4"
              />
              <span className="truncate font-medium">
                {boundAgent.isMaster ? "Leader" : boundAgent.name}
              </span>
            </span>
          ) : (
            <span className="truncate">{session.title}</span>
          )}
          {session.pinned && (
            <Pin className="h-2.5 w-2.5 shrink-0 text-muted-foreground/65" />
          )}
        </div>

        {/* 右侧相对时间 / 悬停操作菜单 */}
        <div className="flex shrink-0 items-center gap-1">
          {session.status === "error" && (
            <AlertCircle className="h-3 w-3 text-destructive group-hover:hidden" />
          )}
          <span className="text-[11px] tabular-nums text-muted-foreground/75 group-hover:hidden">
            {formatCompactAgo(session.updatedAt)}
          </span>
          {renderSessionMenu(session, isProtectedMaster, boundAgent)}
        </div>
      </div>
    );
  };

  const renderFeedGroup = (
    key: string,
    title: string,
    dotClass: string,
    items: SessionSummary[]
  ) => {
    if (items.length === 0) return null;
    const isCollapsed = collapsedGroups.has(key);
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => toggleGroup(key)}
          className="flex w-full items-center justify-between rounded-xl bg-accent/70 px-2.5 py-1.5 text-[12px] font-medium text-foreground/90 transition-colors hover:bg-accent cursor-pointer"
        >
          <span className="flex items-center gap-2">
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            )}
            <span className={cn("h-2 w-2 rounded-full", dotClass)} />
            <span>{title}</span>
          </span>
          <span className="rounded-full bg-surface/90 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-muted-foreground">
            {items.length}
          </span>
        </button>

        {!isCollapsed && (
          <div className="space-y-0.5 pl-0.5">
            {items.map((item) => renderFeedRow(item))}
          </div>
        )}
      </div>
    );
  };

  // ========== 模式 B：项目统一 IM 协作空间侧边栏 ==========
  const renderProjectImSidebar = (project: Project) => {
    const q = query.trim().toLowerCase();
    const projectAgents = spaceAgents.filter((a) => a.projectId === project.id);
    // 项目唯一 Leader Agent（teamId 为空且 isMaster 为 true，兜底取第一个 isMaster）
    const projectLeader =
      projectAgents.find((a) => a.isMaster && !a.teamId) ??
      projectAgents.find((a) => a.isMaster) ??
      null;
    const memberAgents = projectAgents.filter((a) => !a.isMaster);
    const filteredMembers = q
      ? memberAgents.filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            a.role.toLowerCase().includes(q)
        )
      : memberAgents;

    const projectGroups = groups.filter((g) => g.projectId === project.id);
    const filteredGroups = q
      ? projectGroups.filter((g) => g.name.toLowerCase().includes(q))
      : projectGroups;

    // 项目单聊（排除所有已绑定 Agent/Leader 的会话）
    const directSessions = nonArchivedSessions.filter((s) => {
      if (agentBySessionId.has(s.id)) return false;
      return (
        s.projectId === project.id ||
        project.paths.some((p) => s.workspacePath === p)
      );
    });

    const leaderSession = projectLeader?.sessionId
      ? sessions.find((s) => s.id === projectLeader.sessionId)
      : null;
    const isLeaderActive =
      activeView.kind === "session" &&
      Boolean(projectLeader?.sessionId) &&
      activeView.sessionId === projectLeader?.sessionId;

    return (
      <>
        {/* 顶部项目名 + 新建菜单（极简清爽，无技术副标） */}
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onEnterSpace?.(null);
                onOpenHome();
              }}
              title="返回首页"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <Home className="h-3.5 w-3.5" />
            </button>
            <div className="truncate text-[13.5px] font-semibold text-foreground">
              {project.name}
            </div>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="在当前项目新建"
                title="新建 Agent 群组 / 单 Agent / 单聊"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground shadow-2xs transition-colors hover:border-foreground/30 hover:bg-accent cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 rounded-xl">
              <DropdownMenuItem
                onClick={() =>
                  onOpenNewSession({ projectId: project.id, kind: "team" })
                }
              >
                <Users className="h-3.5 w-3.5 text-muted-foreground" />
                新建 Agent 群组
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  onOpenNewSession({ projectId: project.id, kind: "agent" })
                }
              >
                <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                新建单 Agent 成员
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  onOpenNewSession({ projectId: project.id, kind: "direct" })
                }
              >
                <MessageSquarePlus className="h-3.5 w-3.5 text-muted-foreground" />
                新建项目单聊
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* 搜索框 */}
        <div className="px-3 pt-2.5 pb-1.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground/75" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索群组、Agent 或单聊..."
              className="h-8 w-full rounded-xl border border-border/80 bg-surface/80 pl-8 pr-7 text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:border-foreground/40"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        <ScrollArea className="flex-1 px-2.5 pb-3">
          <div className="space-y-4 pt-1">
            {/* 1. 项目唯一固定 Leader（整行停留 420ms 弹出 Codex 分割线详情卡） */}
            {projectLeader && (
              <CodexHoverCard
                placement="right"
                delayMs={420}
                content={{
                  headIcon: (
                    <EngineMarkIcon
                      loopPlugin={leaderSession?.loopPlugin}
                      className="h-3.5 w-3.5"
                    />
                  ),
                  title: "Leader · 项目总控",
                  metaText: `${
                    projectLeader.model ||
                    profiles.find((p) => p.id === projectLeader.profileId)?.modelName ||
                    "默认模型"
                  } · ${
                    leaderSession?.status === "running"
                      ? "执行中"
                      : leaderSession?.status === "waiting_approval"
                        ? "待复核"
                        : "就绪"
                  }`,
                  detailText:
                    projectLeader.role ||
                    "项目唯一固定总控，负责统筹需求、拆解任务与协调成员（受保护不可删除）",
                  actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
                  actionLabel: "与 Leader 对话",
                  onAction: projectLeader.sessionId
                    ? () => onSelectSession(projectLeader.sessionId!)
                    : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (projectLeader.sessionId) {
                      onSelectSession(projectLeader.sessionId);
                    }
                  }}
                  className={cn(
                    "group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-all cursor-pointer",
                    isLeaderActive
                      ? "bg-surface text-foreground shadow-2xs ring-1 ring-border/80"
                      : "bg-surface/60 hover:bg-surface"
                  )}
                >
                  <SessionAvatar
                    label={projectLeader.name}
                    color={projectLeader.avatarColor || "#3564f5"}
                    shape={projectLeader.avatarShape || "hexagon"}
                    size="sm"
                    variant="agent"
                    isMaster
                    animated
                  />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-foreground">
                    Leader
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        leaderSession?.status === "running"
                          ? "bg-foreground animate-pulse"
                          : leaderSession?.status === "waiting_approval"
                            ? "bg-amber-500 animate-pulse"
                            : "bg-emerald-500"
                      )}
                    />
                    总控
                  </span>
                </button>
              </CodexHoverCard>
            )}

            {/* 2. 协作群组（整行停留 420ms 弹出 Codex 分割线详情卡） */}
            <div className="space-y-0.5">
              <div className="flex items-center justify-between px-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
                <span>群组</span>
                <span className="tabular-nums opacity-70">
                  {filteredGroups.length}
                </span>
              </div>

              {filteredGroups.length === 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenNewSession({ projectId: project.id, kind: "team" })
                  }
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建群组
                </button>
              ) : (
                filteredGroups.map((group) => {
                  const isActive =
                    activeView.kind === "group" && activeView.groupId === group.id;
                  const members = group.memberAgentIds
                    .map((id) => agentById.get(id))
                    .filter((a): a is SpaceAgent => Boolean(a));
                  const owner =
                    (group.ownerAgentId
                      ? agentById.get(group.ownerAgentId)
                      : null) ??
                    members[0] ??
                    null;
                  const memberNames = members
                    .map((m) => (m.isMaster ? "Leader" : m.name))
                    .join("、");

                  return (
                    <CodexHoverCard
                      key={group.id}
                      placement="right"
                      delayMs={420}
                      content={{
                        headIcon: <Users className="h-3.5 w-3.5" />,
                        title: group.name,
                        metaIcon: <Crown className="h-3.5 w-3.5" />,
                        metaText: `${members.length} 位成员${owner ? ` · 负责人 ${owner.name}` : ""}`,
                        detailText: memberNames
                          ? `成员：${memberNames}`
                          : "暂未添加成员",
                        actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
                        actionLabel: "进入群聊",
                        onAction: () => onSelectGroup(group.id),
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectGroup(group.id)}
                        className={cn(
                          "group flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors cursor-pointer",
                          isActive
                            ? "bg-surface text-foreground font-medium shadow-2xs ring-1 ring-border/70"
                            : "text-foreground/85 hover:bg-accent"
                        )}
                      >
                        <TeamCollageAvatar
                          members={members}
                          ownerAgentId={owner?.id ?? null}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium">
                            {group.name}
                          </div>
                          {owner && (
                            <div className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] text-muted-foreground">
                              <Crown className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
                              <span className="truncate">{owner.name}</span>
                            </div>
                          )}
                        </div>
                        <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground/75">
                          {members.length}
                        </span>
                      </button>
                    </CodexHoverCard>
                  );
                })
              )}
            </div>

            {/* 3. 成员（保留专属 Agent 头像，去掉多余彩色竖条；整行停留 420ms 弹出 Codex 详情卡） */}
            <div className="space-y-0.5">
              <div className="flex items-center justify-between px-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
                <span>成员</span>
                <span className="tabular-nums opacity-70">
                  {filteredMembers.length}
                </span>
              </div>

              {filteredMembers.length === 0 ? (
                <div className="px-2 py-1.5 text-[11px] text-muted-foreground/75">
                  暂无成员
                </div>
              ) : (
                filteredMembers.map((agent) => {
                  const sess = agent.sessionId
                    ? sessions.find((s) => s.id === agent.sessionId)
                    : null;
                  const isActive =
                    activeView.kind === "session" &&
                    Boolean(agent.sessionId) &&
                    activeView.sessionId === agent.sessionId;
                  const modelLabel =
                    agent.model ||
                    profiles.find((p) => p.id === agent.profileId)?.modelName ||
                    "默认模型";
                  const statusLabel =
                    sess?.status === "running"
                      ? "执行中"
                      : sess?.status === "waiting_approval"
                        ? "待复核"
                        : "就绪";

                  return (
                    <CodexHoverCard
                      key={agent.id}
                      placement="right"
                      delayMs={420}
                      content={{
                        headIcon: (
                          <EngineMarkIcon
                            loopPlugin={sess?.loopPlugin}
                            className="h-3.5 w-3.5"
                          />
                        ),
                        title: agent.name,
                        metaText: `${modelLabel} · ${statusLabel}`,
                        detailText: agent.role || "项目协作成员",
                        actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
                        actionLabel: `与 ${agent.name} 对话`,
                        onAction: agent.sessionId
                          ? () => onSelectSession(agent.sessionId!)
                          : undefined,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (agent.sessionId) onSelectSession(agent.sessionId);
                        }}
                        className={cn(
                          "group flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors cursor-pointer",
                          isActive
                            ? "bg-surface text-foreground font-medium shadow-2xs ring-1 ring-border/70"
                            : "text-foreground/85 hover:bg-accent"
                        )}
                      >
                        <SessionAvatar
                          label={agent.name}
                          color={agent.avatarColor}
                          shape={agent.avatarShape}
                          size="xs"
                          variant="agent"
                          animated={false}
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px]">
                          {agent.name}
                        </span>
                        {sess?.status === "running" ? (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-foreground animate-pulse" />
                        ) : sess?.status === "waiting_approval" ? (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500 animate-pulse" />
                        ) : (
                          <EngineMarkIcon
                            loopPlugin={sess?.loopPlugin}
                            className="h-3 w-3 shrink-0 text-muted-foreground/65"
                          />
                        )}
                      </button>
                    </CodexHoverCard>
                  );
                })
              )}
            </div>

            {/* 4. 对话（普通单聊） */}
            <div className="space-y-0.5">
              <div className="flex items-center justify-between px-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
                <span>对话</span>
                <span className="tabular-nums opacity-70">
                  {directSessions.length}
                </span>
              </div>
              {directSessions.length === 0 ? (
                <div className="px-2 py-1 text-[11px] text-muted-foreground/70">
                  暂无对话
                </div>
              ) : (
                directSessions.map((session) => renderFeedRow(session))
              )}
            </div>
          </div>
        </ScrollArea>
      </>
    );
  };

  // ========== 模式 A：全局首页状态流侧边栏（完全呼应参考图） ==========
  const renderGlobalFeedSidebar = () => (
    <>
      {/* 顶部无边框三行快捷操作 */}
      <div className="shrink-0 space-y-0.5 px-2.5 pt-2.5 pb-2">
        {searchOpen ? (
          <div className="relative flex items-center py-0.5">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onBlur={() => {
                if (!query.trim()) setSearchOpen(false);
              }}
              placeholder="搜索会话或 Agent..."
              className="h-8 w-full rounded-xl border border-primary/40 bg-surface pl-8 pr-7 text-[12.5px] text-foreground placeholder:text-muted-foreground/70"
            />
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              className="absolute right-2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setSearchOpen(true);
              window.setTimeout(() => searchInputRef.current?.focus(), 20);
            }}
            className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-[13px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <Search className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} />
              <span>搜索</span>
            </span>
            <kbd className="rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              ⌘K
            </kbd>
          </button>
        )}

        <button
          type="button"
          onClick={() => onOpenNewSession({ kind: "direct" })}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <MessageSquarePlus
            className="h-4 w-4 text-muted-foreground"
            strokeWidth={1.75}
          />
          <span>新会话</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("remote")}
          className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-[13px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <MobileAppDuotoneIcon className="h-4 w-4 text-muted-foreground" />
            <span>移动端 APP</span>
          </span>
          <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
            {remote.config.enabled ? "已开启" : "Beta"}
          </span>
        </button>
      </div>

      <div className="mx-3 h-px bg-border/80" />

      {/* 状态优先可折叠动态流 */}
      <ScrollArea className="flex-1 px-2.5 py-2.5">
        <div className="space-y-3">
          {renderFeedGroup(
            "review",
            "待复核",
            "bg-amber-400",
            feedBuckets.review
          )}
          {renderFeedGroup(
            "running",
            "进行中",
            "bg-foreground animate-pulse",
            feedBuckets.running
          )}
          {renderFeedGroup(
            "done",
            "已完成",
            "bg-emerald-500",
            feedBuckets.done
          )}

          {nonArchivedSessions.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border px-3 py-6 text-center text-[12px] text-muted-foreground">
              暂无会话记录，点击上方「新会话」开始协作
            </div>
          )}

          {/* 精简项目快捷入口（纯色文件夹图标 + 整行悬停 Codex 详情卡） */}
          {projects.length > 0 && (
            <div className="pt-2">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>项目空间</span>
                <button
                  type="button"
                  onClick={onOpenNewProject}
                  title="新建项目空间"
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-0.5">
                {projects.map((proj) => {
                  const gCount = groups.filter((g) => g.projectId === proj.id).length;
                  const aCount = spaceAgents.filter((a) => a.projectId === proj.id).length;
                  const shortPath = (proj.paths[0] || "未绑定本地目录").replace(
                    /^\/Users\/[^/]+/,
                    "~"
                  );
                  return (
                    <CodexHoverCard
                      key={proj.id}
                      placement="right"
                      delayMs={420}
                      content={{
                        headIcon: <Folder className="h-3.5 w-3.5" />,
                        title: proj.name,
                        metaText: `${gCount} 个群组 · ${aCount} 位成员`,
                        detailIcon: <Folder className="h-3.5 w-3.5" />,
                        detailText: shortPath,
                        actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
                        actionLabel: "进入项目空间",
                        onAction: () => onSelectProject(proj.id),
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectProject(proj.id)}
                        className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-medium">{proj.name}</span>
                        </span>
                        <span className="shrink-0 text-[10.5px] text-muted-foreground tabular-nums">
                          {gCount}群 · {aCount}人
                        </span>
                      </button>
                    </CodexHoverCard>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>
    </>
  );

  return (
    <aside
      style={{ width }}
      className={cn(
        "flex h-full shrink-0 flex-col select-none border-r border-border bg-[var(--sidebar)] text-foreground",
        floating && "shadow-2xl"
      )}
    >
      {scopedProject ? renderProjectImSidebar(scopedProject) : renderGlobalFeedSidebar()}

      {/* 重命名弹窗 */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader>
            <DialogTitle>重命名会话</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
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
              placeholder="输入新的会话名称"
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
