import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  Crown,
  FileDiff,
  FileText,
  RotateCcw,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { MarkdownContent } from "@/components/trajectory/MarkdownContent";
import { TurnSummaryBar } from "@/components/trajectory/TurnSummaryBar";
import { TurnTrajectory } from "@/components/trajectory/TurnTrajectory";
import { useTrajectoryDisplayMode } from "@/lib/appearance";
import type { DaemonClient } from "@/lib/daemon";
import { openExternalUrl } from "@/lib/native";
import { parseRoutedUserMessage } from "@/lib/routed-message";
import { Composer } from "./Composer";
import { ConversationNav } from "./ConversationNav";
import {
  SessionInspectorCard,
  SessionInspectorTrigger,
} from "./SessionInspector";
import type {
  AgentProfile,
  ApprovalDecision,
  AttachmentMeta,
  RuntimeConfig,
  SessionDetail,
  SpaceAgent,
  WebAnnotationItem,
  WorkspaceGitDiffEntry,
  WorkspaceGitSummary,
} from "@/lib/types";

interface ChatViewProps {
  client: DaemonClient;
  session: SessionDetail;
  config: RuntimeConfig;
  profiles: AgentProfile[];
  spaceAgents: SpaceAgent[];
  boundAgent?: SpaceAgent | null;
  parentTeam?: { id: string; name: string } | null;
  rightPanelOpen?: boolean;
  onOpenProjectOverview?: () => void;
  onBackToTeam?: (groupId: string) => void;
  onPromoteToAgent?: () => void;
  onOpenPluginsSettings?: () => void;
  onSelectSession?: (sessionId: string) => void;
  externalDraftText?: string;
  onConsumeExternalDraft?: () => void;
  webAnnotations?: WebAnnotationItem[];
  onRemoveWebAnnotation?: (id: number) => void;
  onClearWebAnnotations?: () => void;
  onSend: (text: string, attachments: AttachmentMeta[]) => Promise<void>;
  onCancel: () => Promise<void>;
  onResume: () => Promise<void>;
  onQueueAction: (
    action: "pause" | "resume" | "remove" | "clear",
    messageId?: string
  ) => Promise<void>;
  onResolveApproval: (
    approvalId: string,
    decision: ApprovalDecision
  ) => Promise<void>;
  onResolveInput: (
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ) => Promise<void>;
  onOpenPanelTab: (
    tabKind: string,
    extra?: {
      runId?: string;
      changes?: WorkspaceGitDiffEntry[];
      filePath?: string;
      viewMode?: "preview" | "source";
    }
  ) => void;
  onSaveArtifact: (title: string, content: string, turnId?: string) => Promise<void>;
}

const QUICK_PROMPTS = [
  {
    title: "了解这个项目",
    prompt: "请帮我快速梳理当前项目的目录结构、主要模块和运行方式。",
  },
  {
    title: "规划新功能",
    prompt: "请帮我评估当前模块并规划下一步核心功能实现方案。",
  },
  {
    title: "排查与修复",
    prompt: "请检查当前项目最近的代码改动，帮我排查潜在问题并给出修复建议。",
  },
  {
    title: "优化界面与体验",
    prompt: "请帮我检查当前页面的交互与视觉细节，给出简洁的优化方案。",
  },
];

/**
 * 重构前经典 Editorial Cobalt 紧凑对话主视图：
 * - 无缝融入中栏背景（无额外外卡套娃）；
 * - 紧凑 42px 会话标题条 + 左侧对话阅读刻度尺（≥2 轮自动显示）；
 * - 柔和阴影用户卡片 + 完整交错时间线 + 紧凑单层聚焦 Composer。
 */
