import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  AtSign,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Crown,
  Layers,
  LayoutGrid,
  Loader2,
  Plus,
  Rows2,
  Shield,
  Trash2,
  UserPlus,
} from "lucide-react";
import { MarkdownContent } from "@/components/trajectory/MarkdownContent";
import { TurnTrajectory } from "@/components/trajectory/TurnTrajectory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
import { Composer } from "@/features/chat/Composer";
import { useTrajectoryDisplayMode } from "@/lib/appearance";
import { applyEventToSessionDetail, type DaemonClient } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type {
  AgentProfile,
  ApprovalDecision,
  AttachmentMeta,
  GroupMessage,
  RuntimeConfig,
  SessionDetail,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
  Turn,
  WorkspaceGitDiffEntry,
} from "@/lib/types";

interface GroupChatViewProps {
  client: DaemonClient;
  group: SpaceGroup;
  workspacePath: string;
  config: RuntimeConfig;
  agents: SpaceAgent[];
  sessions?: SessionSummary[];
  profiles?: AgentProfile[];
  onSendMessage: (groupId: string, content: string) => Promise<void>;
  onUpdateMembers?: (groupId: string, memberAgentIds: string[]) => Promise<void>;
  onUpdateOwner?: (groupId: string, ownerAgentId: string) => Promise<void>;
  onOpenAgentSession: (sessionId: string) => void;
  onCreateTeamAgent?: (teamId: string, projectId: string) => void;
  onEnterTeamSpaceSidebar?: (teamId: string) => void;
  onDeleteGroup: (groupId: string) => Promise<void>;
  onOpenProjectOverview?: () => void;
  onNotify?: (msg: string) => void;
  onOpenPanelTab: (
    tabKind: string,
    extra?: {
      runId?: string;
      changes?: WorkspaceGitDiffEntry[];
      filePath?: string;
      viewMode?: "preview" | "source";
    }
  ) => void;
}

interface RoundParticipant {
  key: string;
  agent: SpaceAgent | null;
  senderName: string;
  avatarColor: string;
  sessionId?: string | null;
  turn?: Turn | null;
  message?: GroupMessage | null;
  isLive: boolean;
}

interface GroupRound {
  id: string;
  userMessage?: GroupMessage;
  participants: RoundParticipant[];
}

