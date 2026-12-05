import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  FolderOpen,
  MessageSquarePlus,
  Plus,
  Shield,
  Sparkles,
  Users,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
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
  onOpenSession: (sessionId: string) => void;
  onOpenGroup: (groupId: string) => void;
  onOpenCode: () => void;
  onApplyPreset: (projectId: string, presetId: string) => Promise<void>;
  onNewSession: (kind?: "direct" | "agent" | "team") => void;
  onNewProject: () => void;
}

interface BoardCardItem {
  id: string;
  kind: "session" | "team";
  title: string;
  subtitle: string;
  projectName: string;
  statusText: string;
  bucket: "active" | "waiting" | "ready";
  updatedAt: number;
  avatarColor?: string;
  avatarShape?: string;
  isMaster?: boolean;
  isAgent?: boolean;
  memberCount?: number;
  onClick: () => void;
}

/**
 * 1:1 复刻原版 `main:ProjectSpaces.tsx` 的 Agent 协作空间总览（`SpaceOverview`）：
 * - 极简大标题 + 副说明 + 轻盈 1px 细描边操作按钮；
 * - 全局首页展示无缝 1px 细线项目卡片网格（点击直接进入项目专属空间）；
 * - 主体采用原版经典三列看板（进行中 / 待处理 / 最近对话），自然承载 Master、预设 Agent、Agent Team 与单聊。
 */
