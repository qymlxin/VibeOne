import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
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
import { TurnSummaryBar } from "@/components/trajectory/TurnSummaryBar";
import { TurnTrajectory } from "@/components/trajectory/TurnTrajectory";
import type { DaemonClient } from "@/lib/daemon";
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
  onOpenPanelTab: (tabKind: string, extra?: { runId?: string; changes?: WorkspaceGitDiffEntry[] }) => void;
  onSaveArtifact: (title: string, content: string, turnId?: string) => Promise<void>;
}

const QUICK_PROMPTS = [
  {
    title: "分析当前工作区架构",
    desc: "扫描目录树、Git 分支与核心清单文件",
    prompt: "请扫描当前工作区目录结构，分析技术栈与核心文件组成。",
  },
  {
    title: "命令审批门控演示",
    desc: "触发高辨识度内联审批与终端输出轨迹",
    prompt: "run: echo VibeOne_v2_Ready && uname -a",
  },
  {
    title: "结构化提问表单演示",
    desc: "演示阻塞等待用户填写选择与确认参数",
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
    lastTurn?.status,
    lastTurn?.assistantMessage?.length,
  ]);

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

  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-background">
      {/* 会话顶栏（支持 macOS 原生窗口拖拽） */}
      <header className="app-drag-region flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
        <div className="app-no-drag flex min-w-0 items-center gap-2.5">
          <SessionAvatar
            label={session.title}
            color={session.avatarColor}
            shape={session.avatarShape}
            size="sm"
          />
          <h1 className="truncate text-sm font-semibold text-foreground">
            {session.title}
          </h1>
          <Badge variant="secondary" className="hidden md:inline-flex font-mono">
            <FolderOpen className="h-3 w-3" />
            <span className="max-w-[160px] truncate">{session.workspacePath}</span>
          </Badge>
          <Badge variant="default" className="hidden lg:inline-flex font-mono">
            {activeProfile?.name ?? session.loopPlugin}
          </Badge>
        </div>

        <div className="app-no-drag flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="outline"
            onClick={copyCliAttach}
            title="复制终端实时互通命令"
          >
            {copiedCli ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                已复制 CLI 命令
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
        <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs">
          <span className="text-foreground">
            当前会话处于{session.status === "cancelled" ? "已中断" : "异常"}状态，历史上下文已完整保留。
          </span>
          <Button size="sm" variant="outline" onClick={() => void onResume()}>
            <RotateCcw className="h-3.5 w-3.5" />
            恢复会话继续对话
          </Button>
        </div>
      )}

      {/* 对话流与执行轨迹区 */}
      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-3xl px-5 py-6">
          {session.turns.length === 0 ? (
            <div className="py-10 space-y-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  支持 @文件引用、/技能命令、附件上传、排队与 CLI 双端互通
                </div>
                <h2 className="text-xl font-semibold tracking-tight">
                  想让我在这个工作区帮你完成什么？
                </h2>
                <p className="text-sm text-muted-foreground">
                  当前工作区：<code className="font-mono text-xs">{session.workspacePath}</code>
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => void onSend(item.prompt, [])}
                    className="flex flex-col items-start gap-1.5 rounded-xl border border-border bg-surface p-3.5 text-left transition-all hover:border-primary/50 hover:bg-surface-elevated cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-foreground">
                      {item.title}
                    </span>
                    <span className="text-[11px] leading-relaxed text-muted-foreground">
                      {item.desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-8">
              {session.turns.map((turn, idx) => {
                const isLast = idx === session.turns.length - 1;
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
                        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-xs whitespace-pre-wrap">
                          {turn.userMessage}
                        </div>
                      )}
                    </div>

                    {/* 执行轨迹 */}
                    <TurnTrajectory
                      turn={turn}
                      defaultExpanded={isLast}
                      onResolveApproval={onResolveApproval}
                      onResolveInput={onResolveInput}
                    />

                    {/* 错误提示卡片 */}
                    {turn.error && (
                      <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{turn.error}</span>
                      </div>
                    )}

                    {/* 助手流式 / 完整 Markdown 回复 */}
                    {(turn.assistantMessage ||
                      (turn.status === "running" && turn.steps.length === 0)) && (
                      <div className="group/reply relative rounded-2xl border border-border/70 bg-surface px-4 py-3.5 shadow-xs">
                        {turn.assistantMessage && turn.status !== "running" && (
                          <button
                            type="button"
                            onClick={async () => {
                              await onSaveArtifact(
                                `${session.title} · 第 ${idx + 1} 轮回复`,
                                turn.assistantMessage ?? "",
                                turn.id
                              );
                              setSavedTipId(turn.id);
                              setTimeout(() => setSavedTipId(null), 1500);
                            }}
                            className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-md border border-border bg-background-subtle px-2 py-0.5 text-[10px] text-muted-foreground opacity-0 group-hover/reply:opacity-100 focus:opacity-100 hover:text-foreground cursor-pointer transition-opacity"
                            title="将本轮输出采集保存为产物快照"
                          >
                            <BookmarkPlus className="h-3 w-3" />
                            {savedTipId === turn.id ? "已保存产物" : "存为产物"}
                          </button>
                        )}

                        {turn.assistantMessage ? (
                          <div className="vibe-prose">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {turn.assistantMessage}
                            </ReactMarkdown>
                            {turn.status === "running" && (
                              <span
                                aria-label="正在流式生成"
                                className="ml-1 inline-block h-4 w-1.5 align-middle rounded-xs bg-primary animate-pulse"
                              />
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 py-0.5 text-xs text-muted-foreground">
                            <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                            <span>正在连接模型并实时流式思考…</span>
                          </div>
                        )}

                        {turn.status !== "running" && turn.assistantMessage && (
                          <TurnSummaryBar
                            usage={turn.usage}
                            assistantMessage={turn.assistantMessage}
                            changedFiles={turn.changedFiles}
                            onViewTurnChanges={() =>
                              onOpenPanelTab("run-changes", {
                                runId: turn.id,
                                changes: turn.changedFiles,
                              })
                            }
                          />
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      </ScrollArea>

      {/* 右下角多轮快速导航悬浮条 */}
      {session.turns.length > 1 && (
        <div className="pointer-events-auto absolute bottom-32 right-5 z-20 flex flex-col gap-1 rounded-xl border border-border bg-surface/95 p-1 shadow-md backdrop-blur">
          <button
            type="button"
            onClick={() => jumpToTurn(navIdx - 1)}
            title="上一轮对话"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-elevated hover:text-foreground cursor-pointer"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => jumpToTurn(session.turns.length - 1)}
            title="跳到最新"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-elevated hover:text-foreground cursor-pointer"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 底部富交互 Composer */}
      <Composer
        client={client}
        sessionId={session.id}
        workspacePath={session.workspacePath}
        status={session.status}
        config={config}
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
    </main>
  );
}