/** 渲染用户群发言正文，将 `@成员名` 高亮为柔和胶囊 */
function UserGroupText({
  content,
  memberNames,
}: {
  content: string;
  memberNames: string[];
}) {
  if (!memberNames.length) {
    return <div className="whitespace-pre-wrap leading-relaxed">{content}</div>;
  }
  const escaped = memberNames
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(@(?:${escaped.join("|")}))`, "g");
  const parts = content.split(regex);
  return (
    <div className="whitespace-pre-wrap leading-relaxed">
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <span
            key={idx}
            className="mx-0.5 inline-flex h-[19px] items-center rounded-[5px] bg-blue-500/15 px-1.5 text-[12px] font-medium leading-none text-blue-700 dark:text-blue-300 align-middle relative -top-[1.5px]"
          >
            {part}
          </span>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </div>
  );
}

/**
 * Agent Team 实时流式协作主视图（v9.2）：
 * - 去掉最外层大卡片，主负责 Agent 头像正下方垂下 1.5px 树形主干线，内部 100% 复用单 Agent 的 TurnTrajectory / MarkdownContent；
 * - 实时订阅群内所有成员 sessionId 的 WebSocket 事件流，不再等待回答结束才显示，逐字流式呈现思考、计划、命令与 Diff；
 * - 同轮多位成员并行协作时，以区域化流式子卡片（支持并排/堆叠/收起摘要）嵌套在树形分支下；
 * - 底部输入框 100% 复用 Composer，具备完整的 `+` 添加上下文、`@` 成员与文件引用、`/` 技能操作与附件能力。
 */
export function GroupChatView({
  client,
  group,
  workspacePath,
  config,
  agents,
  sessions = [],
  profiles = [],
  onSendMessage,
  onUpdateMembers,
  onUpdateOwner,
  onOpenAgentSession,
  onCreateTeamAgent,
  onDeleteGroup,
  onOpenProjectOverview,
  onNotify,
  onOpenPanelTab,
}: GroupChatViewProps) {
  const [spaceDrawerOpen, setSpaceDrawerOpen] = useState(true);
  const [membersModal, setMembersModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [switchingOwnerId, setSwitchingOwnerId] = useState<string | null>(null);
  const [composerDraft, setComposerDraft] = useState("");
  const [subCardLayout, setSubCardLayout] = useState<"grid" | "stack">("grid");
  const [collapsedRounds, setCollapsedRounds] = useState<Record<string, boolean>>({});
  const [trajectoryDisplayMode] = useTrajectoryDisplayMode();

  // 实时维护本群所有成员的完整 SessionDetail（按 sessionId 索引）
  const [memberDetailsById, setMemberDetailsById] = useState<
    Record<string, SessionDetail>
  >({});
  const fetchingIdsRef = useRef<Set<string>>(new Set());
  const scrollEndRef = useRef<HTMLDivElement>(null);

  const projectLeader = useMemo(
    () =>
      agents.find(
        (a) => a.projectId === group.projectId && a.isMaster && !a.teamId
      ) ??
      agents.find((a) => a.id === group.masterAgentId) ??
      null,
    [agents, group.projectId, group.masterAgentId]
  );

  const safeMessages = Array.isArray(group.messages) ? group.messages : [];
  const safeMemberIds = Array.isArray(group.memberAgentIds)
    ? group.memberAgentIds
    : [];

  // 群成员由单 Agent 组成（不含项目唯一 Leader）
  const normalMembers = useMemo(
    () => agents.filter((a) => !a.isMaster && safeMemberIds.includes(a.id)),
    [agents, safeMemberIds]
  );

  const ownerAgent = useMemo(
    () =>
      (group.ownerAgentId
        ? normalMembers.find((m) => m.id === group.ownerAgentId)
        : null) ??
      normalMembers[0] ??
      projectLeader,
    [group.ownerAgentId, normalMembers, projectLeader]
  );

  const members = normalMembers;
  const allRelevantAgents = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const m of normalMembers) map.set(m.id, m);
    if (projectLeader) map.set(projectLeader.id, projectLeader);
    return Array.from(map.values());
  }, [normalMembers, projectLeader]);

  const validSessionIdSet = useMemo(
    () => new Set(sessions.map((s) => s.id)),
    [sessions]
  );

  const memberSessionIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of allRelevantAgents) {
      if (a.sessionId && validSessionIdSet.has(a.sessionId)) {
        set.add(a.sessionId);
      }
    }
    for (const msg of safeMessages) {
      if (msg.sessionId && validSessionIdSet.has(msg.sessionId)) {
        set.add(msg.sessionId);
      }
    }
    return Array.from(set);
  }, [allRelevantAgents, safeMessages, validSessionIdSet]);

  const memberSessionKey = memberSessionIds.slice().sort().join(",");

  // 初始与成员变化时，批量同步群内所有成员的最新 SessionDetail
  useEffect(() => {
    let cancelled = false;
    const ids = memberSessionKey ? memberSessionKey.split(",") : [];
    for (const sid of ids) {
      if (!sid) continue;
      void client
        .getSession(sid)
        .then((detail) => {
          if (cancelled) return;
          setMemberDetailsById((prev) => ({ ...prev, [sid]: detail }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [client, memberSessionKey, group.id]);

  // 订阅全局 WebSocket 实时事件：本群任一成员产生思考/步骤/流式字块时即时合流，不再干等！
  useEffect(() => {
    const idSet = new Set(memberSessionKey ? memberSessionKey.split(",") : []);
    if (idSet.size === 0) return;

    return client.subscribeEvents((event) => {
      const p = event.payload;
      const sid =
        "sessionId" in p
          ? p.sessionId
          : p.event === "session_updated"
            ? p.session.id
            : null;
      if (!sid || !idSet.has(sid)) return;

      setMemberDetailsById((prev) => {
        const existing = prev[sid];
        if (!existing) {
          if (!fetchingIdsRef.current.has(sid)) {
            fetchingIdsRef.current.add(sid);
            void client
              .getSession(sid)
              .then((detail) => {
                setMemberDetailsById((cur) => ({ ...cur, [sid]: detail }));
              })
              .catch(() => {})
              .finally(() => {
                fetchingIdsRef.current.delete(sid);
              });
          }
          return prev;
        }
        const updated = applyEventToSessionDetail(existing, event);
        if (!updated || updated === existing) return prev;
        return { ...prev, [sid]: updated };
      });
    });
  }, [client, memberSessionKey]);

  const otherProjectAgents = useMemo(
    () =>
      agents.filter(
        (a) =>
          a.projectId === group.projectId &&
          !a.isMaster &&
          !group.memberAgentIds.includes(a.id)
      ),
    [agents, group.projectId, group.memberAgentIds]
  );

  const sessionForAgent = (agent: SpaceAgent) =>
    agent.sessionId ? sessions.find((s) => s.id === agent.sessionId) : undefined;

  const modelLabelForAgent = (agent: SpaceAgent) => {
    const sess = sessionForAgent(agent);
    if (sess?.model) return sess.model;
    if (agent.model) return agent.model;
    const prof = profiles.find((p) => p.id === agent.profileId);
    return prof?.modelName || prof?.name || agent.profileId;
  };

  const statusMeta = (agent: SpaceAgent) => {
    const detail = agent.sessionId ? memberDetailsById[agent.sessionId] : undefined;
    const st = detail?.status ?? sessionForAgent(agent)?.status;
    if (st === "running") {
      return { text: "执行中", dot: "bg-blue-500 animate-pulse", live: true };
    }
    if (st === "waiting_approval") {
      return { text: "待确认", dot: "bg-amber-500 animate-pulse", live: true };
    }
    if (st === "error") {
      return { text: "需检查", dot: "bg-destructive", live: false };
    }
    return { text: "就绪", dot: "bg-emerald-500", live: false };
  };

  // 当前正在流式运行中的成员（用于顶栏提示、Composer 状态、实时挂载）
  const liveRunningAgents = useMemo(() => {
    return allRelevantAgents.filter((a) => {
      if (!a.sessionId) return false;
      const detail = memberDetailsById[a.sessionId];
      const st = detail?.status ?? sessionForAgent(a)?.status;
      return st === "running" || st === "waiting_approval";
    });
  }, [allRelevantAgents, memberDetailsById, sessions]);

  // 将 group.messages 组织为协同轮次，并将当前正在流式执行的成员实时并入最新轮次
  const rounds = useMemo<GroupRound[]>(() => {
    const list: GroupRound[] = [];
    let current: GroupRound | null = null;

    const findAgentForMsg = (msg: GroupMessage): SpaceAgent | null =>
      allRelevantAgents.find(
        (a) => a.id === msg.senderId || (msg.sessionId && a.sessionId === msg.sessionId)
      ) ?? null;

    const findTurnForMsg = (msg: GroupMessage): Turn | null => {
      if (!msg.sessionId) return null;
      const detail = memberDetailsById[msg.sessionId];
      if (!detail || detail.turns.length === 0) return null;
      if (msg.turnId) {
        const exact = detail.turns.find((t) => t.id === msg.turnId);
        if (exact) return exact;
      }
      // 按时间就近回退匹配（30 秒内完成/启动的轮次）
      let best: Turn | null = null;
      let bestDiff = 120_000;
      for (const t of detail.turns) {
        const refTs = t.endedAt || t.startedAt;
        const diff = Math.abs(refTs - msg.timestamp);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = t;
        }
      }
      return best;
    };

    for (const msg of safeMessages) {
      if (msg.senderKind === "user") {
        current = {
          id: msg.id,
          userMessage: msg,
          participants: [],
        };
        list.push(current);
      } else {
        if (!current) {
          current = {
            id: `round-${msg.id}`,
            participants: [],
          };
          list.push(current);
        }
        const matchedAgent = findAgentForMsg(msg);
        const matchedTurn = findTurnForMsg(msg);
        const isLive =
          matchedTurn?.status === "running" ||
          matchedTurn?.status === "waiting_approval";
        current.participants.push({
          key: msg.id,
          agent: matchedAgent,
          senderName: msg.senderName,
          avatarColor: matchedAgent?.avatarColor || msg.avatarColor,
          sessionId: msg.sessionId ?? matchedAgent?.sessionId,
          turn: matchedTurn,
          message: msg,
          isLive: Boolean(isLive),
        });
      }
    }

    // 把当前正在流式运行中但尚未产生终稿群消息的成员，实时挂进最新一轮的流式树
    if (liveRunningAgents.length > 0) {
      let targetRound = list[list.length - 1];
      if (!targetRound) {
        targetRound = {
          id: "live-round",
          participants: [],
        };
        list.push(targetRound);
      }
      for (const agent of liveRunningAgents) {
        const sid = agent.sessionId;
        if (!sid) continue;
        const detail = memberDetailsById[sid];
        const latestTurn = detail?.turns[detail.turns.length - 1] ?? null;
        const alreadyInRound = targetRound.participants.some(
          (p) =>
            p.sessionId === sid &&
            ((latestTurn && p.turn?.id === latestTurn.id) || p.isLive)
        );
        if (!alreadyInRound) {
          targetRound.participants.push({
            key: `live:${sid}:${latestTurn?.id ?? "pending"}`,
            agent,
            senderName: agent.name,
            avatarColor: agent.avatarColor,
            sessionId: sid,
            turn: latestTurn,
            message: null,
            isLive: true,
          });
        }
      }
    }

    return list;
  }, [safeMessages, allRelevantAgents, memberDetailsById, liveRunningAgents]);

  // 新消息或流式步骤到来时温和滚到底部
  const latestSignal = `${safeMessages.length}:${liveRunningAgents
    .map((a) => {
      const d = a.sessionId ? memberDetailsById[a.sessionId] : undefined;
      const t = d?.turns[d.turns.length - 1];
      return `${a.id}-${t?.steps.length ?? 0}`;
    })
    .join(",")}`;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [latestSignal]);

  const candidateAgents = agents.filter(
    (a) => a.projectId === group.projectId && !a.isMaster
  );

  const openMembersModal = () => {
    setSelectedIds(
      group.memberAgentIds.filter((id) => id !== group.masterAgentId)
    );
    setMembersModal(true);
  };

  const primaryComposerSessionId =
    ownerAgent?.sessionId ??
    normalMembers[0]?.sessionId ??
    projectLeader?.sessionId ??
    "";

  const primaryComposerProfile = useMemo(() => {
    if (!ownerAgent) return profiles[0] ?? null;
    return (
      profiles.find((p) => p.id === ownerAgent.profileId) ?? profiles[0] ?? null
    );
  }, [ownerAgent, profiles]);

  const memberNames = useMemo(
    () => allRelevantAgents.map((a) => a.name),
    [allRelevantAgents]
  );

  const handleComposerSend = async (
    text: string,
    attachments: AttachmentMeta[]
  ) => {
    const attText =
      attachments.length > 0
        ? `\n\n[附件参考]\n${attachments
            .map((a) => `- ${a.name} (${a.mimeType})`)
            .join("\n")}`
        : "";
    const finalContent = `${text.trim()}${attText}`.trim();
    if (!finalContent) return;
    await onSendMessage(group.id, finalContent);
  };

  const handleComposerCancel = async () => {
    await Promise.all(
      liveRunningAgents
        .filter((a) => a.sessionId)
        .map((a) => client.cancelTurn(a.sessionId!).catch(() => {}))
    );
  };

  const renderParticipantBody = (p: RoundParticipant) => {
    const sid = p.sessionId ?? p.agent?.sessionId ?? "";
    const turn = p.turn;
    const msgContent = p.message?.content?.trim() ?? "";

    // 与 TurnTrajectory 保持完全一致的判定：仅当 turn 未在运行且最后一个步骤本身就是非空 assistant_message 时，
    // TurnTrajectory 才会把它露在折叠区外；否则这里兜底渲染最终正文，确保群聊回复 100% 可见！
    const isTurnActive =
      turn?.status === "running" || turn?.status === "waiting_approval";
    let turnExposesFinalText = false;
    if (turn && !isTurnActive) {
      let lastMsgIdx = -1;
      for (let i = turn.steps.length - 1; i >= 0; i -= 1) {
        const s = turn.steps[i];
        if (s.kind === "assistant_message" && s.content.trim().length > 0) {
          lastMsgIdx = i;
          break;
        }
      }
      const hasToolsAfter =
        lastMsgIdx >= 0 &&
        turn.steps
          .slice(lastMsgIdx + 1)
          .some((s) => s.kind !== "assistant_message");
      turnExposesFinalText = lastMsgIdx >= 0 && !hasToolsAfter;
    }

    const fallbackText = msgContent || turn?.assistantMessage?.trim() || "";

    return (
      <div className="space-y-2 text-[14px] leading-[1.72] text-foreground">
        {turn ? (
          <TurnTrajectory
            turn={turn}
            client={client}
            workspacePath={workspacePath}
            displayMode={trajectoryDisplayMode}
            onResolveApproval={async (approvalId, decision: ApprovalDecision) => {
              if (sid) await client.resolveApproval(sid, approvalId, decision);
            }}
            onResolveInput={async (inputId, cancelled, values) => {
              if (sid) await client.resolveInput(sid, inputId, cancelled, values);
            }}
            onOpenFile={(path, mode) =>
              onOpenPanelTab("files", {
                filePath: path,
                viewMode: mode ?? "source",
              })
            }
            onOpenDiff={(path) =>
              onOpenPanelTab("changes", {
                filePath: path,
              })
            }
          />
        ) : p.isLive ? (
          <div className="inline-flex items-center gap-2 text-[12px] text-muted-foreground py-1">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />
            <span>正在接收指令并规划执行步骤…</span>
          </div>
        ) : null}

        {!isTurnActive && fallbackText && !turnExposesFinalText && (
          <MarkdownContent content={fallbackText} />
        )}
      </div>
    );
  };

  const renderParticipantStatusBadge = (p: RoundParticipant) => {
    const st = p.turn?.status ?? (p.isLive ? "running" : "completed");
    if (st === "running") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 text-[10.5px] font-medium text-blue-700 dark:text-blue-300">
          <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-pulse" />
          流式执行中
        </span>
      );
    }
    if (st === "waiting_approval") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
          等待审批
        </span>
      );
    }
    if (st === "error" || st === "cancelled") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-destructive/12 px-2 py-0.5 text-[10.5px] font-medium text-destructive">
          {st === "cancelled" ? "已中止" : "需检查"}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
        <Check className="h-2.5 w-2.5" />
        已完成
      </span>
    );
  };

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* 顶部极简细线栏（含项目总览快捷互切 + 群负责人 + 实时执行态） */}
      <header className="flex h-[46px] shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2 min-w-0">
          {onOpenProjectOverview && (
            <>
              <button
                type="button"
                onClick={onOpenProjectOverview}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-surface px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                title="返回当前项目空间总览"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>总览</span>
              </button>
              <span className="h-3.5 w-px bg-border shrink-0" />
            </>
          )}

          <TeamCollageAvatar
            members={normalMembers}
            ownerAgentId={ownerAgent?.id ?? null}
            size="sm"
          />
          <h1 className="text-[13.5px] font-semibold truncate">{group.name}</h1>

          {ownerAgent && (
            <Badge
              variant="secondary"
              className="gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300 shrink-0"
              title={`未 @ 指定成员时，默认由 ${ownerAgent.name} 负责统筹承接`}
            >
              <Crown className="h-2.5 w-2.5" />
              {ownerAgent.name}
            </Badge>
          )}

          {liveRunningAgents.length > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-blue-500/10 px-2 py-0.5 text-[10.5px] font-medium text-blue-700 dark:text-blue-300 shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-pulse" />
              {liveRunningAgents.length} 位成员流式协同中
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            size="sm"
            variant={spaceDrawerOpen ? "secondary" : "outline"}
            className="h-7 rounded-lg px-2.5 text-[11px]"
            onClick={() => setSpaceDrawerOpen((v) => !v)}
            title="展开或收起群成员面板"
          >
            <Layers className="h-3 w-3" />
            成员 ({normalMembers.length})
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 rounded-lg"
            onClick={() => void onDeleteGroup(group.id)}
            aria-label="解散群组"
            title="解散群组"
          >
            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* 顶部柔和渐变透明遮罩（Codex 一体化向上淡出感） */}
          <div className="vibe-top-fade" aria-hidden="true" />

          <ScrollArea className="min-h-0 flex-1">
            <div className="mx-auto max-w-[780px] px-5 pt-6 pb-8 space-y-7">
              {rounds.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <div className="flex items-center justify-center">
                    <TeamCollageAvatar
                      members={normalMembers}
                      ownerAgentId={ownerAgent?.id ?? null}
                      size="lg"
                    />
                  </div>
                  <p className="text-[14.5px] font-semibold text-foreground">
                    Agent 群组「{group.name}」已就绪
                  </p>
                  <p className="mx-auto max-w-md text-[12px] leading-relaxed text-muted-foreground">
                    直接发言（未 <code className="font-mono">@成员</code> 时）将默认交由群负责人{" "}
                    <strong className="text-foreground">
                      {ownerAgent ? `@${ownerAgent.name}` : "Leader"}
                    </strong>{" "}
                    统筹推进；也可输入 <code className="font-mono">@</code>{" "}
                    精准点名多位成员并行协作，或输入 <code className="font-mono">/</code> 呼出技能与操作。
                  </p>
                  <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                    {members.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setComposerDraft(`@${m.name} `)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                      >
                        <SessionAvatar
                          label={m.name}
                          color={m.avatarColor}
                          shape={m.avatarShape}
                          size="xs"
                          variant="agent"
                          animated={false}
                          className="!h-4 !w-4"
                        />
                        <span>@{m.name}</span>
                        {m.id === ownerAgent?.id && (
                          <Crown className="h-2.5 w-2.5 text-amber-500" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                rounds.map((round) => {
                  // 挑选主负责节点（优先群负责人，否则首位响应成员），其余成员作为树形分支下的并行子 Agent 流式卡片
                  let leadIdx = 0;
                  if (ownerAgent && round.participants.length > 1) {
                    const found = round.participants.findIndex(
                      (p) => p.agent?.id === ownerAgent.id
                    );
                    if (found >= 0) leadIdx = found;
                  }
                  const lead = round.participants[leadIdx] ?? null;
                  const delegates = round.participants.filter(
                    (_, idx) => idx !== leadIdx
                  );
                  const subCollapsed = Boolean(collapsedRounds[round.id]);
                  const hasLiveChild = delegates.some((d) => d.isLive);

                  return (
                    <section key={round.id} className="space-y-4">
                      {/* 1. 用户群发言：Codex 柔和雾蓝气泡 + @高亮 */}
                      {round.userMessage && (
                        <div className="flex justify-end">
                          <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[var(--user-bubble)] px-4 py-2.5 text-[14px] leading-[1.68] tracking-[0.006em] text-[var(--user-bubble-fg)]">
                            <UserGroupText
                              content={round.userMessage.content}
                              memberNames={memberNames}
                            />
                          </div>
                        </div>
                      )}

                      {/* 2. 主负责 Agent：去掉外层大卡片，头像下方自然垂下柔和树形主干线 */}
                      {lead && (
                        <div className="space-y-1">
                          {/* 主节点头部 */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <SessionAvatar
                                label={lead.senderName}
                                color={lead.avatarColor}
                                shape={lead.agent?.avatarShape || "hexagon"}
                                size="sm"
                                variant="agent"
                                isMaster={Boolean(lead.agent?.isMaster)}
                                animated={lead.isLive}
                                className="!h-[24px] !w-[24px]"
                              />
                              <span className="truncate text-[13px] font-semibold text-foreground">
                                {lead.senderName}
                              </span>
                              {lead.agent?.id === ownerAgent?.id ? (
                                <span className="rounded-md bg-accent px-1.5 py-0.5 text-[10.5px] text-muted-foreground shrink-0">
                                  群负责人 · 统筹拆解
                                </span>
                              ) : lead.agent?.role ? (
                                <span className="hidden sm:inline-block max-w-[180px] truncate rounded-md bg-accent px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                  {lead.agent.role}
                                </span>
                              ) : null}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {renderParticipantStatusBadge(lead)}
                              {lead.sessionId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenAgentSession(lead.sessionId!)
                                  }
                                  className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                  title="打开该成员的独立单聊轨迹"
                                >
                                  <span>独立对话</span>
                                  <ArrowUpRight className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* 最左侧柔和树形主干线：直接承载与单 Agent 100% 一致的执行轨迹 + 嵌套并行子 Agent 流式卡片 */}
                          <div
                            className={cn(
                              "vibe-tree-spine space-y-3.5",
                              (lead.isLive || hasLiveChild) &&
                                "vibe-tree-spine-live"
                            )}
                          >
                            {/* 主负责 Agent 自身轨迹（直接复用 TurnTrajectory & MarkdownContent） */}
                            <div>{renderParticipantBody(lead)}</div>

                            {/* 嵌套并行子 Agent 区域化流式卡片分支 */}
                            {delegates.length > 0 && (
                              <div className="vibe-tree-node space-y-2.5 pt-1">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="font-medium text-foreground/85">
                                      协同委派 {delegates.length} 位成员执行
                                    </span>
                                    {hasLiveChild && (
                                      <span className="inline-flex items-center gap-1 text-[10.5px] text-blue-600 dark:text-blue-400">
                                        <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-pulse" />
                                        实时流式输出中
                                      </span>
                                    )}
                                  </span>

                                  <div className="flex items-center gap-1">
                                    {!subCollapsed && delegates.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSubCardLayout((v) =>
                                            v === "grid" ? "stack" : "grid"
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                                        title={
                                          subCardLayout === "grid"
                                            ? "切换为纵向堆叠布局"
                                            : "切换为双列并排布局"
                                        }
                                      >
                                        {subCardLayout === "grid" ? (
                                          <>
                                            <Rows2 className="h-3 w-3" />
                                            <span>堆叠</span>
                                          </>
                                        ) : (
                                          <>
                                            <Columns2 className="h-3 w-3" />
                                            <span>并排</span>
                                          </>
                                        )}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCollapsedRounds((prev) => ({
                                          ...prev,
                                          [round.id]: !prev[round.id],
                                        }))
                                      }
                                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                                    >
                                      {subCollapsed ? (
                                        <>
                                          <ChevronDown className="h-3 w-3" />
                                          <span>展开子卡片</span>
                                        </>
                                      ) : (
                                        <>
                                          <ChevronUp className="h-3 w-3" />
                                          <span>收起子卡片</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>

                                {subCollapsed ? (
                                  /* 收起态：极简横向成员摘要胶囊 */
                                  <div className="flex flex-wrap items-center gap-2">
                                    {delegates.map((sub) => (
                                      <button
                                        key={sub.key}
                                        type="button"
                                        onClick={() =>
                                          setCollapsedRounds((prev) => ({
                                            ...prev,
                                            [round.id]: false,
                                          }))
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 py-1.5 text-[11.5px] text-foreground hover:bg-accent transition-colors cursor-pointer"
                                      >
                                        <SessionAvatar
                                          label={sub.senderName}
                                          color={sub.avatarColor}
                                          shape={
                                            sub.agent?.avatarShape || "hexagon"
                                          }
                                          size="xs"
                                          variant="agent"
                                          animated={sub.isLive}
                                          className="!h-4 !w-4"
                                        />
                                        <span className="font-medium">
                                          {sub.senderName}
                                        </span>
                                        {renderParticipantStatusBadge(sub)}
                                      </button>
                                    ))}
                                  </div>
                                ) : (
                                  /* 展开态：并排 / 堆叠 区域化流式子卡片（每张内 100% 复用单 Agent 组件） */
                                  <div
                                    className={cn(
                                      "grid gap-3",
                                      subCardLayout === "grid" &&
                                        delegates.length > 1
                                        ? "grid-cols-1 md:grid-cols-2"
                                        : "grid-cols-1"
                                    )}
                                  >
                                    {delegates.map((sub) => (
                                      <div
                                        key={sub.key}
                                        className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface/80"
                                      >
                                        {sub.isLive && (
                                          <div
                                            className="vibe-stream-bar"
                                            aria-hidden="true"
                                          />
                                        )}
                                        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
                                          <div className="flex min-w-0 items-center gap-2">
                                            <SessionAvatar
                                              label={sub.senderName}
                                              color={sub.avatarColor}
                                              shape={
                                                sub.agent?.avatarShape ||
                                                "hexagon"
                                              }
                                              size="xs"
                                              variant="agent"
                                              isMaster={Boolean(
                                                sub.agent?.isMaster
                                              )}
                                              animated={sub.isLive}
                                              className="!h-[20px] !w-[20px]"
                                            />
                                            <span className="truncate text-[12px] font-semibold text-foreground">
                                              {sub.senderName}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            {renderParticipantStatusBadge(sub)}
                                            {sub.sessionId && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  onOpenAgentSession(
                                                    sub.sessionId!
                                                  )
                                                }
                                                className="inline-flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                                                title={`打开 ${sub.senderName} 的独立对话`}
                                              >
                                                <ArrowUpRight className="h-3 w-3" />
                                              </button>
                                            )}
                                          </div>
                                        </div>

                                        <div className="min-w-0 p-3">
                                          {renderParticipantBody(sub)}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </section>
                  );
                })
              )}
              <div ref={scrollEndRef} />
            </div>
          </ScrollArea>

          {/* 底部输入框：100% 复用单 Agent 的 Composer（支持 + 上下文、@ 群成员/文件、/ 技能与附件） */}
          <div className="shrink-0 bg-background">
            {members.length > 0 && (
              <div className="mx-auto flex max-w-[780px] items-center gap-1.5 overflow-x-auto px-5 pt-1 pb-0.5">
                <span className="text-[10.5px] text-muted-foreground shrink-0">
                  快捷点名：
                </span>
                {members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setComposerDraft(`@${m.name} `)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer",
                      m.id === ownerAgent?.id
                        ? "border-amber-500/35 bg-amber-500/8 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                        : "border-border bg-surface text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <span>@{m.name}</span>
                  </button>
                ))}
              </div>
            )}

            <Composer
              client={client}
              sessionId={primaryComposerSessionId}
              workspacePath={workspacePath}
              status={liveRunningAgents.length > 0 ? "running" : "idle"}
              config={config}
              profiles={profiles}
              activeProfile={primaryComposerProfile}
              sessionModel={ownerAgent?.model}
              queuedMessages={[]}
              queuePaused={false}
              spaceAgents={allRelevantAgents}
              groupModelConfig={{
                members:
                  normalMembers.length > 0
                    ? normalMembers
                    : projectLeader
                      ? [projectLeader]
                      : [],
                ownerAgentId: ownerAgent?.id ?? null,
                sessions,
                onUpdateMemberModel: async (agent, profileId, model) => {
                  await client.saveSpaceAgent({
                    id: agent.id,
                    projectId: agent.projectId,
                    name: agent.name,
                    role: agent.role,
                    avatarColor: agent.avatarColor,
                    avatarShape: agent.avatarShape,
                    profileId,
                    model,
                    systemPrompt: agent.systemPrompt,
                  });
                  if (agent.sessionId) {
                    await client.patchSessionMeta(agent.sessionId, {
                      profileId,
                      model,
                    });
                  }
                  const prof = profiles.find((p) => p.id === profileId);
                  onNotify?.(
                    `已将 @${agent.isMaster ? "Leader" : agent.name} 切换为 ${prof?.name ?? profileId} · ${model}`
                  );
                },
              }}
              externalDraftText={composerDraft}
              onConsumeExternalDraft={() => setComposerDraft("")}
              placeholder={
                ownerAgent
                  ? `发消息给 @${ownerAgent.name}，@ 成员/文件，/ 操作`
                  : `在「${group.name}」发消息，@ 成员/文件，/ 操作`
              }
              onSend={handleComposerSend}
              onCancel={handleComposerCancel}
              onQueueAction={async () => {}}
              onOpenPanelTab={(kind) => onOpenPanelTab(kind)}
            />
          </div>
        </div>

        {/* 右侧可折叠：群成员与负责人侧面板 */}
        {spaceDrawerOpen && (
          <aside className="hidden lg:flex w-[248px] shrink-0 flex-col border-l border-border bg-[var(--sidebar)]">
            <div className="flex items-center justify-between px-3.5 py-3">
              <span className="truncate text-[12px] font-medium text-foreground">
                群成员与负责人
              </span>
              {onCreateTeamAgent && (
                <button
                  type="button"
                  onClick={() => onCreateTeamAgent(group.id, group.projectId)}
                  title="新建单 Agent 并加入本群"
                  aria-label="新建群成员 Agent"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <ScrollArea className="flex-1">
              <div className="px-2.5 pb-3 space-y-2.5">
                {ownerAgent && (
                  <div className="rounded-2xl border border-amber-500/30 bg-surface/90 p-3 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        ownerAgent.sessionId &&
                        onOpenAgentSession(ownerAgent.sessionId)
                      }
                      title="当前群负责人：未 @ 指定成员时，群消息默认由负责人承接"
                      className="grid w-full justify-items-center gap-1 cursor-pointer"
                    >
                      <SessionAvatar
                        label={ownerAgent.name}
                        color={ownerAgent.avatarColor}
                        shape={ownerAgent.avatarShape}
                        size="lg"
                        isMaster={ownerAgent.isMaster}
                        animated
                        className="!h-[46px] !w-[46px] mb-0.5"
                      />
                      <strong className="text-[13.5px] font-semibold text-foreground">
                        {ownerAgent.name}
                      </strong>
                      <small className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        <Crown className="h-2.5 w-2.5 shrink-0" />
                        <span>当前群负责人</span>
                      </small>
                      <small className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground/85">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusMeta(ownerAgent).dot}`}
                        />
                        <span className="truncate max-w-[160px]">
                          {modelLabelForAgent(ownerAgent)} ·{" "}
                          {statusMeta(ownerAgent).text}
                        </span>
                      </small>
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerDraft(`@${ownerAgent.name} `)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg border border-border/70 px-2.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <AtSign className="h-2.5 w-2.5" />
                      直接 @负责人
                    </button>
                  </div>
                )}

                <div className="space-y-0.5 pt-1">
                  <div className="flex items-center justify-between px-1.5 py-1 text-[11px] text-muted-foreground">
                    <span>群成员</span>
                    <div className="flex items-center gap-2">
                      <small className="text-[10px] tabular-nums">
                        {normalMembers.length}
                      </small>
                      {onUpdateMembers && (
                        <button
                          type="button"
                          onClick={openMembersModal}
                          className="text-[10.5px] text-primary hover:underline cursor-pointer"
                        >
                          管理
                        </button>
                      )}
                    </div>
                  </div>

                  {normalMembers.length === 0 ? (
                    <p className="px-2 py-2 text-[11px] leading-[1.7] text-muted-foreground">
                      暂无单 Agent 成员，可从左侧边栏直接拖拽 Agent 到本群，或点击下方添加。
                    </p>
                  ) : (
                    normalMembers.map((m) => {
                      const st = statusMeta(m);
                      const isOwner = m.id === ownerAgent?.id;
                      return (
                        <div
                          key={m.id}
                          className="group/m relative flex items-center gap-1 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-accent"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              m.sessionId && onOpenAgentSession(m.sessionId)
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                          >
                            <SessionAvatar
                              label={m.name}
                              color={m.avatarColor}
                              shape={m.avatarShape}
                              size="sm"
                              animated={st.live}
                              className="!h-[28px] !w-[28px]"
                            />
                            <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
                              <strong className="flex items-center gap-1 truncate text-[12px] font-medium text-foreground">
                                <span className="truncate">{m.name}</span>
                                {isOwner && (
                                  <Crown className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                                )}
                              </strong>
                              <small className="flex items-center gap-1 truncate text-[10px] text-muted-foreground">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}`}
                                />
                                <span className="truncate">
                                  {modelLabelForAgent(m)} · {st.text}
                                </span>
                              </small>
                            </span>
                          </button>

                          {!isOwner && onUpdateOwner && (
                            <button
                              type="button"
                              disabled={switchingOwnerId === m.id}
                              onClick={async () => {
                                setSwitchingOwnerId(m.id);
                                try {
                                  await onUpdateOwner(group.id, m.id);
                                } finally {
                                  setSwitchingOwnerId(null);
                                }
                              }}
                              title={`将 @${m.name} 设为群负责人`}
                              className="shrink-0 rounded-full border border-border bg-surface px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover/m:opacity-100 hover:border-amber-500/40 hover:text-amber-600 dark:hover:text-amber-300 cursor-pointer"
                            >
                              {switchingOwnerId === m.id ? "..." : "设负责"}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setComposerDraft(`@${m.name} `)}
                            title={`在群聊中 @${m.name}`}
                            aria-label={`点名 ${m.name}`}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/m:opacity-100 hover:bg-surface hover:text-foreground cursor-pointer"
                          >
                            <AtSign className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {otherProjectAgents.length > 0 && (
                  <div className="space-y-0.5 pt-2 border-t border-border/60">
                    <div className="flex items-center justify-between px-1.5 py-1 text-[11px] text-muted-foreground">
                      <span>项目其他 Agent</span>
                      <small className="text-[10px] tabular-nums">
                        {otherProjectAgents.length}
                      </small>
                    </div>
                    {otherProjectAgents.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center gap-1 rounded-[9px] pr-1 transition-colors hover:bg-accent"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            a.sessionId && onOpenAgentSession(a.sessionId)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left cursor-pointer"
                        >
                          <SessionAvatar
                            label={a.name}
                            color={a.avatarColor}
                            shape={a.avatarShape}
                            size="xs"
                            animated={false}
                            className="!h-[24px] !w-[24px]"
                          />
                          <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
                            <strong className="truncate text-[11.5px] font-medium text-foreground">
                              {a.name}
                            </strong>
                            <small className="truncate text-[10px] text-muted-foreground">
                              {a.role || modelLabelForAgent(a)}
                            </small>
                          </span>
                        </button>
                        {onUpdateMembers && (
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateMembers(group.id, [
                                ...normalMembers.map((m) => m.id),
                                a.id,
                              ])
                            }
                            title={`一键将 @${a.name} 加入本群`}
                            className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
                          >
                            + 加入
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ScrollArea>

            <footer className="grid gap-1.5 border-t border-border p-3">
              {onCreateTeamAgent && (
                <button
                  type="button"
                  onClick={() => onCreateTeamAgent(group.id, group.projectId)}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[7px] bg-foreground text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建群专属 Agent</span>
                </button>
              )}
              {onUpdateMembers && (
                <button
                  type="button"
                  onClick={openMembersModal}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[7px] border border-border bg-transparent text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>引入已有预设 Agent</span>
                </button>
              )}
            </footer>
          </aside>
        )}
      </div>

      {/* 管理 Agent Team 成员弹窗 */}
      <Dialog open={membersModal} onOpenChange={setMembersModal}>
        <DialogContent className="w-[min(92vw,460px)] p-0 gap-0">
          <DialogHeader className="px-5 pt-4 pb-3">
            <DialogTitle>管理团队成员</DialogTitle>
          </DialogHeader>
          <div className="px-5 pb-4 space-y-3">
            {projectLeader && (
              <div className="flex items-center justify-between gap-2.5 rounded-xl border border-border bg-background/60 px-3 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <SessionAvatar
                    label={projectLeader.name}
                    color={projectLeader.avatarColor}
                    shape={projectLeader.avatarShape}
                    size="sm"
                    isMaster
                    animated={false}
                  />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-foreground">
                      项目唯一 Leader Agent
                    </div>
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      跨群组项目总控 · 受保护不可删除
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground shrink-0">
                  <Shield className="h-3 w-3" />
                  项目级
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11.5px] text-muted-foreground">
                选择要加入的预设 Agent
              </div>
              {candidateAgents.length === 0 ? (
                <div className="rounded-[9px] border border-dashed border-border px-3 py-3 text-[11.5px] leading-relaxed text-muted-foreground">
                  当前项目还没有其他预设 Agent。可在空间中新建 Agent，或把普通单聊点击「设为 Agent」转换后加入。
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto rounded-[9px] border border-border p-1 space-y-0.5">
                  {candidateAgents.map((a) => {
                    const checked = selectedIds.includes(a.id);
                    return (
                      <label
                        key={a.id}
                        className="flex min-h-[38px] items-center gap-2.5 rounded-[6px] px-2 py-1 text-xs hover:bg-accent cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(a.id)
                                ? prev.filter((id) => id !== a.id)
                                : [...prev, a.id]
                            )
                          }
                          className="h-3.5 w-3.5 accent-primary"
                        />
                        <SessionAvatar
                          label={a.name}
                          color={a.avatarColor}
                          shape={a.avatarShape}
                          size="xs"
                          animated={false}
                          className="!h-[22px] !w-[22px]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium">
                            {a.name}
                          </div>
                          <div className="truncate text-[10.5px] text-muted-foreground">
                            {a.role}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                提示：也可以直接在左侧同级列表中拖拽任意单 Agent 放到群聊上快速入群。
              </p>
            </div>
          </div>

          <footer className="flex items-center justify-end gap-2 border-t border-border/80 px-5 py-3">
            <button
              type="button"
              onClick={() => setMembersModal(false)}
              className="rounded-[7px] border border-border px-3 py-1.5 text-[11.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                await onUpdateMembers?.(group.id, selectedIds);
                setMembersModal(false);
              }}
              className="rounded-[7px] bg-foreground px-3.5 py-1.5 text-[11.5px] font-medium text-background hover:opacity-90 cursor-pointer"
            >
              保存成员
            </button>
          </footer>
        </DialogContent>
      </Dialog>
    </main>
  );
}
