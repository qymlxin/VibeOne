import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  FileText,
  FolderOpen,
  PanelRight,
  RotateCcw,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { MarkdownContent } from "@/components/trajectory/MarkdownContent";
import { TurnSummaryBar } from "@/components/trajectory/TurnSummaryBar";
import { TurnTrajectory } from "@/components/trajectory/TurnTrajectory";
import type { DaemonClient } from "@/lib/daemon";
import { openExternalUrl } from "@/lib/native";
import { Composer } from "./Composer";
import type {
  AgentProfile,
  ApprovalDecision,
  AttachmentMeta,
  RuntimeConfig,
  SessionDetail,
  SpaceAgent,
  WorkspaceGitDiffEntry,
} from "@/lib/types";

interface ChatViewProps {
  client: DaemonClient;
  session: SessionDetail;
  config: RuntimeConfig;
  profiles: AgentProfile[];
  spaceAgents: SpaceAgent[];
  rightPanelOpen: boolean;
  externalDraftText?: string;
  onConsumeExternalDraft?: () => void;
  onToggleRightPanel: () => void;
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
    extra?: { runId?: string; changes?: WorkspaceGitDiffEntry[]; filePath?: string }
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

export function ChatView({
  client,
  session,
  config,
  profiles,
  spaceAgents,
  rightPanelOpen,
  externalDraftText,
  onConsumeExternalDraft,
  onToggleRightPanel,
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
  const bottomRef = useRef<HTMLDivElement>(null);
  const turnRefs = useRef<Array<HTMLElement | null>>([]);
  const [navIdx, setNavIdx] = useState(0);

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
    // 流式输出期间使用 auto 即时吸底，避免高频 token 打断 smooth 动画导致页面卡顿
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

  /** 点击对话流中的本地文件链接：工作区内文件直达右侧文件浏览器，工作区外文件调用系统打开 */
  const handleOpenChatFile = (rawPath: string) => {
    const cleaned = rawPath.replace(/^file:\/\//, "");
    const ws = session.workspacePath.replace(/\/+$/, "");
    if (!cleaned.startsWith("/")) {
      onOpenPanelTab("files", { filePath: cleaned });
      return;
    }
    if (cleaned === ws || cleaned.startsWith(`${ws}/`)) {
      const rel = cleaned.slice(ws.length).replace(/^\/+/, "");
      onOpenPanelTab("files", { filePath: rel });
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
    setNavIdx(bounded);
    turnRefs.current[bounded]?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const isEmptySession = session.turns.length === 0;

  return (
    <main className="trae-card relative flex min-w-0 flex-1 flex-col overflow-hidden">
      {/* 极简顶部栏（对齐 Trae CN Agent 右上角轻量控制区） */}
      <header className="app-drag-region flex h-11 shrink-0 items-center justify-between gap-3 px-4">
        <div className="app-no-drag flex min-w-0 items-center gap-2">
          {!isEmptySession && (
            <>
              <SessionAvatar
                label={session.title}
                color={session.avatarColor}
                shape={session.avatarShape}
                size="sm"
              />
              <h1 className="truncate text-[13.5px] font-semibold text-foreground">
                {session.title}
              </h1>
              <Badge variant="secondary" className="hidden md:inline-flex font-mono text-[11px]">
                <FolderOpen className="h-3 w-3" />
                <span className="max-w-[140px] truncate">
                  {session.workspacePath.split("/").filter(Boolean).pop() || session.workspacePath}
                </span>
              </Badge>
            </>
          )}
        </div>

        <div className="app-no-drag flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={copyCliAttach}
            title="复制终端实时互通命令"
          >
            {copiedCli ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                已复制 CLI
              </>
            ) : (
              <>
                <Terminal className="h-3.5 w-3.5" />
                终端互通
              </>
            )}
          </Button>
          <Button
            size="icon"
            variant={rightPanelOpen ? "secondary" : "ghost"}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={onToggleRightPanel}
            aria-label="切换右侧工作区面板"
            title="切换右侧工作区面板"
          >
            <PanelRight className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {/* 会话中断恢复提示条 */}
      {(session.status === "cancelled" || session.status === "error") && (
        <div className="flex items-center justify-between border-y border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs">
          <span className="text-foreground">
            当前会话处于{session.status === "cancelled" ? "已中断" : "异常"}状态，历史上下文已完整保留。
          </span>
          <Button size="sm" variant="outline" onClick={() => void onResume()}>
            <RotateCcw className="h-3.5 w-3.5" />
            恢复会话继续对话
          </Button>
        </div>
      )}

      {/* 空会话：1:1 复刻 Trae CN Agent「Build With VibeOne」居中欢迎页 */}
      {isEmptySession ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 pb-16">
          <div className="w-full max-w-2xl space-y-6">
            <h2 className="text-center text-[30px] font-semibold tracking-tight text-foreground">
              Build With VibeOne
            </h2>

            <Composer
              client={client}
              sessionId={session.id}
              workspacePath={session.workspacePath}
              status={session.status}
              config={config}
              profiles={profiles}
              activeProfile={activeProfile}
              queuedMessages={session.queuedMessages ?? []}
              queuePaused={session.queuePaused}
              spaceAgents={spaceAgents}
              externalDraftText={externalDraftText}
              onConsumeExternalDraft={onConsumeExternalDraft}
              heroMode
              onSend={onSend}
              onCancel={onCancel}
              onQueueAction={onQueueAction}
              onOpenPanelTab={(tab) => onOpenPanelTab(tab)}
            />

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {QUICK_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => void onSend(item.prompt, [])}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground/85 hover:bg-accent/70 hover:text-foreground transition-colors cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                  {item.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* 对话流与执行轨迹区 */}
          <ScrollArea className="flex-1">
            <div className="mx-auto max-w-3xl px-5 py-4">
              <div className="space-y-7">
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
                    className="space-y-3"
                  >
                    {/* 用户消息与附件 */}
                    <div className="flex flex-col items-end gap-1.5">
                      {turn.attachments?.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {turn.attachments.map((att) =>
                            att.kind === "image" ? (
                              <img
                                key={att.id}
                                src={client.attachmentUrl(session.id, att.id)}
                                alt={att.name}
                                className="max-h-36 rounded-xl border border-border object-cover"
                              />
                            ) : (
                              <span
                                key={att.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px]"
                              >
                                <FileText className="h-3 w-3 text-primary" />
                                {att.name}
                              </span>
                            )
                          )}
                        </div>
                      )}

                      {turn.userMessage && (
                        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#f1f3f6] dark:bg-[#252832] px-4 py-2.5 text-sm text-foreground whitespace-pre-wrap">
                          {turn.userMessage}
                        </div>
                      )}
                    </div>

                    {/* 统一交错时间线（按真实顺序交错渲染助手说明、实时灰色思考链、命令、读写与 Diff） */}
                    <TurnTrajectory
                      turn={turn}
                      defaultExpanded={isLast}
                      onResolveApproval={onResolveApproval}
                      onResolveInput={onResolveInput}
                      onOpenFile={handleOpenChatFile}
                    />

                    {/* 错误提示卡片 */}
                    {turn.error && (
                      <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{turn.error}</span>
                      </div>
                    )}

                    {/* 兜底渲染（ReAct 引擎或不含交错消息段的历史记录） */}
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
                              className="absolute right-20 top-2.5 inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[10.5px] text-muted-foreground opacity-0 group-hover/reply:opacity-100 focus:opacity-100 hover:text-foreground cursor-pointer transition-opacity"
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
        </ScrollArea>

        {/* 右下角多轮快速导航悬浮条 */}
        {session.turns.length > 1 && (
          <div className="pointer-events-auto absolute bottom-32 right-5 z-20 flex flex-col gap-1 rounded-xl border border-border bg-surface/95 p-1 shadow-md backdrop-blur">
            <button
              type="button"
              onClick={() => jumpToTurn(navIdx - 1)}
              title="上一轮对话"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => jumpToTurn(session.turns.length - 1)}
              title="跳到最新"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 底部双层复合 Composer */}
        <Composer
          client={client}
          sessionId={session.id}
          workspacePath={session.workspacePath}
          status={session.status}
          config={config}
          profiles={profiles}
          activeProfile={activeProfile}
          queuedMessages={session.queuedMessages ?? []}
          queuePaused={session.queuePaused}
          spaceAgents={spaceAgents}
          externalDraftText={externalDraftText}
          onConsumeExternalDraft={onConsumeExternalDraft}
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
