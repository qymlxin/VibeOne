import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Check,
  FolderOpen,
  PanelRight,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TurnSummaryBar } from "@/components/trajectory/TurnSummaryBar";
import { TurnTrajectory } from "@/components/trajectory/TurnTrajectory";
import { Composer } from "./Composer";
import type {
  ApprovalDecision,
  RuntimeConfig,
  SessionDetail,
} from "@/lib/types";

interface ChatViewProps {
  session: SessionDetail | null;
  config: RuntimeConfig;
  rightPanelOpen: boolean;
  onToggleRightPanel: () => void;
  onSend: (text: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onResolveApproval: (
    approvalId: string,
    decision: ApprovalDecision
  ) => Promise<void>;
  onCreateDefaultSession: () => Promise<void>;
}

const QUICK_PROMPTS = [
  {
    title: "分析当前工作区架构",
    desc: "自动扫描目录树并读取核心清单文件",
    prompt: "请扫描当前工作区目录结构，分析技术栈与核心文件组成。",
  },
  {
    title: "检查 Git 状态与变更",
    desc: "查看分支、修改统计与 Unified Diff",
    prompt: "检查当前仓库 Git 分支与未提交变更详情。",
  },
  {
    title: "演示命令审批门控",
    desc: "触发内联审批卡片并观察终端输出轨迹",
    prompt: "run: echo VibeOne_v2_Ready && uname -a",
  },
];

export function ChatView({
  session,
  config,
  rightPanelOpen,
  onToggleRightPanel,
  onSend,
  onCancel,
  onResolveApproval,
  onCreateDefaultSession,
}: ChatViewProps) {
  const [copiedCli, setCopiedCli] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const lastTurn = session?.turns[session.turns.length - 1];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [
    session?.id,
    session?.turns.length,
    lastTurn?.steps.length,
    lastTurn?.status,
    lastTurn?.assistantMessage?.length,
  ]);

  const copyCliAttach = async () => {
    if (!session) return;
    await navigator.clipboard
      ?.writeText(`vibeone attach ${session.id}`)
      .catch(() => {});
    setCopiedCli(true);
    setTimeout(() => setCopiedCli(false), 1600);
  };

  if (!session) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center bg-background p-8 text-center">
        <div className="max-w-md space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
            <Sparkles className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold">欢迎使用 VibeOne v2</h2>
          <p className="text-sm text-muted-foreground">
            纯 Rust 微内核 + 全插件化 Agent 引擎，与命令行客户端实时共享会话状态。
          </p>
          <Button onClick={() => void onCreateDefaultSession()}>
            立即开始新对话
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-background">
      {/* 会话顶栏 */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-sm font-semibold text-foreground">
            {session.title}
          </h1>
          <Badge variant="secondary" className="hidden md:inline-flex font-mono">
            <FolderOpen className="h-3 w-3" />
            <span className="max-w-[180px] truncate">{session.workspacePath}</span>
          </Badge>
          <Badge variant="default" className="hidden lg:inline-flex font-mono">
            {session.loopPlugin}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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

      {/* 对话流与执行轨迹区 */}
      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-3xl px-5 py-6">
          {session.turns.length === 0 ? (
            <div className="py-10 space-y-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  Codex / Claude Code 风格实时执行轨迹已就绪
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
                    onClick={() => void onSend(item.prompt)}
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
                  <section key={turn.id} className="space-y-3">
                    {/* 用户消息 */}
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-xs whitespace-pre-wrap">
                        {turn.userMessage}
                      </div>
                    </div>

                    {/* 执行轨迹 */}
                    <TurnTrajectory
                      turn={turn}
                      defaultExpanded={isLast}
                      onResolveApproval={onResolveApproval}
                    />

                    {/* 错误提示卡片 */}
                    {turn.error && (
                      <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{turn.error}</span>
                      </div>
                    )}

                    {/* 助手 Markdown 回复 */}
                    {turn.assistantMessage && (
                      <div className="rounded-2xl border border-border/70 bg-surface px-4 py-3.5 shadow-xs">
                        <div className="vibe-prose">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {turn.assistantMessage}
                          </ReactMarkdown>
                        </div>
                        <TurnSummaryBar
                          usage={turn.usage}
                          assistantMessage={turn.assistantMessage}
                        />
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

      {/* 底部输入栏 */}
      <Composer
        status={session.status}
        config={config}
        onSend={onSend}
        onCancel={onCancel}
      />
    </main>
  );
}
