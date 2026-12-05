import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  Folder,
  FolderPlus,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { CodexHoverCard } from "@/components/ui/codex-hover-card";
import { EngineMarkIcon } from "@/components/ui/modern-icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
import { parseRoutedUserMessage } from "@/lib/routed-message";
import { cn } from "@/lib/utils";
import type {
  AgentProfile,
  Project,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
} from "@/lib/types";

interface SpaceOverviewProps {
  /** 当前全局所有项目 */
  projects: Project[];
  /** 若处于具体项目空间中则传入该项目；为 null 时展示全局「首页」 */
  scopedProject: Project | null;
  sessions: SessionSummary[];
  agents: SpaceAgent[];
  groups: SpaceGroup[];
  profiles: AgentProfile[];
  onEnterProject: (project: Project) => void;
  onEnterProjectIm?: (project: Project) => void;
  onOpenSession: (sessionId: string) => void;
  onOpenGroup: (groupId: string) => void;
  onOpenCode: () => void;
  onApplyPreset: (projectId: string, presetId: string) => Promise<void>;
  onNewSession: (kind?: "direct" | "agent" | "team") => void;
  onNewProject: () => void;
}

type StatusBucketKey = "pending" | "running" | "done" | "ready";

type BoardCardItem =
  | {
      kind: "group";
      id: string;
      group: SpaceGroup;
      projectName: string;
      members: SpaceAgent[];
      owner: SpaceAgent | null;
      updatedAt: number;
      bucket: StatusBucketKey;
    }
  | {
      kind: "session";
      id: string;
      session: SessionSummary;
      agent: SpaceAgent | null;
      projectName: string;
      updatedAt: number;
      bucket: StatusBucketKey;
    };