export function SpaceOverview({
  projects,
  scopedProject,
  sessions,
  agents,
  groups,
  profiles,
  onEnterProject,
  onOpenSession,
  onOpenGroup,
  onOpenCode,
  onApplyPreset,
  onNewSession,
  onNewProject,
}: SpaceOverviewProps) {
  const [applyingPreset, setApplyingPreset] = useState(false);

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of agents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [agents]);

  const projectNameFor = (projectId?: string | null, workspacePath?: string) => {
    if (projectId) {
      const hit = projects.find((p) => p.id === projectId);
      if (hit) return hit.name;
    }
    if (workspacePath) {
      const hit = projects.find((p) => p.paths.includes(workspacePath));
      if (hit) return hit.name;
    }
    return "工作区";
  };

  const visibleSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          !s.archived &&
          (!scopedProject ||
            s.projectId === scopedProject.id ||
            scopedProject.paths.includes(s.workspacePath))
      ),
    [sessions, scopedProject]
  );

  const visibleGroups = useMemo(
    () =>
      groups.filter(
        (g) => !scopedProject || g.projectId === scopedProject.id
      ),
    [groups, scopedProject]
  );

  // 当前空间可见的 Leader Agent 与其他预设 Agent（Leader 始终置顶，不可删除）
  const visibleSpaceAgents = useMemo(
    () =>
      agents
        .filter((a) => !scopedProject || a.projectId === scopedProject.id)
        .sort((a, b) => Number(Boolean(b.isMaster)) - Number(Boolean(a.isMaster))),
    [agents, scopedProject]
  );

  const boardCards = useMemo<BoardCardItem[]>(() => {
    const cards: BoardCardItem[] = [];

    for (const s of visibleSessions) {
      const bound = agentBySessionId.get(s.id);
      const bucket: BoardCardItem["bucket"] =
        s.status === "running"
          ? "active"
          : s.status === "waiting_approval" || s.status === "error"
            ? "waiting"
            : "ready";
      const statusText =
        s.status === "running"
          ? "执行中"
          : s.status === "waiting_approval"
            ? "等待处理"
            : s.status === "error"
              ? "需检查"
              : "就绪";
      const prof = profiles.find((p) => p.id === (bound?.profileId ?? s.profileId));
      const modelLabel = s.model || bound?.model || prof?.modelName || prof?.name || "";
      const subtitle = bound
        ? bound.role || (s.turnCount > 0 ? `已完成 ${s.turnCount} 轮对话` : "尚未开始对话")
        : s.turnCount > 0
          ? `单聊 · 已进行 ${s.turnCount} 轮对话${modelLabel ? ` · ${modelLabel}` : ""}`
          : `普通单聊 · 尚未开始对话${modelLabel ? ` · ${modelLabel}` : ""}`;

      cards.push({
        id: `session:${s.id}`,
        kind: "session",
        title: bound
          ? bound.isMaster
            ? s.title
            : `@${bound.name}`
          : s.title,
        subtitle,
        projectName: projectNameFor(s.projectId, s.workspacePath),
        statusText,
        bucket,
        updatedAt: s.updatedAt,
        avatarColor: bound?.avatarColor || s.avatarColor,
        avatarShape: bound?.avatarShape || s.avatarShape,
        isMaster: Boolean(bound?.isMaster),
        isAgent: Boolean(bound),
        onClick: () => onOpenSession(s.id),
      });
    }

    for (const g of visibleGroups) {
      const lastMsg = g.messages[g.messages.length - 1];
      const memberNames = g.memberAgentIds
        .map((id) => agents.find((a) => a.id === id)?.name)
        .filter(Boolean)
        .join(" · ");
      const hasRunningMember = g.memberAgentIds.some((id) => {
        const sid = agents.find((a) => a.id === id)?.sessionId;
        return sid
          ? sessions.some((s) => s.id === sid && s.status === "running")
          : false;
      });
      cards.push({
        id: `team:${g.id}`,
        kind: "team",
        title: g.name,
        subtitle: lastMsg
          ? `${lastMsg.senderName}：${lastMsg.content.slice(0, 140)}`
          : memberNames
            ? `成员：${memberNames}`
            : "尚未开始协作对话",
        projectName: projectNameFor(g.projectId),
        statusText: hasRunningMember ? "协作中" : "就绪",
        bucket: hasRunningMember ? "active" : "ready",
        updatedAt: g.updatedAt,
        memberCount: g.memberAgentIds.length,
        onClick: () => onOpenGroup(g.id),
      });
    }

    return cards.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [
    visibleSessions,
    visibleGroups,
    agentBySessionId,
    agents,
    profiles,
    sessions,
    projects,
    onOpenSession,
    onOpenGroup,
  ]);

  const columns: Array<{
    id: BoardCardItem["bucket"];
    name: string;
    emptyText: string;
  }> = [
    { id: "active", name: "进行中", emptyText: "当前没有进行中的任务" },
    { id: "waiting", name: "待处理", emptyText: "当前没有待处理事项" },
    { id: "ready", name: "最近对话", emptyText: "暂无对话" },
  ];

  const targetPresetProject = scopedProject ?? projects[0] ?? null;

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-background">
      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-[1160px] px-7 py-7 space-y-7">
          {/* 1:1 复刻原版极简 Header */}
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-foreground leading-tight">
                {scopedProject ? scopedProject.name : "首页"}
              </h1>
              <p className="mt-1.5 text-[12px] text-muted-foreground">
                {scopedProject
                  ? "在这个项目里组织 Master 指挥官、预设 Agent、Agent Team 与代码。"
                  : "所有项目的对话、预设 Agent 与 Agent Team，集中在这里。"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {scopedProject && (
                <button
                  type="button"
                  onClick={onOpenCode}
                  className="inline-flex items-center gap-1.5 rounded-[7px] border border-border bg-transparent px-2.5 py-1.5 text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>代码</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNewSession("agent")}
                className="inline-flex items-center gap-1.5 rounded-[7px] border border-border bg-transparent px-2.5 py-1.5 text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Agent</span>
              </button>
              <button
                type="button"
                onClick={() => onNewSession("team")}
                className="inline-flex items-center gap-1.5 rounded-[7px] border border-border bg-transparent px-2.5 py-1.5 text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
              >
                <Users className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Agent Team</span>
              </button>
              <button
                type="button"
                onClick={() => onNewSession("direct")}
                className="inline-flex items-center gap-1.5 rounded-[7px] bg-foreground px-3 py-1.5 text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>新建会话</span>
              </button>
            </div>
          </header>

          {/* 全局首页：1:1 复刻原版 `.space-projects` 1px 细线无缝项目网格 */}
          {!scopedProject && (
            <section>
              {projects.length > 0 ? (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-px overflow-hidden rounded-[10px] border border-border bg-border">
                  {projects.map((p) => {
                    const count = sessions.filter(
                      (s) =>
                        !s.archived &&
                        (s.projectId === p.id || p.paths.includes(s.workspacePath))
                    ).length;
                    const teamCount = groups.filter(
                      (g) => g.projectId === p.id
                    ).length;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onEnterProject(p)}
                        className="group flex min-w-0 items-center gap-3.5 bg-background px-5 py-4 text-left transition-colors hover:bg-accent cursor-pointer"
                      >
                        <FolderOpen className="h-5 w-5 shrink-0 text-muted-foreground" />
                        <span className="grid min-w-0 flex-1 gap-1">
                          <strong className="truncate text-[13px] font-medium text-foreground">
                            {p.name}
                          </strong>
                          <small className="truncate text-[10.5px] text-muted-foreground">
                            {p.paths.length} 个目录 · {count} 个对话
                            {teamCount > 0 ? ` · ${teamCount} 个 Team` : ""}
                          </small>
                        </span>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-[10px] border border-dashed border-border px-5 py-4 text-[12px] text-muted-foreground">
                  <span>尚未创建工程项目，先创建一个项目并绑定本地工作目录。</span>
                  <button
                    type="button"
                    onClick={onNewProject}
                    className="rounded-[7px] border border-border px-3 py-1.5 text-[11.5px] text-foreground hover:bg-accent cursor-pointer"
                  >
                    新建项目
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 空间成员阵容条：始终直观展示默认 Leader Agent 与其他预设 Agent */}
          {visibleSpaceAgents.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-[12px] font-medium text-foreground">
                  {scopedProject ? "空间 Agent 成员" : "Leader 与预设 Agent"}
                  <small className="ml-2 text-[10.5px] font-normal text-muted-foreground tabular-nums">
                    {visibleSpaceAgents.length}
                  </small>
                </h2>
                <button
                  type="button"
                  onClick={() => onNewSession("agent")}
                  className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  + 添加 Agent
                </button>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2.5">
                {visibleSpaceAgents.map((agent) => {
                  const sess = agent.sessionId
                    ? sessions.find((s) => s.id === agent.sessionId)
                    : undefined;
                  const prof = profiles.find((p) => p.id === agent.profileId);
                  const modelLabel =
                    sess?.model || agent.model || prof?.modelName || prof?.name || "";
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() =>
                        agent.sessionId && onOpenSession(agent.sessionId)
                      }
                      className="flex min-w-0 items-center gap-3 rounded-[10px] border border-border bg-surface px-3.5 py-3 text-left transition-colors hover:bg-accent cursor-pointer"
                    >
                      <SessionAvatar
                        label={agent.name}
                        color={agent.avatarColor}
                        shape={agent.avatarShape}
                        size="sm"
                        isMaster={agent.isMaster}
                        animated
                        className="!h-[32px] !w-[32px]"
                      />
                      <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
                        <strong className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                          <span className="truncate">
                            {agent.isMaster ? "Leader Agent" : agent.name}
                          </span>
                          {agent.isMaster && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.2 text-[9.5px] text-amber-700 dark:text-amber-400 bg-amber-500/12">
                              <Shield className="h-2.5 w-2.5" />
                              固定
                            </span>
                          )}
                        </strong>
                        <small className="truncate text-[10.5px] text-muted-foreground">
                          {agent.role}
                        </small>
                        <small className="truncate text-[10px] text-muted-foreground/80">
                          {projectNameFor(agent.projectId)}
                          {modelLabel ? ` · ${modelLabel}` : ""}
                        </small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* 1:1 复刻原版 `.space-board` 三列状态看板 */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 items-start">
            {columns.map((col) => {
              const items = boardCards.filter((c) => c.bucket === col.id);
              return (
                <section key={col.id} className="min-w-0">
                  <header className="mb-3 flex items-center gap-2 border-b border-border pb-2">
                    <h2 className="text-[12px] font-medium text-foreground">
                      {col.name}
                    </h2>
                    <small className="text-[10.5px] text-muted-foreground tabular-nums">
                      {items.length}
                    </small>
                  </header>

                  {items.length > 0 ? (
                    <div className="space-y-2.5">
                      {items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={item.onClick}
                          className="block w-full min-w-0 rounded-[10px] border border-border bg-surface p-3.5 text-left transition-colors hover:bg-accent cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {item.kind === "team" ? (
                              <span className="grid h-[19px] w-[19px] shrink-0 place-items-center text-muted-foreground">
                                <Users className="h-4 w-4" />
                              </span>
                            ) : (
                              <SessionAvatar
                                label={item.title}
                                color={item.avatarColor}
                                shape={item.avatarShape}
                                size="xs"
                                variant={item.isAgent ? "agent" : "direct"}
                                isMaster={item.isMaster}
                                animated={Boolean(item.isAgent)}
                                className="!h-[19px] !w-[19px]"
                              />
                            )}
                            <strong className="truncate flex-1 text-[12px] font-medium text-foreground">
                              {item.title}
                            </strong>
                            {item.isMaster ? (
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                Master
                              </span>
                            ) : item.kind === "team" ? (
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                Team · {item.memberCount}
                              </span>
                            ) : null}
                          </div>

                          <p className="my-2.5 line-clamp-3 text-[11px] leading-[1.65] text-muted-foreground break-words">
                            {item.subtitle}
                          </p>

                          <div className="text-[10px] text-muted-foreground">
                            {item.projectName} · {item.statusText}
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="py-2 text-[11.5px] text-muted-foreground/80">
                      {col.emptyText}
                    </p>
                  )}
                </section>
              );
            })}
          </div>

          {/* 极简克制的快速组建 Agent Team 模板入口（无厚重大卡，静默服务） */}
          {targetPresetProject && visibleGroups.length === 0 && (
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-[11.5px] text-muted-foreground">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                <span>快速导入带默认 Master 指挥官的 Agent Team 模板：</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={applyingPreset}
                  onClick={async () => {
                    setApplyingPreset(true);
                    try {
                      await onApplyPreset(targetPresetProject.id, "dev-qa-pair");
                    } finally {
                      setApplyingPreset(false);
                    }
                  }}
                  className="rounded-[7px] border border-border px-2.5 py-1 text-[11px] text-foreground hover:bg-accent disabled:opacity-50 cursor-pointer"
                >
                  研发 + 测试 Team
                </button>
                <button
                  type="button"
                  disabled={applyingPreset}
                  onClick={async () => {
                    setApplyingPreset(true);
                    try {
                      await onApplyPreset(
                        targetPresetProject.id,
                        "fullstack-squad"
                      );
                    } finally {
                      setApplyingPreset(false);
                    }
                  }}
                  className="rounded-[7px] border border-border px-2.5 py-1 text-[11px] text-foreground hover:bg-accent disabled:opacity-50 cursor-pointer"
                >
                  架构 + 全栈 + 审查 Team
                </button>
              </div>
            </footer>
          )}
        </div>
      </ScrollArea>
    </main>
  );
}
