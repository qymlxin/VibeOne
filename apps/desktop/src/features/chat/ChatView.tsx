import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  BookmarkPlus,
  Bot,
  Check,
  Cpu,
  Crown,
  FileText,
  FolderOpen,
  RotateCcw,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { MarkdownContent } from "@/components/trajectory/MarkdownContent";
import { TurnSummaryBar } from "@/components/trajectory/TurnSummaryBar";
import { TurnTrajectory } from "@/components/trajectory/TurnTrajectory";
import type { DaemonClient } from "@/lib/daemon";
import { openExternalUrl } from "@/lib/native";
import { Composer } from "./Composer";
import { ConversationNav } from "./ConversationNav";
import type {
  AgentProfile,
  ApprovalDecision,
  AttachmentMeta,
  RuntimeConfig,
  SessionDetail,
  SpaceAgent,
  WebAnnotationItem,
  WorkspaceGitDiffEntry,
} from "@/lib/types";

interface ChatViewProps {
  client: DaemonClient;
  session: SessionDetail;
  config: RuntimeConfig;
  profiles: AgentProfile[];
  spaceAgents: SpaceAgent[];
  boundAgent?: SpaceAgent | null;
  parentTeam?: { id: string; name: string } | null;
  onBackToTeam?: (groupId: string) => void;
  onPromoteToAgent?: () => void;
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
    title: "项目理解",
    prompt: "请扫描当前工作区目录结构，分析技术栈与核心文件组成。",
  },
  {
    title: "功能开发",
    prompt: "请帮我评估当前模块并规划下一步核心功能实现方案。",
  },
  {
    title: "命令调试",
    prompt: "run: echo VibeOne_Ready && uname -a",
  },
  {
    title: "结构化表单",
    prompt: "ask: 确认运行参数",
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
  onBackToTeam,
  onPromoteToAgent,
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
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const turnRefs = useRef<Array<HTMLElement | null>>([]);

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
  const resolvedModelLabel =
    session.model?.trim() || activeProfile?.modelName?.trim() || "";

  return (
    <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* 紧凑会话标题条（42px 高，区分单聊 / 带预设 Agent / Master 指挥官，展示默认模型与所属 Team 返回入口） */}
      <header className="flex h-[42px] shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-background px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          {parentTeam && onBackToTeam && (
            <button
              type="button"
              onClick={() => onBackToTeam(parentTeam.id)}
              title={`返回 Agent 群组「${parentTeam.name}」`}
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
          <h1 className="min-w-0 truncate text-[13px] font-semibold leading-tight text-foreground">
            {session.title}
          </h1>
          {boundAgent ? (
            boundAgent.isMaster ? (
              <span
                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap"
                title="默认 Leader Agent，受系统保护不可删除"
              >
                <Crown className="h-2.5 w-2.5 shrink-0" />
                Leader · 不可删除
              </span>
            ) : (
              <span
                className="hidden lg:inline-flex shrink-0 items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground whitespace-nowrap"
                title={boundAgent.role}
              >
                <Bot className="h-2.5 w-2.5 shrink-0" />
                @{boundAgent.name}
              </span>
            )
          ) : (
            <span className="hidden lg:inline-flex shrink-0 rounded bg-accent px-1.5 py-0.5 text-[10px] text-muted-foreground whitespace-nowrap">
              单聊
            </span>
          )}
          {resolvedModelLabel && (
            <Badge
              variant="outline"
              className="hidden xl:inline-flex h-5 shrink-0 gap-1 px-1.5 font-mono text-[10px] font-normal text-muted-foreground whitespace-nowrap"
              title={`当前会话默认模型：${resolvedModelLabel}`}
            >
              <Cpu className="h-2.5 w-2.5 shrink-0 opacity-75" />
              <span className="max-w-[110px] truncate">{resolvedModelLabel}</span>
            </Badge>
          )}
          <Badge
            variant="secondary"
            className="hidden 2xl:inline-flex h-5 shrink-0 gap-1 px-1.5 font-mono text-[10.5px] font-normal whitespace-nowrap"
            title={session.workspacePath}
          >
            <FolderOpen className="h-3 w-3 shrink-0 opacity-75" />
            <span className="max-w-[110px] truncate">{workspaceName}</span>
          </Badge>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!boundAgent && onPromoteToAgent && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0 px-2 text-[11px] whitespace-nowrap"
              onClick={onPromoteToAgent}
              title="为当前单聊设置角色预设并升级为 Agent，升级后可加入 Agent 群组"
            >
              <Sparkles className="h-3 w-3" />
              设为 Agent
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 px-2 text-[11.5px] text-muted-foreground hover:text-foreground whitespace-nowrap"
            onClick={copyCliAttach}
            title="复制终端实时互通命令"
          >
            {copiedCli ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" />
                已复制
              </>
            ) : (
              <>
                <Terminal className="h-3 w-3" />
                <span className="hidden md:inline">终端互通</span>
              </>
            )}
          </Button>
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

      {/* 空会话：紧凑清爽引导页 */}
      {isEmptySession ? (
        <div className="flex flex-1 flex-col items-center justify-center px-5 pb-10">
          <div className="w-full max-w-2xl space-y-4">
            <div className="text-center space-y-1">
              <h2 className="text-[20px] font-semibold tracking-tight text-foreground">
                准备就绪，开始协作
              </h2>
              <p className="text-xs text-muted-foreground font-mono truncate">
                {session.workspacePath}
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-foreground/85 shadow-2xs hover:bg-surface-elevated hover:border-primary/40 transition-colors cursor-pointer"
                >
                  <Sparkles className="h-3 w-3 text-primary" />
                  {item.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* 对话流主区 + 左侧经典阅读刻度尺 */}
          <div className="relative flex min-h-0 flex-1">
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

                          {turn.userMessage && (
                            <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-surface px-3.5 py-2 text-[13px] leading-relaxed text-foreground shadow-[var(--card-shadow)] whitespace-pre-wrap">
                              {turn.userMessage}
                            </div>
                          )}
                        </div>

                        {/* 统一交错时间线（无框竖线 Trace + 智能探索折叠 + 文件 Diff 右栏联动） */}
                        <TurnTrajectory
                          turn={turn}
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
                className="absolute bottom-3 left-1/2 z-10 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-border bg-surface text-foreground shadow-lg transition-all hover:bg-accent hover:-translate-y-0.5 cursor-pointer"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* 底部紧凑单层聚焦 Composer */}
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
        </>
      )}
    </main>
  );
}
