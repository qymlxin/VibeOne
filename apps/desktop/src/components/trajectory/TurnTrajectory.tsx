import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import { ApprovalInlineCard } from "./ApprovalInlineCard";
import { InputRequestCard } from "./InputRequestCard";
import { MarkdownContent } from "./MarkdownContent";
import { ReasoningBlock } from "./ReasoningBlock";
import {
  CommandToolCard,
  FileDiffCard,
  FileReadCluster,
  GenericToolCard,
  NoticeStepCard,
  type ToolCallStep,
} from "./ToolStepCard";
import { cn, formatDuration } from "@/lib/utils";
import type { ApprovalDecision, TrajectoryStep, Turn } from "@/lib/types";

type AssistantMessageStep = Extract<TrajectoryStep, { kind: "assistant_message" }>;
type ExecutionStep = Exclude<TrajectoryStep, { kind: "assistant_message" }>;

type TimelineBlock =
  | { kind: "message"; step: AssistantMessageStep }
  | { kind: "execution"; id: string; steps: ExecutionStep[] };

type GroupedExecutionItem =
  | { kind: "read_cluster"; steps: ToolCallStep[] }
  | { kind: "single"; step: ExecutionStep };

/** 按真实事件发生顺序将一轮 trajectory 切分为「助手消息段」与「连续执行段」 */
function segmentTurnSteps(steps: TrajectoryStep[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  let execBuf: ExecutionStep[] = [];
  let execIndex = 0;

  const flushExec = () => {
    if (execBuf.length > 0) {
      blocks.push({
        kind: "execution",
        id: `exec-${execIndex}-${execBuf[0].id}`,
        steps: execBuf,
      });
      execIndex += 1;
      execBuf = [];
    }
  };

  for (const step of steps) {
    if (step.kind === "assistant_message") {
      flushExec();
      if (step.content.trim().length > 0 || !step.finished) {
        blocks.push({ kind: "message", step });
      }
    } else {
      execBuf.push(step);
    }
  }
  flushExec();
  return blocks;
}

/** 聚合同一执行段中连续的文件读取步骤 */
function groupExecutionSteps(steps: ExecutionStep[]): GroupedExecutionItem[] {
  const items: GroupedExecutionItem[] = [];
  let readBuffer: ToolCallStep[] = [];

  const flushReads = () => {
    if (readBuffer.length > 0) {
      items.push({ kind: "read_cluster", steps: readBuffer });
      readBuffer = [];
    }
  };

  for (const step of steps) {
    if (step.kind === "tool_call" && step.category === "read") {
      readBuffer.push(step);
    } else {
      flushReads();
      items.push({ kind: "single", step });
    }
  }
  flushReads();
  return items;
}

function ExecutionSegment({
  steps,
  isTurnActive,
  isLastBlock,
  turnStatus,
  elapsedMs,
  defaultExpanded,
  onResolveApproval,
  onResolveInput,
  onOpenFile,
}: {
  steps: ExecutionStep[];
  isTurnActive: boolean;
  isLastBlock: boolean;
  turnStatus: Turn["status"];
  elapsedMs: number;
  defaultExpanded: boolean;
  onResolveApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  onResolveInput: (
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ) => Promise<void>;
  onOpenFile?: (path: string, mode?: "preview" | "source") => void;
}) {
  const hasRunningStep =
    isTurnActive &&
    isLastBlock &&
    steps.some(
      (s) =>
        (s.kind === "reasoning" && !s.finished) ||
        (s.kind === "tool_call" && s.status === "running")
    );
  const hasPendingAction = steps.some(
    (s) =>
      (s.kind === "approval" && s.status === "pending") ||
      (s.kind === "input_request" && s.status === "pending")
  );
  const isSegmentActive = hasRunningStep || hasPendingAction || (isTurnActive && isLastBlock);

  const [expanded, setExpanded] = useState(
    defaultExpanded || isSegmentActive || hasPendingAction
  );

  useEffect(() => {
    if (isSegmentActive || hasPendingAction) {
      setExpanded(true);
    }
  }, [isSegmentActive, hasPendingAction]);

  const toolSteps = steps.filter((s): s is ToolCallStep => s.kind === "tool_call");
  const readCount = toolSteps.filter((t) => t.category === "read").length;
  const cmdCount = toolSteps.filter((t) => t.category === "command").length;
  const editCount =
    toolSteps.filter((t) => t.category === "edit").length +
    steps.filter((s) => s.kind === "file_diff").length;
  const thoughtCount = steps.filter((s) => s.kind === "reasoning").length;

  const summaryParts: string[] = [];
  if (isSegmentActive) {
    summaryParts.push(
      turnStatus === "waiting_approval" || hasPendingAction
        ? "等待人工确认或补充信息"
        : `正在执行 · ${formatDuration(elapsedMs)}`
    );
  } else {
    const details: string[] = [];
    if (cmdCount > 0) details.push(`执行 ${cmdCount} 条命令`);
    if (readCount > 0) details.push(`读取 ${readCount} 个文件`);
    if (editCount > 0) details.push(`修改 ${editCount} 处文件`);
    if (details.length === 0 && thoughtCount > 0) {
      details.push(`思考 ${thoughtCount} 次`);
    }
    summaryParts.push(
      details.length > 0 ? details.join(" · ") : `已完成 ${steps.length} 个执行步骤`
    );
  }

  const grouped = groupExecutionSteps(steps);
  // 只有单条思考或单条简单卡片时，直接轻量化展示，减少视觉套娃
  const showHeaderToggle = steps.length > 1 || isSegmentActive || !defaultExpanded;

  return (
    <div className="my-1.5">
      {showHeaderToggle && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer",
            isSegmentActive
              ? "border-border bg-accent/80 text-foreground"
              : turnStatus === "error" && isLastBlock
                ? "border-destructive/35 bg-destructive/10 text-destructive"
                : "border-border/80 bg-surface text-muted-foreground hover:text-foreground hover:bg-accent/50"
          )}
        >
          {isSegmentActive ? (
            <span className="h-1.5 w-1.5 rounded-full bg-[#2f74ff] animate-pulse" />
          ) : turnStatus === "error" && isLastBlock ? (
            <AlertCircle className="h-3 w-3 text-destructive" />
          ) : (
            <CheckCircle2 className="h-3 w-3 text-emerald-500" />
          )}
          <span>{summaryParts.join(" · ")}</span>
          {expanded ? (
            <ChevronDown className="h-3 w-3 opacity-70" />
          ) : (
            <ChevronRight className="h-3 w-3 opacity-70" />
          )}
        </button>
      )}

      {expanded && grouped.length > 0 && (
        <div
          className={cn(
            "space-y-1.5",
            showHeaderToggle && "mt-2 ml-2 border-l border-border/80 pl-3"
          )}
        >
          {grouped.map((item, idx) => {
            if (item.kind === "read_cluster") {
              return (
                <FileReadCluster
                  key={`cluster-${idx}`}
                  steps={item.steps}
                  onOpenFile={onOpenFile}
                />
              );
            }
            const step = item.step;
            switch (step.kind) {
              case "reasoning":
                return <ReasoningBlock key={step.id} step={step} />;
              case "tool_call":
                return step.category === "command" ? (
                  <CommandToolCard key={step.id} step={step} />
                ) : (
                  <GenericToolCard key={step.id} step={step} />
                );
              case "file_diff":
                return <FileDiffCard key={step.id} step={step} />;
              case "approval":
                return (
                  <ApprovalInlineCard
                    key={step.id}
                    step={step}
                    onResolve={onResolveApproval}
                  />
                );
              case "input_request":
                return (
                  <InputRequestCard
                    key={step.id}
                    step={step}
                    onResolve={onResolveInput}
                  />
                );
              case "notice":
                return <NoticeStepCard key={step.id} step={step} />;
            }
          })}
        </div>
      )}
    </div>
  );
}

