import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Crown,
  FolderPlus,
  MessageSquare,
  MessageSquarePlus,
  PanelRightOpen,
  Plus,
  Shield,
  Sparkles,
  Users,
} from "lucide-react";
import { EngineMarkIcon } from "@/components/ui/modern-icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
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

/**
 * VibeOne v4 现代柔和圆角 Bento 总览：
 * - 全局首页：快速启动卡 + 多项目 Bento 卡片网格（展示唯一 Leader 与群组拼贴缩略图）+ 待复核与近期动态；
 * - 项目总览：4 格自适应 KPI（容器查询防拥挤，绝不出现中文竖排）+ 唯一 Leader 与单 Agent 矩阵 + Agent 群组（含负责人）+ 任务态势。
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
  onOpenCode,
  onApplyPreset,
  onNewSession,
  onNewProject,
}: SpaceOverviewProps) {
  const [applyingPreset, setApplyingPreset] = useState(false);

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
    // 兜底：若项目暂无 teamId 为空的 Leader，则回退取第一个 isMaster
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

  const defaultProfile = profiles[0] ?? null;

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
        cls: "bg-primary/12 text-primary",
        dot: "bg-primary animate-pulse",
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
    const proj = s.projectId ? projectById.get(s.projectId) : null;
    const st = sessionStatusBadge(s.status);
    return (
      <button
        key={s.id}
        type="button"
        onClick={() => onOpenSession(s.id)}
        className="group flex w-full items-center gap-3 rounded-xl border border-border/70 bg-background/50 px-3 py-2.5 text-left transition-all hover:border-primary/35 hover:bg-surface cursor-pointer"
      >
        <span
          className="h-7 w-[3px] shrink-0 rounded-full"
          style={{
            backgroundColor:
              bound?.avatarColor || proj?.color || "#3564f5",
          }}
        />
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
              {bound
                ? bound.isMaster
                  ? "Leader"
                  : bound.name
                : s.title}
            </span>
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                st.dot
              )}
              title={st.label}
            />
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">
              {bound ? (bound.isMaster ? "项目总控" : bound.role || "协作成员") : "对话"}
            </span>
            <span className="shrink-0 opacity-75">
              {formatShortTime(s.updatedAt)}
            </span>
          </div>
        </div>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" />
      </button>
    );
  };

  return (
    <ScrollArea className="h-full flex-1 bg-background">
      <div className="mx-auto max-w-[1100px] space-y-5 px-5 py-5">
        {/* ==================== 顶部极简标题栏（去除冗余大段技术说明书） ==================== */}
        {scopedProject ? (
          <section className="flex flex-wrap items-center justify-between gap-3 px-0.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: scopedProject.color || "#3f3f46" }}
              />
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
          </section>
        ) : (
          <section className="flex flex-wrap items-center justify-between gap-3 px-0.5">
            <h1 className="text-[19px] font-bold tracking-tight text-foreground">
              首页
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
          </section>
        )}

        {/* ==================== 4 格极简指标卡（去废话、一眼直观） ==================== */}
        <section className="v4-kpi-grid">
          <div className="v4-bento-card flex min-w-0 items-center justify-between px-4 py-3.5">
            <div>
              <div className="text-[11.5px] text-muted-foreground">成员</div>
              <div className="mt-1 text-[22px] font-bold leading-none tabular-nums text-foreground">
                {uniqueLeaders.length + memberAgents.length}
              </div>
            </div>
            <Crown className="h-4 w-4 shrink-0 text-muted-foreground/55" />
          </div>

          <div className="v4-bento-card flex min-w-0 items-center justify-between px-4 py-3.5">
            <div>
              <div className="text-[11.5px] text-muted-foreground">群组</div>
              <div className="mt-1 text-[22px] font-bold leading-none tabular-nums text-foreground">
                {visibleGroups.length}
              </div>
            </div>
            <Users className="h-4 w-4 shrink-0 text-muted-foreground/55" />
          </div>

          <div className="v4-bento-card flex min-w-0 items-center justify-between px-4 py-3.5">
            <div>
              <div className="text-[11.5px] text-muted-foreground">进行中</div>
              <div className="mt-1 text-[22px] font-bold leading-none tabular-nums text-foreground">
                {runningSessions.length}
              </div>
            </div>
            <Clock className="h-4 w-4 shrink-0 text-muted-foreground/55" />
          </div>

          <div className="v4-bento-card flex min-w-0 items-center justify-between px-4 py-3.5">
            <div>
              <div className="text-[11.5px] text-muted-foreground">待处理</div>
              <div className="mt-1 text-[22px] font-bold leading-none tabular-nums text-amber-600 dark:text-amber-400">
                {pendingSessions.length}
              </div>
            </div>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground/55" />
          </div>
        </section>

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
                className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline cursor-pointer"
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-[12px] font-medium text-primary-foreground cursor-pointer"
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
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold text-white shadow-2xs"
                              style={{
                                backgroundColor: proj.color || "#3564f5",
                              }}
                            >
                              {proj.name
                                .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, "")
                                .slice(0, 2)
                                .toUpperCase() || "PR"}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-[13.5px] font-semibold text-foreground">
                                {proj.name}
                              </div>
                              <div className="truncate text-[11px] text-muted-foreground">
                                {proj.paths[0] || "未绑定本地目录"}
                              </div>
                            </div>
                          </div>
                          <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                        </div>

                        {/* Leader 状态条 */}
                        {pLeader && (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-surface-elevated px-2.5 py-1.5 text-[11px]">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Crown className="h-3 w-3 shrink-0 text-amber-500" />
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
                          <span className="shrink-0 rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-medium text-primary">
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

        {/* ==================== 项目模式：唯一 Leader + 单 Agent 阵容 + Agent 群组 ==================== */}
        {scopedProject && (
          <>
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <h2 className="text-[13.5px] font-semibold text-foreground">
                  成员 ({uniqueLeaders.length + memberAgents.length})
                </h2>
                <div className="flex items-center gap-2">
                  {visibleGroups.length === 0 && (
                    <button
                      type="button"
                      disabled={applyingPreset}
                      onClick={async () => {
                        setApplyingPreset(true);
                        try {
                          await onApplyPreset(scopedProject.id, "fullstack-squad");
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
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => {
                        if (agent.sessionId) onOpenSession(agent.sessionId);
                      }}
                      title={`${agent.isMaster ? "Leader" : agent.name} · ${modelForAgent(agent)}`}
                      className="v4-bento-card group flex min-w-0 items-center gap-3 p-3.5 text-left cursor-pointer"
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
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-foreground">
                            {agent.isMaster ? "Leader" : agent.name}
                          </span>
                          <span
                            className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)}
                            title={st.label}
                          />
                        </div>
                        <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                          {agent.isMaster ? "项目总控" : agent.role || "协作成员"}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 群组网格 */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <h2 className="text-[13.5px] font-semibold text-foreground">
                  群组 ({visibleGroups.length})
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
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => onOpenGroup(group.id)}
                        className="v4-bento-card group flex min-w-0 items-center gap-3.5 p-4 text-left cursor-pointer"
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
                            <div
                              className="flex items-center gap-1 text-[11.5px] text-muted-foreground"
                              title={`群负责人：${owner.name}`}
                            >
                              <Crown className="h-3 w-3 shrink-0 text-amber-500" />
                              <span className="truncate">{owner.name}</span>
                            </div>
                          ) : (
                            <div className="truncate text-[11.5px] text-muted-foreground/75">
                              暂未添加成员
                            </div>
                          )}
                        </div>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {/* ==================== 底部双栏：待复核/进行中 + 近期动态 ==================== */}
        <section className="v4-split-grid">
          <div className="v4-bento-card min-w-0 space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-foreground">
                待处理与进行中 ({pendingSessions.length + runningSessions.length})
              </h3>
              <span className="text-[11px] text-muted-foreground">实时同步</span>
            </div>
            {pendingSessions.length + runningSessions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-6 text-center text-[12px] text-muted-foreground">
                当前所有 Agent 均处于就绪状态，无阻塞审批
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
      </div>
    </ScrollArea>
  );
}