function formatShortTime(ts: number): string {
  if (!ts) return "刚刚";
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return "刚刚";
  const m = Math.floor(diff / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

function classifySessionBucket(s?: SessionSummary | null): StatusBucketKey {
  if (!s) return "ready";
  if (s.status === "waiting_approval" || s.status === "error") return "pending";
  if (s.status === "running") return "running";
  if (s.turnCount > 0) return "done";
  return "ready";
}

function bucketPriority(bucket: StatusBucketKey): number {
  switch (bucket) {
    case "pending":
      return 4;
    case "running":
      return 3;
    case "done":
      return 2;
    case "ready":
      return 1;
  }
}

const BOARD_COLUMNS: Array<{
  key: StatusBucketKey;
  title: string;
  emptyText: string;
  dotCls: string;
  badgeCls: string;
}> = [
  {
    key: "pending",
    title: "待处理 / 审批",
    emptyText: "暂无需要人工确认或排查的任务",
    dotCls: "bg-amber-500",
    badgeCls: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  },
  {
    key: "running",
    title: "进行中",
    emptyText: "当前无正在运行的会话或群组",
    dotCls: "bg-blue-500 animate-pulse",
    badgeCls: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
  },
  {
    key: "done",
    title: "已完成",
    emptyText: "尚无已完成的历史任务记录",
    dotCls: "bg-emerald-500",
    badgeCls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
  {
    key: "ready",
    title: "就绪 / 待命",
    emptyText: "所有成员均已有近期任务记录",
    dotCls: "bg-muted-foreground/60",
    badgeCls: "bg-accent text-muted-foreground",
  },
];

/**
 * VibeOne v9.2 全局首页 & 项目空间总览：
 * - 全局首页：顶部精炼摘要 + 中央横向可滑动 4 列「全局任务状态看板」（每列独立竖向滚动，群组卡自带可展开/收缩的关联成员聚合条）+ 项目空间快捷网格；
 * - 项目总览：项目成员矩阵 + 协作群组 + 待处理与最近动态。
 */
export function SpaceOverview({
  projects,
  scopedProject,
  sessions,
  agents,
  groups,
  profiles,
  onEnterProject,
  onEnterProjectIm,
  onOpenSession,
  onOpenGroup,
  onApplyPreset,
  onNewSession,
  onNewProject,
}: SpaceOverviewProps) {
  const [applyingPreset, setApplyingPreset] = useState(false);
  // 控制全局状态看板中哪些群组的「关联成员聚合条」处于展开态
  const [expandedGroupIds, setExpandedGroupIds] = useState<
    Record<string, boolean>
  >({});

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroupIds((prev) => ({
      ...prev,
      [groupId]: !(prev[groupId] ?? false),
    }));
  };

  const agentById = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of agents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [agents]);

  const sessionById = useMemo(() => {
    const map = new Map<string, SessionSummary>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const projectById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const visibleSessions = useMemo(
    () =>
      sessions
        .filter(
          (s) =>
            !s.archived &&
            (!scopedProject ||
              s.projectId === scopedProject.id ||
              scopedProject.paths.includes(s.workspacePath))
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions, scopedProject]
  );

  const visibleGroups = useMemo(
    () =>
      groups.filter(
        (g) => !scopedProject || g.projectId === scopedProject.id
      ),
    [groups, scopedProject]
  );

  // 当前可见的唯一项目 Leader 与单 Agent（避免历史残留的重复群级 Master）
  const { uniqueLeaders, memberAgents } = useMemo(() => {
    const scoped = agents.filter(
      (a) => !scopedProject || a.projectId === scopedProject.id
    );
    const seenProjectLeader = new Set<string>();
    const leaders: SpaceAgent[] = [];
    const normals: SpaceAgent[] = [];

    for (const a of scoped) {
      if (a.isMaster) {
        if (!a.teamId && !seenProjectLeader.has(a.projectId)) {
          seenProjectLeader.add(a.projectId);
          leaders.push(a);
        }
      } else {
        normals.push(a);
      }
    }
    for (const a of scoped) {
      if (a.isMaster && !seenProjectLeader.has(a.projectId)) {
        seenProjectLeader.add(a.projectId);
        leaders.push(a);
      }
    }
    return { uniqueLeaders: leaders, memberAgents: normals };
  }, [agents, scopedProject]);

  const runningSessions = useMemo(
    () => visibleSessions.filter((s) => s.status === "running"),
    [visibleSessions]
  );

  const pendingSessions = useMemo(
    () =>
      visibleSessions.filter(
        (s) => s.status === "waiting_approval" || s.status === "error"
      ),
    [visibleSessions]
  );

  // 全局首页 4 列状态分组看板数据：群组按成员最高优先级归类并内聚成员关系，非群成员会话直接归类
  const kanbanColumns = useMemo(() => {
    const map: Record<StatusBucketKey, BoardCardItem[]> = {
      pending: [],
      running: [],
      done: [],
      ready: [],
    };
    if (scopedProject) return map;

    const groupedSessionIds = new Set<string>();

    for (const g of visibleGroups) {
      const gMembers = g.memberAgentIds
        .map((id) => agentById.get(id))
        .filter((a): a is SpaceAgent => Boolean(a && !a.isMaster));
      const owner =
        (g.ownerAgentId ? agentById.get(g.ownerAgentId) : null) ??
        gMembers[0] ??
        null;

      let bucket: StatusBucketKey = g.messages.length > 0 ? "done" : "ready";
      let latestTs = g.updatedAt || 0;

      for (const m of gMembers) {
        if (!m.sessionId) continue;
        groupedSessionIds.add(m.sessionId);
        const sess = sessionById.get(m.sessionId);
        if (!sess) continue;
        if (sess.updatedAt > latestTs) latestTs = sess.updatedAt;
        const sb = classifySessionBucket(sess);
        if (bucketPriority(sb) > bucketPriority(bucket)) {
          bucket = sb;
        }
      }

      const projName =
        projectById.get(g.projectId)?.name ?? "未归属项目";

      map[bucket].push({
        kind: "group",
        id: `g:${g.id}`,
        group: g,
        projectName: projName,
        members: gMembers,
        owner,
        updatedAt: latestTs,
        bucket,
      });
    }

    for (const s of visibleSessions) {
      // 若属于某个群组成员且当前非阻塞/运行中，已通过群组关联聚合条展示，避免重复刷屏；
      // 但若该成员正处于待审批/运行中，也允许在对应列作为快捷卡快速定位
      const bucket = classifySessionBucket(s);
      if (
        groupedSessionIds.has(s.id) &&
        bucket !== "pending" &&
        bucket !== "running"
      ) {
        continue;
      }
      const bound = agentBySessionId.get(s.id) ?? null;
      const proj =
        (s.projectId ? projectById.get(s.projectId) : null) ??
        projects.find((p) => p.paths.includes(s.workspacePath)) ??
        null;

      map[bucket].push({
        kind: "session",
        id: `s:${s.id}`,
        session: s,
        agent: bound,
        projectName: proj?.name ?? "全局",
        updatedAt: s.updatedAt,
        bucket,
      });
    }

    for (const key of Object.keys(map) as StatusBucketKey[]) {
      map[key].sort((a, b) => b.updatedAt - a.updatedAt);
    }

    return map;
  }, [
    scopedProject,
    visibleGroups,
    visibleSessions,
    agentById,
    agentBySessionId,
    sessionById,
    projectById,
    projects,
  ]);

  const modelForAgent = (agent: SpaceAgent) => {
    if (agent.model) return agent.model;
    const sess = agent.sessionId
      ? sessions.find((s) => s.id === agent.sessionId)
      : null;
    if (sess?.model) return sess.model;
    return (
      profiles.find((p) => p.id === agent.profileId)?.modelName ||
      agent.profileId
    );
  };

  const sessionStatusBadge = (status?: string) => {
    if (status === "running") {
      return {
        label: "执行中",
        cls: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
        dot: "bg-blue-500 animate-pulse",
      };
    }
    if (status === "waiting_approval") {
      return {
        label: "待复核",
        cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
        dot: "bg-amber-500 animate-pulse",
      };
    }
    if (status === "error") {
      return {
        label: "需处理",
        cls: "bg-destructive/15 text-destructive",
        dot: "bg-destructive",
      };
    }
    return {
      label: "就绪",
      cls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
      dot: "bg-emerald-500",
    };
  };

  const renderSessionRowCard = (s: SessionSummary) => {
    const bound = agentBySessionId.get(s.id) ?? null;
    const st = sessionStatusBadge(s.status);
    return (
      <button
        key={s.id}
        type="button"
        onClick={() => onOpenSession(s.id)}
        className="group flex w-full items-center gap-3 rounded-xl border border-border/70 bg-background/50 px-3 py-2.5 text-left transition-all hover:border-foreground/25 hover:bg-surface cursor-pointer"
      >
        <SessionAvatar
          label={bound?.name || s.title}
          color={bound?.avatarColor || s.avatarColor}
          shape={bound?.avatarShape || s.avatarShape}
          size="sm"
          variant={bound ? "agent" : "direct"}
          isMaster={Boolean(bound?.isMaster)}
          animated={false}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {bound ? (bound.isMaster ? "Leader" : bound.name) : s.title}
            </span>
            <span
              className={cn("h-1.5 w-1.5 shrink-0 rounded-full", st.dot)}
              title={st.label}
            />
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">
              {bound
                ? bound.isMaster
                  ? "项目总控"
                  : bound.role || "协作成员"
                : "单聊"}
            </span>
            <span className="shrink-0 opacity-75">
              {formatShortTime(s.updatedAt)}
            </span>
          </div>
        </div>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
      </button>
    );
  };

  const renderBoardCard = (item: BoardCardItem) => {
    if (item.kind === "group") {
      const { group, members, owner, projectName, updatedAt, bucket } = item;
      const isExpanded =
        expandedGroupIds[group.id] ??
        (bucket === "running" || bucket === "pending");
      const memberSummary = members
        .map((m) => (m.isMaster ? "Leader" : m.name))
        .join(" / ");
      const lastMsg = group.messages[group.messages.length - 1];

      return (
        <div
          key={item.id}
          className="rounded-xl border border-border bg-surface/90 transition-colors hover:border-foreground/20 overflow-hidden"
        >
          {/* 群聊主点击区 */}
          <button
            type="button"
            onClick={() => onOpenGroup(group.id)}
            className="group flex w-full items-start gap-2.5 p-2.5 text-left cursor-pointer hover:bg-accent/40 transition-colors"
          >
            <TeamCollageAvatar
              members={members}
              ownerAgentId={owner?.id ?? null}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[12.5px] font-semibold text-foreground">
                  {group.name}
                </span>
                <span className="shrink-0 rounded-md border border-border px-1.5 py-0.2 text-[9.5px] font-medium text-muted-foreground">
                  群 · {members.length}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                <span className="truncate">{projectName}</span>
                <span className="opacity-40">·</span>
                <span className="shrink-0">{formatShortTime(updatedAt)}</span>
              </div>
              {lastMsg && (
                <p className="mt-1 truncate text-[11px] text-muted-foreground/85">
                  {lastMsg.senderName}：
                  {parseRoutedUserMessage(lastMsg.content)
                    .body.replace(/\[来自[^\]]*\]/g, "")
                    .replace(/\s+/g, " ")
                    .trim() || lastMsg.content}
                </p>
              )}
            </div>
          </button>

          {/* 可展开/收缩的群关联成员聚合条（强制单行截断防折行） */}
          {members.length > 0 && (
            <div className="border-t border-border/70 bg-background/40">
              <button
                type="button"
                onClick={() => toggleGroupExpand(group.id)}
                className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[10.5px] text-muted-foreground hover:bg-accent/50 hover:text-foreground transition-colors cursor-pointer"
                title={memberSummary}
              >
                {isExpanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  含 {members.length} 位成员 · {memberSummary}
                </span>
              </button>

              {isExpanded && (
                <div className="space-y-0.5 border-t border-border/50 px-2 py-1.5">
                  {members.map((m) => {
                    const sess = m.sessionId
                      ? sessionById.get(m.sessionId)
                      : undefined;
                    const st = sessionStatusBadge(sess?.status);
                    const isOwner = owner?.id === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          if (m.sessionId) onOpenSession(m.sessionId);
                          else onOpenGroup(group.id);
                        }}
                        className="group/sub flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-accent/70 cursor-pointer"
                      >
                        <span className="h-3 w-2 shrink-0 border-b border-l border-border rounded-bl-[3px] -mt-1.5" />
                        <SessionAvatar
                          label={m.name}
                          color={m.avatarColor}
                          shape={m.avatarShape}
                          size="xs"
                          variant="agent"
                          isMaster={m.isMaster}
                          animated={false}
                          className="!h-[18px] !w-[18px]"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-foreground">
                          {m.name}
                        </span>
                        {isOwner && (
                          <Crown
                            className="h-2.5 w-2.5 shrink-0 text-amber-500"
                            aria-label="群负责人"
                          />
                        )}
                        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
                          <span
                            className={cn("h-1.5 w-1.5 rounded-full", st.dot)}
                          />
                          <span>{st.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    // 单 Agent / 单聊会话卡
    const { session: s, agent: bound, projectName, updatedAt } = item;
    const st = sessionStatusBadge(s.status);
    const kindLabel = bound
      ? bound.isMaster
        ? "总控"
        : "Agent"
      : "单聊";

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onOpenSession(s.id)}
        className="group flex w-full items-start gap-2.5 rounded-xl border border-border bg-surface/90 p-2.5 text-left transition-colors hover:border-foreground/20 hover:bg-surface cursor-pointer"
      >
        <SessionAvatar
          label={bound?.name || s.title}
          color={bound?.avatarColor || s.avatarColor}
          shape={bound?.avatarShape || s.avatarShape}
          size="sm"
          variant={bound ? "agent" : "direct"}
          isMaster={Boolean(bound?.isMaster)}
          animated={false}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {bound ? (bound.isMaster ? "Leader" : bound.name) : s.title}
            </span>
            <span className="shrink-0 rounded-md border border-border px-1.5 py-0.2 text-[9.5px] text-muted-foreground">
              {kindLabel}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <span className="truncate">{projectName}</span>
            <span className="opacity-40">·</span>
            <span className="shrink-0">{formatShortTime(updatedAt)}</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-muted-foreground/85">
            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", st.dot)} />
            <span className="truncate">
              {bound
                ? bound.isMaster
                  ? "项目唯一总控 Leader"
                  : bound.role || modelForAgent(bound)
                : s.turnCount > 0
                  ? `已完成 ${s.turnCount} 轮对话`
                  : "单聊就绪"}
            </span>
          </div>
        </div>
      </button>
    );
  };

  const shortenPath = (p?: string | null) =>
    p ? p.replace(/^\/Users\/[^/]+/, "~") : "未绑定本地目录";

  const bucketIcon = (key: StatusBucketKey) => {
    switch (key) {
      case "pending":
        return <ShieldAlert className="h-3.5 w-3.5 text-amber-500 shrink-0" />;
      case "running":
        return (
          <Loader2 className="h-3.5 w-3.5 text-blue-500 animate-spin shrink-0" />
        );
      case "done":
        return (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        );
      case "ready":
        return <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />;
    }
  };

  return (
    <ScrollArea className="h-full flex-1 bg-background">
      <div className="mx-auto max-w-[1260px] space-y-5 px-5 py-5">
        {/* ==================== 顶部标题 + 单行精炼状态摘要 ==================== */}
        {scopedProject ? (
          <section className="space-y-2.5 px-0.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground">
                  <Folder className="h-3.5 w-3.5" />
                </span>
                <h1 className="truncate text-[19px] font-bold tracking-tight text-foreground">
                  {scopedProject.name}
                </h1>
              </div>

              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                {onEnterProjectIm && (
                  <button
                    type="button"
                    onClick={() => onEnterProjectIm(scopedProject)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background transition-opacity hover:opacity-90 whitespace-nowrap cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    开始对话
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNewSession("team")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-accent whitespace-nowrap cursor-pointer"
                >
                  <Users className="h-3.5 w-3.5" />
                  新建群组
                </button>
                <button
                  type="button"
                  onClick={() => onNewSession("agent")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-accent whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  添加成员
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    pendingSessions.length > 0
                      ? "bg-amber-500 animate-pulse"
                      : runningSessions.length > 0
                        ? "bg-blue-500 animate-pulse"
                        : "bg-emerald-500"
                  )}
                />
                {pendingSessions.length > 0
                  ? `${pendingSessions.length} 项待处理`
                  : runningSessions.length > 0
                    ? `${runningSessions.length} 项进行中`
                    : "全部就绪"}
              </span>
              <span className="opacity-40">·</span>
              <span className="tabular-nums">
                {uniqueLeaders.length + memberAgents.length} 位成员
              </span>
              <span className="opacity-40">·</span>
              <span className="tabular-nums">{visibleGroups.length} 个群组</span>
              {scopedProject.paths[0] && (
                <>
                  <span className="opacity-40">·</span>
                  <span
                    className="min-w-0 truncate font-mono text-[11.5px] opacity-80"
                    title={scopedProject.paths[0]}
                  >
                    {shortenPath(scopedProject.paths[0])}
                  </span>
                </>
              )}
            </div>
          </section>
        ) : (
          <section className="space-y-2.5 px-0.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-[19px] font-bold tracking-tight text-foreground">
                全局总览
              </h1>

              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNewSession("direct")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background transition-opacity hover:opacity-90 whitespace-nowrap cursor-pointer"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  新会话
                </button>
                <button
                  type="button"
                  onClick={() => onNewSession("team")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-accent whitespace-nowrap cursor-pointer"
                >
                  <Users className="h-3.5 w-3.5" />
                  新建群组
                </button>
                <button
                  type="button"
                  onClick={onNewProject}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-accent whitespace-nowrap cursor-pointer"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  新建项目
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    pendingSessions.length > 0
                      ? "bg-amber-500 animate-pulse"
                      : runningSessions.length > 0
                        ? "bg-blue-500 animate-pulse"
                        : "bg-emerald-500"
                  )}
                />
                {pendingSessions.length > 0
                  ? `${pendingSessions.length} 项待处理`
                  : runningSessions.length > 0
                    ? `${runningSessions.length} 项进行中`
                    : "全部就绪"}
              </span>
              <span className="opacity-40">·</span>
              <span className="tabular-nums">{projects.length} 个项目空间</span>
              <span className="opacity-40">·</span>
              <span className="tabular-nums">
                {uniqueLeaders.length + memberAgents.length} 位成员
              </span>
              <span className="opacity-40">·</span>
              <span className="tabular-nums">{visibleGroups.length} 个群组</span>
            </div>
          </section>
        )}

        {/* ==================== 全局模式：横向可滑动 4 列状态分组看板（大模块） ==================== */}
        {!scopedProject && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-2">
                <h2 className="text-[13.5px] font-semibold text-foreground">
                  全局任务状态看板
                </h2>
                <span className="text-[11px] text-muted-foreground">
                  按状态聚合全项目群聊、Agent 与单聊，左右滑动查看全部状态列
                </span>
              </div>
            </div>

            <div className="flex gap-3 overflow-x-auto pb-2">
              {BOARD_COLUMNS.map((col) => {
                const items = kanbanColumns[col.key];
                return (
                  <div
                    key={col.key}
                    className="flex w-[286px] shrink-0 flex-col rounded-2xl border border-border bg-surface/45"
                  >
                    {/* 状态列标题 */}
                    <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        {bucketIcon(col.key)}
                        <span className="truncate text-[12.5px] font-semibold text-foreground">
                          {col.title}
                        </span>
                      </div>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums shrink-0",
                          col.badgeCls
                        )}
                      >
                        {items.length}
                      </span>
                    </div>

                    {/* 列内独立竖向可滚动列表 */}
                    <div className="max-h-[420px] min-h-[160px] space-y-2 overflow-y-auto p-2.5">
                      {items.length === 0 ? (
                        <div className="flex h-[136px] items-center justify-center rounded-xl border border-dashed border-border/80 px-4 text-center text-[11.5px] text-muted-foreground">
                          {col.emptyText}
                        </div>
                      ) : (
                        items.map(renderBoardCard)
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ==================== 全局模式：项目空间 Bento 网格 ==================== */}
        {!scopedProject && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-[13.5px] font-semibold text-foreground">
                项目空间 ({projects.length})
              </h2>
              <button
                type="button"
                onClick={onNewProject}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                新建项目空间
              </button>
            </div>

            {projects.length === 0 ? (
              <div className="v4-bento-card flex flex-col items-center justify-center gap-3 py-10 text-center">
                <p className="text-[13px] font-medium text-foreground">
                  尚未关联本地项目目录
                </p>
                <p className="text-[12px] text-muted-foreground">
                  创建一个项目空间，系统将自动配备专属唯一 Leader Agent。
                </p>
                <button
                  type="button"
                  onClick={onNewProject}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-4 text-[12px] font-medium text-background cursor-pointer"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  创建项目
                </button>
              </div>
            ) : (
              <div className="v4-project-grid">
                {projects.map((proj) => {
                  const pLeader =
                    agents.find(
                      (a) => a.projectId === proj.id && a.isMaster && !a.teamId
                    ) ??
                    agents.find((a) => a.projectId === proj.id && a.isMaster) ??
                    null;
                  const pMembers = agents.filter(
                    (a) => a.projectId === proj.id && !a.isMaster
                  );
                  const pGroups = groups.filter((g) => g.projectId === proj.id);
                  const pRunning = sessions.filter(
                    (s) =>
                      !s.archived &&
                      s.status === "running" &&
                      (s.projectId === proj.id ||
                        proj.paths.includes(s.workspacePath))
                  ).length;

                  return (
                    <div
                      key={proj.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onEnterProject(proj)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onEnterProject(proj);
                        }
                      }}
                      className="v4-bento-card group flex min-w-0 flex-col justify-between gap-3.5 p-4 text-left cursor-pointer"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-accent/70 text-foreground">
                              <Folder className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-[13.5px] font-semibold text-foreground">
                                {proj.name}
                              </div>
                              <div className="truncate font-mono text-[11px] text-muted-foreground">
                                {shortenPath(proj.paths[0])}
                              </div>
                            </div>
                          </div>
                          <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                        </div>

                        {pLeader && (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-surface-elevated px-2.5 py-1.5 text-[11px]">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Crown className="h-3 w-3 shrink-0 text-muted-foreground" />
                              <span className="truncate font-medium text-foreground">
                                Leader
                              </span>
                              <span className="truncate text-muted-foreground">
                                · {modelForAgent(pLeader)}
                              </span>
                            </span>
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {pGroups.slice(0, 2).map((g) => {
                            const gMembers = g.memberAgentIds
                              .map((id) => agentById.get(id))
                              .filter((x): x is SpaceAgent => Boolean(x));
                            return (
                              <TeamCollageAvatar
                                key={g.id}
                                members={gMembers}
                                ownerAgentId={g.ownerAgentId}
                                size="xs"
                              />
                            );
                          })}
                          <span className="truncate">
                            {pGroups.length} 群组 · {pMembers.length} 成员
                          </span>
                        </div>
                        {pRunning > 0 && (
                          <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-foreground">
                            {pRunning} 运行中
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ==================== 项目模式：成员矩阵 + 群组 + 实时动态 ==================== */}
        {scopedProject && (
          <>
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <h2 className="text-[13.5px] font-semibold text-foreground">
                  项目成员 ({uniqueLeaders.length + memberAgents.length})
                </h2>
                <div className="flex items-center gap-2">
                  {visibleGroups.length === 0 && (
                    <button
                      type="button"
                      disabled={applyingPreset}
                      onClick={async () => {
                        setApplyingPreset(true);
                        try {
                          await onApplyPreset(
                            scopedProject.id,
                            "fullstack-squad"
                          );
                        } finally {
                          setApplyingPreset(false);
                        }
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-surface px-2.5 text-[11.5px] font-medium text-foreground transition-colors hover:bg-accent cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" />
                      {applyingPreset ? "组建中..." : "一键组建默认团队"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNewSession("agent")}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加
                  </button>
                </div>
              </div>

              <div className="v4-agent-grid">
                {[...uniqueLeaders, ...memberAgents].map((agent) => {
                  const sess = agent.sessionId
                    ? sessions.find((s) => s.id === agent.sessionId)
                    : null;
                  const st = sessionStatusBadge(sess?.status);
                  const displayName = agent.isMaster ? "Leader" : agent.name;
                  const modelName = modelForAgent(agent);
                  const roleText = agent.isMaster
                    ? agent.role || "统筹项目需求、任务拆解与跨角色协作"
                    : agent.role || "协作成员";
                  const subtitle = agent.isMaster
                    ? `项目总控 · ${roleText}`
                    : roleText;

                  return (
                    <CodexHoverCard
                      key={agent.id}
                      placement="bottom"
                      delayMs={480}
                      content={{
                        headIcon: (
                          <EngineMarkIcon
                            loopPlugin={sess?.loopPlugin}
                            className="h-3.5 w-3.5"
                          />
                        ),
                        title: displayName,
                        metaText: `${modelName} · ${st.label}`,
                        detailText: roleText,
                        actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
                        actionLabel: `与 ${displayName} 对话`,
                        onAction: agent.sessionId
                          ? () => onOpenSession(agent.sessionId!)
                          : undefined,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (agent.sessionId) onOpenSession(agent.sessionId);
                        }}
                        className="v4-bento-card group flex w-full min-w-0 items-center gap-3 p-3.5 text-left cursor-pointer"
                      >
                        <SessionAvatar
                          label={agent.name}
                          color={agent.avatarColor}
                          shape={agent.avatarShape}
                          size="md"
                          variant="agent"
                          isMaster={agent.isMaster}
                          animated
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13.5px] font-semibold text-foreground whitespace-nowrap">
                              {displayName}
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
                              <EngineMarkIcon
                                loopPlugin={sess?.loopPlugin}
                                className="h-3.5 w-3.5 opacity-80"
                              />
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  st.dot
                                )}
                                title={st.label}
                              />
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground whitespace-nowrap">
                            {subtitle}
                          </p>
                        </div>
                      </button>
                    </CodexHoverCard>
                  );
                })}
              </div>
            </section>

            {/* 群组网格 */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <h2 className="text-[13.5px] font-semibold text-foreground">
                  协作群组 ({visibleGroups.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNewSession("team")}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建
                </button>
              </div>

              {visibleGroups.length === 0 ? (
                <div className="v4-bento-card flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="text-[12.5px] text-muted-foreground">
                    将多个成员组成协作群组，让不同角色一起配合完成任务。
                  </div>
                  <button
                    type="button"
                    onClick={() => onNewSession("team")}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background cursor-pointer"
                  >
                    <Users className="h-3.5 w-3.5" />
                    新建群组
                  </button>
                </div>
              ) : (
                <div className="v4-split-grid">
                  {visibleGroups.map((group) => {
                    const gMembers = group.memberAgentIds
                      .map((id) => agentById.get(id))
                      .filter((x): x is SpaceAgent => Boolean(x));
                    const owner =
                      (group.ownerAgentId
                        ? agentById.get(group.ownerAgentId)
                        : null) ??
                      gMembers[0] ??
                      null;
                    const memberNames = gMembers
                      .map((m) => (m.isMaster ? "Leader" : m.name))
                      .join("、");

                    return (
                      <CodexHoverCard
                        key={group.id}
                        placement="bottom"
                        delayMs={480}
                        content={{
                          headIcon: <Users className="h-3.5 w-3.5" />,
                          title: group.name,
                          metaIcon: <Crown className="h-3.5 w-3.5" />,
                          metaText: `${gMembers.length} 位成员${owner ? ` · 负责人 ${owner.name}` : ""}`,
                          detailText: memberNames
                            ? `成员：${memberNames}`
                            : "暂未添加成员，进入后可随时拉入项目成员",
                          actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
                          actionLabel: "进入群聊",
                          onAction: () => onOpenGroup(group.id),
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenGroup(group.id)}
                          className="v4-bento-card group flex w-full min-w-0 items-center gap-3.5 p-4 text-left cursor-pointer"
                        >
                          <TeamCollageAvatar
                            members={gMembers}
                            ownerAgentId={owner?.id ?? null}
                            size="lg"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-[13.5px] font-semibold text-foreground">
                                {group.name}
                              </span>
                              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                {gMembers.length} 人
                              </span>
                            </div>
                            {owner ? (
                              <div className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
                                <Crown className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span className="truncate">
                                  负责人 · {owner.name}
                                </span>
                              </div>
                            ) : (
                              <div className="truncate text-[11.5px] text-muted-foreground/75">
                                暂未添加成员
                              </div>
                            )}
                          </div>
                          <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                        </button>
                      </CodexHoverCard>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 项目模式底部双栏：待复核/进行中 + 最近动态 */}
            <section className="v4-split-grid">
              <div className="v4-bento-card min-w-0 space-y-3 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-foreground">
                    待处理与进行中 (
                    {pendingSessions.length + runningSessions.length})
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    实时同步
                  </span>
                </div>
                {pendingSessions.length + runningSessions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-6 text-center text-[12px] text-muted-foreground">
                    当前项目所有 Agent 均处于就绪状态，无阻塞审批
                  </div>
                ) : (
                  <div className="space-y-2">
                    {[...pendingSessions, ...runningSessions]
                      .slice(0, 6)
                      .map(renderSessionRowCard)}
                  </div>
                )}
              </div>

              <div className="v4-bento-card min-w-0 space-y-3 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-foreground">
                    最近动态
                  </h3>
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {visibleSessions.length}
                  </span>
                </div>
                {visibleSessions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-6 text-center text-[12px] text-muted-foreground">
                    暂无对话记录，点击上方按钮开启第一次协作
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleSessions.slice(0, 6).map(renderSessionRowCard)}
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </ScrollArea>
  );
}