/**
 * 统一交错时间线组件（Codex / Dimo / Trae 对齐）：
 * - 按事件真实发生的先后顺序交错渲染「助手消息段」与「思考/工具/命令/Diff 执行段」；
 * - 助手中间说明与最终总结均自然呈现为全宽正文，不被关进折叠盒子里。
 */
export function TurnTrajectory({
  turn,
  defaultExpanded,
  onResolveApproval,
  onResolveInput,
  onOpenFile,
}: {
  turn: Turn;
  defaultExpanded: boolean;
  onResolveApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  onResolveInput: (
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ) => Promise<void>;
  onOpenFile?: (path: string, mode?: "preview" | "source") => void;
}) {
  const isActive = turn.status === "running" || turn.status === "waiting_approval";
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isActive) return;
    const update = () => setElapsedMs(Math.max(0, Date.now() - turn.startedAt));
    update();
    const timer = window.setInterval(update, 200);
    return () => window.clearInterval(timer);
  }, [isActive, turn.startedAt]);

  const blocks = segmentTurnSteps(turn.steps);

  if (blocks.length === 0) {
    if (!isActive) return null;
    if (turn.assistantMessage) return null;
    return (
      <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
        <span className="h-2 w-2 rounded-full bg-[#2f74ff] animate-pulse" />
        <span>正在思考并准备执行…</span>
        {elapsedMs > 500 && (
          <span className="font-mono text-[11px] tabular-nums opacity-75">
            {formatDuration(elapsedMs)}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {blocks.map((block, idx) => {
        const isLastBlock = idx === blocks.length - 1;
        if (block.kind === "message") {
          return (
            <div key={block.step.id} className="py-0.5">
              <MarkdownContent
                content={block.step.content}
                streaming={isActive && !block.step.finished}
                onOpenFile={onOpenFile}
              />
            </div>
          );
        }
        return (
          <ExecutionSegment
            key={block.id}
            steps={block.steps}
            isTurnActive={isActive}
            isLastBlock={isLastBlock}
            turnStatus={turn.status}
            elapsedMs={elapsedMs}
            defaultExpanded={defaultExpanded}
            onResolveApproval={onResolveApproval}
            onResolveInput={onResolveInput}
            onOpenFile={onOpenFile}
          />
        );
      })}
    </div>
  );
}