export function ChatView({
  client,
  session,
  config,
  profiles,
  spaceAgents,
  boundAgent,
  parentTeam,
  rightPanelOpen = false,
  onOpenProjectOverview,
  onBackToTeam,
  onPromoteToAgent,
  onOpenPluginsSettings,
  onSelectSession,
  externalDraftText,
  onConsumeExternalDraft,
  webAnnotations = [],
  onRemoveWebAnnotation,
  onClearWebAnnotations,
  onSend,
  onCancel,
  onResume,
  onQueueAction,
  onResolveApproval,
  onResolveInput,
  onOpenPanelTab,
  onSaveArtifact,
}: ChatViewProps) {
  const [copiedCli, setCopiedCli] = useState(false);
  const [savedTipId, setSavedTipId] = useState<string | null>(null);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [trajectoryMode] = useTrajectoryDisplayMode();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const turnRefs = useRef<Array<HTMLElement | null>>([]);
  const [mainWidth, setMainWidth] = useState(960);
  const [dockVisible, setDockVisible] = useState(true);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [workspaceGit, setWorkspaceGit] = useState<WorkspaceGitSummary | null>(null);
  const [expandedTurnDiffs, setExpandedTurnDiffs] = useState<Record<string, boolean>>({});
  const [expandedRoutedMeta, setExpandedRoutedMeta] = useState<Record<string, boolean>>({});
  const [revertingTurnId, setRevertingTurnId] = useState<string | null>(null);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setMainWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const usePopoverMode = rightPanelOpen || mainWidth < 880;
  useEffect(() => {
    if (rightPanelOpen) setPopoverOpen(false);
  }, [rightPanelOpen]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [popoverOpen]);

  useEffect(() => {
    if (!session.workspacePath) return;
    let alive = true;
    void client
      .workspaceGit(session.workspacePath)
      .then((res) => {
        if (alive) setWorkspaceGit(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [client, session.workspacePath, session.turns.length, session.status]);

  const inspectorItemCount = useMemo(() => {
    const changes = workspaceGit?.changes?.length ?? 0;
    const arts = session.artifacts.length;
    const uploads = session.turns.reduce((sum, t) => sum + (t.attachments?.length ?? 0), 0);
    return changes + arts + uploads;
  }, [workspaceGit, session.artifacts.length, session.turns]);

  const lastTurn = session.turns[session.turns.length - 1];
  const lastStep = lastTurn?.steps[lastTurn.steps.length - 1];
  const lastStepFingerprint = lastStep
    ? lastStep.kind === "assistant_message" || lastStep.kind === "reasoning"
      ? `${lastStep.id}:${lastStep.content.length}:${lastStep.finished}`
      : lastStep.kind === "tool_call"
        ? `${lastStep.id}:${lastStep.status}:${lastStep.output?.length ?? 0}`
        : lastStep.id
    : "";
  const activeProfile =
    profiles.find((p) => p.id === session.profileId) ?? null;

  useEffect(() => {
    setActiveTurnId(lastTurn?.id ?? null);
    pinnedToBottomRef.current = true;
    setShowJumpBottom(false);
  }, [session.id, lastTurn?.id]);

  // 智能自动滚动：仅当用户停留在底部时跟随新事件；向上翻看历史时绝不强拉
  useEffect(() => {
    if (!pinnedToBottomRef.current) return;
    const streaming = lastTurn?.status === "running";
    bottomRef.current?.scrollIntoView({
      behavior: streaming ? "auto" : "smooth",
      block: "end",
    });
  }, [
    session.id,
    session.turns.length,
    lastTurn?.steps.length,
    lastStepFingerprint,
    lastTurn?.status,
    lastTurn?.assistantMessage?.length,
  ]);

  const handleChatScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance < 72;
    pinnedToBottomRef.current = atBottom;
    setShowJumpBottom(!atBottom);
  };

  const scrollToLatest = () => {
    pinnedToBottomRef.current = true;
    setShowJumpBottom(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  };

  const handleOpenChatFile = (
    rawPath: string,
    mode: "preview" | "source" = "preview"
  ) => {
    const cleaned = rawPath.replace(/^file:\/\//, "").trim();
    const ws = session.workspacePath.replace(/\/+$/, "");
    if (!cleaned.startsWith("/")) {
      onOpenPanelTab("files", { filePath: cleaned, viewMode: mode });
      return;
    }
    if (cleaned === ws || cleaned.startsWith(`${ws}/`)) {
      const rel = cleaned.slice(ws.length).replace(/^\/+/, "");
      onOpenPanelTab("files", { filePath: rel, viewMode: mode });
      return;
    }
    // 系统临时目录 (/tmp / /private/tmp) 中由 Agent 生成的预览产物也直接支持应用内打开预览
    if (cleaned.startsWith("/tmp/") || cleaned.startsWith("/private/tmp/")) {
      onOpenPanelTab("files", { filePath: cleaned, viewMode: mode });
      return;
    }
    void openExternalUrl(`file://${cleaned}`);
  };

  const copyCliAttach = async () => {
    await navigator.clipboard
      ?.writeText(`vibeone attach ${session.id}`)
      .catch(() => {});
    setCopiedCli(true);
    setTimeout(() => setCopiedCli(false), 1600);
  };

  const jumpToTurn = (idx: number) => {
    if (session.turns.length === 0) return;
    const bounded = Math.max(0, Math.min(session.turns.length - 1, idx));
    const targetTurn = session.turns[bounded];
    if (targetTurn) setActiveTurnId(targetTurn.id);
    turnRefs.current[bounded]?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const isEmptySession = session.turns.length === 0;
  const workspaceName =
    session.workspacePath.split("/").filter(Boolean).pop() || session.workspacePath;

  return (
    <main
      ref={mainRef}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* 清爽可读的 42px 会话标题条：保留简短职能标签与带文字「终端接管」 */}
      <header className="flex h-[42px] shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-background px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          {onOpenProjectOverview && (
            <button
              type="button"
              onClick={onOpenProjectOverview}
              title="切换到当前项目总览"
              className="inline-flex h-6 shrink-0 items-center rounded-md border border-border bg-surface px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground whitespace-nowrap cursor-pointer"
            >
              总览
            </button>
          )}
          {parentTeam && onBackToTeam && (
            <button
              type="button"
              onClick={() => onBackToTeam(parentTeam.id)}
              title={`返回群组「${parentTeam.name}」`}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3 shrink-0" />
              <span className="max-w-[88px] truncate">{parentTeam.name}</span>
            </button>
          )}
          <SessionAvatar
            label={boundAgent?.name || session.title}
            color={boundAgent?.avatarColor || session.avatarColor}
            shape={boundAgent?.avatarShape || session.avatarShape}
            size="sm"
            variant={boundAgent ? "agent" : "direct"}
            isMaster={Boolean(boundAgent?.isMaster)}
            animated={Boolean(boundAgent)}
          />
          <h1
            className="min-w-0 truncate text-[13px] font-semibold leading-tight text-foreground"
            title={boundAgent?.role || session.title}
          >
            {session.title}
          </h1>
          {boundAgent && (
            <span
              className="hidden sm:inline-flex max-w-[140px] shrink-0 items-center gap-1 truncate rounded-full bg-accent px-2 py-0.5 text-[11px] text-muted-foreground"
              title={boundAgent.role || (boundAgent.isMaster ? "项目总控" : "协作成员")}
            >
              {boundAgent.isMaster && <Crown className="h-3 w-3 shrink-0" />}
              <span className="truncate">
                {boundAgent.isMaster
                  ? "项目总控"
                  : (boundAgent.role || "协作成员").split(/[，,、；;]/)[0]}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!boundAgent && onPromoteToAgent && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0 px-2 text-[11px] whitespace-nowrap"
              onClick={onPromoteToAgent}
              title="设为固定助手，可加入协作群组"
            >
              <Sparkles className="h-3 w-3" />
              设为助手
            </Button>
          )}
          <button
            type="button"
            onClick={copyCliAttach}
            title="复制 CLI 终端接管命令，在本地终端无缝继续此对话"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground whitespace-nowrap cursor-pointer"
          >
            {copiedCli ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                <span className="text-foreground">已复制</span>
              </>
            ) : (
              <>
                <Terminal className="h-3.5 w-3.5" />
                <span>终端接管</span>
              </>
            )}
          </button>

          {/* 融合 Codex × Antigravity：对话信息概览开关（宽屏控常驻，工作台展开时弹 Popover） */}
          {!isEmptySession && (
            <SessionInspectorTrigger
              active={usePopoverMode ? popoverOpen : dockVisible}
              count={inspectorItemCount}
              onClick={() => {
                if (usePopoverMode) setPopoverOpen((v) => !v);
                else setDockVisible((v) => !v);
              }}
            />
          )}
        </div>
      </header>

      {/* 会话中断恢复提示条 */}
      {(session.status === "cancelled" || session.status === "error") && (
        <div className="flex items-center justify-between border-b border-amber-500/25 bg-amber-500/10 px-4 py-1.5 text-xs">
          <span className="text-foreground">
            当前会话处于{session.status === "cancelled" ? "已中断" : "异常"}状态，历史上下文已完整保留。
          </span>
          <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void onResume()}>
            <RotateCcw className="h-3 w-3" />
            恢复继续
          </Button>
        </div>
      )}

      {/* 空会话：清爽友好引导页 */}
      {isEmptySession ? (
        <div className="flex flex-1 flex-col items-center justify-center px-5 pb-10">
          <div className="w-full max-w-2xl space-y-5">
            <div className="text-center space-y-1">
              <h2 className="text-[20px] font-semibold tracking-tight text-foreground">
                {boundAgent ? boundAgent.name : "有什么可以帮您？"}
              </h2>
              <p className="mx-auto max-w-md text-xs text-muted-foreground truncate">
                {boundAgent?.role || workspaceName}
              </p>
            </div>

            <Composer
              client={client}
              sessionId={session.id}
              workspacePath={session.workspacePath}
              status={session.status}
              config={config}
              profiles={profiles}
              activeProfile={activeProfile}
              sessionModel={session.model}
              queuedMessages={session.queuedMessages ?? []}
              queuePaused={session.queuePaused}
              spaceAgents={spaceAgents}
              externalDraftText={externalDraftText}
              onConsumeExternalDraft={onConsumeExternalDraft}
              webAnnotations={webAnnotations}
              onRemoveWebAnnotation={onRemoveWebAnnotation}
              onClearWebAnnotations={onClearWebAnnotations}
              heroMode
              onSend={onSend}
              onCancel={onCancel}
              onQueueAction={onQueueAction}
              onOpenPanelTab={(tab) => onOpenPanelTab(tab)}
            />

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {QUICK_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => void onSend(item.prompt, [])}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-foreground/85 hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
                >
                  {item.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* 对话流主区 + 左侧经典阅读刻度尺 + 右侧双形态悬浮信息栏 */}
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="relative flex min-h-0 flex-1">
                <div className="vibe-top-fade" aria-hidden="true" />
                <ConversationNav
                  turns={session.turns}
                  activeTurnId={activeTurnId}
                  onJump={jumpToTurn}
                />

                <div
                  ref={scrollContainerRef}
                  onScroll={handleChatScroll}
                  className="flex-1 min-h-0 overflow-y-auto"
                >
              <div
                className={`mx-auto max-w-[740px] py-3 ${
                  session.turns.length >= 2 ? "pl-10 pr-4" : "px-4"
                }`}
              >
                <div className="space-y-4">
                  {session.turns.map((turn, idx) => {
                    const isLast = idx === session.turns.length - 1;
                    const hasInterleavedMessages = turn.steps.some(
                      (s) => s.kind === "assistant_message"
                    );
                    const fullReplyText =
                      turn.assistantMessage?.trim() ||
                      turn.steps
                        .filter(
                          (s): s is Extract<typeof s, { kind: "assistant_message" }> =>
                            s.kind === "assistant_message"
                        )
                        .map((s) => s.content)
                        .join("\n\n");

                    return (
                      <section
                        key={turn.id}
                        ref={(el) => {
                          turnRefs.current[idx] = el;
                        }}
                        className="space-y-2.5"
                      >
                        {/* 用户消息：Editorial Cobalt 柔和阴影卡片 */}
                        <div className="flex flex-col items-end gap-1">
                          {turn.attachments?.length > 0 && (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {turn.attachments.map((att) =>
                                att.kind === "image" ? (
                                  <img
                                    key={att.id}
                                    src={client.attachmentUrl(session.id, att.id)}
                                    alt={att.name}
                                    className="max-h-32 rounded-lg border border-border object-cover"
                                  />
                                ) : (
                                  <span
                                    key={att.id}
                                    className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[11px]"
                                  >
                                    <FileText className="h-3 w-3 text-primary" />
                                    {att.name}
                                  </span>
                                )
                              )}
                            </div>
                          )}

                          {turn.userMessage && (() => {
                            const parsed = parseRoutedUserMessage(turn.userMessage);
                            const metaOpen = Boolean(expandedRoutedMeta[turn.id]);
                            return (
                              <>
                                {parsed.badge && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedRoutedMeta((prev) => ({
                                        ...prev,
                                        [turn.id]: !prev[turn.id],
                                      }))
                                    }
                                    className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full border border-border bg-background-subtle px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                                  >
                                    <span className="truncate">↳ {parsed.badge}</span>
                                    <span className="shrink-0 text-[10px] opacity-80">
                                      {metaOpen ? "收起 ⌃" : "查看上下文 ⌄"}
                                    </span>
                                  </button>
                                )}
                                {parsed.metaDetail && metaOpen && (
                                  <div className="max-w-[85%] rounded-xl border border-border bg-background-subtle px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground whitespace-pre-wrap">
                                    {parsed.metaDetail}
                                  </div>
                                )}
                                <div className="max-w-[85%] rounded-[18px] bg-[var(--user-bubble)] px-4 py-2.5 text-[14px] leading-[1.68] tracking-[0.006em] text-[var(--user-bubble-fg)] whitespace-pre-wrap">
                                  {parsed.body}
                                </div>
                              </>
                            );
                          })()}
                        </div>

                        {/* 统一交错时间线（方案 A 默认收起为「用时 Xm Xs >」，设置可切换方案 B；支持命令分组、图片缩略图与 ACP 计划卡） */}
                        <TurnTrajectory
                          turn={turn}
                          client={client}
                          workspacePath={session.workspacePath}
                          displayMode={trajectoryMode}
                          defaultExpanded={isLast}
                          onResolveApproval={onResolveApproval}
                          onResolveInput={onResolveInput}
                          onOpenFile={handleOpenChatFile}
                          onOpenDiff={(filePath) =>
                            onOpenPanelTab("changes", { filePath })
                          }
                        />

                        {/* 错误提示卡片 */}
                        {turn.error && (
                          <div className="flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{turn.error}</span>
                          </div>
                        )}

                        {/* 兜底渲染（ReAct 或不含交错消息段的历史记录） */}
                        {!hasInterleavedMessages && turn.assistantMessage && (
                          <div className="py-0.5">
                            <MarkdownContent
                              content={turn.assistantMessage}
                              streaming={turn.status === "running"}
                              onOpenFile={handleOpenChatFile}
                            />
                          </div>
                        )}

                        {/* 轮次结束汇总栏 + 存为产物入口 */}
                        {turn.status !== "running" &&
                          (fullReplyText || (turn.changedFiles?.length ?? 0) > 0 || turn.usage) && (
                            <div className="group/reply relative">
                              {fullReplyText && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await onSaveArtifact(
                                      `${session.title} · 第 ${idx + 1} 轮回复`,
                                      fullReplyText,
                                      turn.id
                                    );
                                    setSavedTipId(turn.id);
                                    setTimeout(() => setSavedTipId(null), 1500);
                                  }}
                                  className="absolute right-20 top-2 inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[10.5px] text-muted-foreground opacity-0 group-hover/reply:opacity-100 focus:opacity-100 hover:text-foreground cursor-pointer transition-opacity"
                                  title="将本轮输出采集保存为产物快照"
                                >
                                  <BookmarkPlus className="h-3 w-3" />
                                  {savedTipId === turn.id ? "已保存产物" : "存为产物"}
                                </button>
                              )}

                              {/* Codex 风格：本轮已编辑文件汇总卡（支持一键撤销与直达对应文件 Diff） */}
                              {turn.changedFiles && turn.changedFiles.length > 0 && (
                                <div className="mt-3 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--card-shadow)]">
                                  <div className="flex items-center justify-between gap-2 border-b border-border bg-background-subtle/70 px-3 py-2">
                                    <div className="flex items-center gap-2">
                                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground">
                                        <FileDiff className="h-3.5 w-3.5" />
                                      </span>
                                      <div className="leading-tight">
                                        <div className="text-[12px] font-semibold text-foreground">
                                          已编辑 {turn.changedFiles.length} 个文件
                                        </div>
                                        <div className="flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                                          <span className="text-emerald-600 dark:text-emerald-400">
                                            +
                                            {turn.changedFiles.reduce(
                                              (s, f) => s + f.additions,
                                              0
                                            )}
                                          </span>
                                          <span className="text-rose-600 dark:text-rose-400">
                                            −
                                            {turn.changedFiles.reduce(
                                              (s, f) => s + f.deletions,
                                              0
                                            )}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={revertingTurnId === turn.id}
                                        onClick={async () => {
                                          setRevertingTurnId(turn.id);
                                          try {
                                            await client.revertWorkspaceGitFiles(
                                              session.workspacePath,
                                              turn.changedFiles.map((f) => f.path)
                                            );
                                            const fresh = await client.workspaceGit(
                                              session.workspacePath
                                            );
                                            setWorkspaceGit(fresh);
                                          } finally {
                                            setRevertingTurnId(null);
                                          }
                                        }}
                                        className="inline-flex h-6 items-center gap-1 rounded-lg border border-border bg-surface px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 cursor-pointer"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        {revertingTurnId === turn.id ? "撤销中" : "撤销"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenPanelTab("run-changes", {
                                            runId: turn.id,
                                            changes: turn.changedFiles,
                                          })
                                        }
                                        className="inline-flex h-6 items-center rounded-lg bg-foreground px-2.5 text-[11px] font-medium text-background hover:opacity-90 cursor-pointer"
                                      >
                                        查看变更
                                      </button>
                                    </div>
                                  </div>
                                  <div className="p-1">
                                    {(expandedTurnDiffs[turn.id]
                                      ? turn.changedFiles
                                      : turn.changedFiles.slice(0, 3)
                                    ).map((cf) => (
                                      <button
                                        key={cf.path}
                                        type="button"
                                        onClick={() =>
                                          onOpenPanelTab("changes", { filePath: cf.path })
                                        }
                                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left font-mono text-[11.5px] transition-colors hover:bg-accent cursor-pointer"
                                      >
                                        <span className="truncate text-foreground/90">
                                          {cf.path}
                                        </span>
                                        <span className="shrink-0 tabular-nums">
                                          <span className="text-emerald-600 dark:text-emerald-400">
                                            +{cf.additions}
                                          </span>
                                          <span className="ml-1.5 text-rose-600 dark:text-rose-400">
                                            −{cf.deletions}
                                          </span>
                                        </span>
                                      </button>
                                    ))}
                                    {turn.changedFiles.length > 3 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedTurnDiffs((p) => ({
                                            ...p,
                                            [turn.id]: !p[turn.id],
                                          }))
                                        }
                                        className="flex w-full items-center gap-1 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                                      >
                                        <span>
                                          {expandedTurnDiffs[turn.id]
                                            ? "收起文件列表"
                                            : `再显示 ${turn.changedFiles.length - 3} 个文件`}
                                        </span>
                                        <ChevronDown
                                          className={`h-3 w-3 transition-transform ${
                                            expandedTurnDiffs[turn.id] ? "rotate-180" : ""
                                          }`}
                                        />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}

                              <TurnSummaryBar
                                usage={turn.usage}
                                assistantMessage={fullReplyText || null}
                                changedFiles={turn.changedFiles}
                                onViewTurnChanges={() =>
                                  onOpenPanelTab("run-changes", {
                                    runId: turn.id,
                                    changes: turn.changedFiles,
                                  })
                                }
                              />
                            </div>
                          )}
                      </section>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>
              </div>
            </div>

                {/* 防强拉回到底部悬浮圆按钮（用户上滑浏览历史时浮现） */}
                {showJumpBottom && (
                  <button
                    type="button"
                    onClick={scrollToLatest}
                    aria-label="回到底部最新消息"
                    title="回到底部"
                    className="absolute bottom-3 left-1/2 z-10 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-border-strong bg-popover text-foreground shadow-[var(--popover-shadow)] transition-all hover:bg-accent hover:-translate-y-0.5 cursor-pointer"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* 底部双层柔和圆角 Composer */}
              <Composer
                client={client}
                sessionId={session.id}
                workspacePath={session.workspacePath}
                status={session.status}
                config={config}
                profiles={profiles}
                activeProfile={activeProfile}
                sessionModel={session.model}
                queuedMessages={session.queuedMessages ?? []}
                queuePaused={session.queuePaused}
                spaceAgents={spaceAgents}
                externalDraftText={externalDraftText}
                onConsumeExternalDraft={onConsumeExternalDraft}
                webAnnotations={webAnnotations}
                onRemoveWebAnnotation={onRemoveWebAnnotation}
                onClearWebAnnotations={onClearWebAnnotations}
                onSend={onSend}
                onCancel={onCancel}
                onQueueAction={onQueueAction}
                onOpenPanelTab={(tab) => onOpenPanelTab(tab)}
              />
            </div>

            {/* 形态 A：右侧工作台关闭且宽屏时，圆角悬浮概览卡优雅常驻停靠右侧 */}
            {!usePopoverMode && dockVisible && (
              <aside className="flex w-[254px] shrink-0 flex-col overflow-hidden py-3 pr-3.5">
                <SessionInspectorCard
                  client={client}
                  session={session}
                  git={workspaceGit}
                  spaceAgents={spaceAgents}
                  onOpenPanelTab={(kind, opts) => onOpenPanelTab(kind, opts)}
                  onOpenPluginsSettings={onOpenPluginsSettings}
                  onSwitchAgentSession={onSelectSession}
                />
              </aside>
            )}

            {/* 形态 B：右侧工作台展开或窄屏时，点击顶栏概览图标弹出悬浮 Popover */}
            {usePopoverMode && popoverOpen && (
              <div
                ref={popoverRef}
                className="absolute right-3.5 top-2 z-40 flex max-h-[calc(100%-24px)] w-[262px] flex-col animate-in fade-in-0 zoom-in-95 duration-150"
              >
                <SessionInspectorCard
                  client={client}
                  session={session}
                  git={workspaceGit}
                  spaceAgents={spaceAgents}
                  onOpenPanelTab={(kind, opts) => onOpenPanelTab(kind, opts)}
                  onOpenPluginsSettings={onOpenPluginsSettings}
                  onSwitchAgentSession={onSelectSession}
                  onClosePopover={() => setPopoverOpen(false)}
                  isPopover
                />
              </div>
            )}
          </div>
        </>
      )}
    </main>
  );
}
