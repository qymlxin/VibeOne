import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, CheckCircle2, AlertCircle } from "lucide-react";
import { ReasoningBlock } from "./ReasoningBlock";
import {
  CommandToolCard,
  FileDiffCard,
  FileReadCluster,
  GenericToolCard,
  type ToolCallStep,
} from "./ToolStepCard";
import { ApprovalInlineCard } from "./ApprovalInlineCard";
import { InputRequestCard } from "./InputRequestCard";
import { cn, formatDuration } from "@/lib/utils";
import type { ApprovalDecision, TrajectoryStep, Turn } from "@/lib/types";

type GroupedItem =
  | { kind: "read_cluster"; steps: ToolCallStep[] }
  | { kind: "single"; step: TrajectoryStep };

function groupSteps(steps: TrajectoryStep[]): GroupedItem[] {
  const items: GroupedItem[] = [];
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

export function TurnTrajectory({
  turn,
  defaultExpanded,
  onResolveApproval,
  onResolveInput,
}: {
  turn: Turn;
  defaultExpanded: boolean;
  onResolveApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  onResolveInput: (
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ) => Promise<void>;
}) {
  const isActive = turn.status === "running" || turn.status === "waiting_approval";
  const hasPendingAction = turn.steps.some(
    (s) =>
      (s.kind === "approval" && s.status === "pending") ||
      (s.kind === "input_request" && s.status === "pending")
  );
  const [expanded, setExpanded] = useState(
    defaultExpanded || isActive || hasPendingAction
  );
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (isActive || hasPendingAction) {
      setExpanded(true);
    }
  }, [isActive, hasPendingAction]);

  useEffect(() => {
    if (!isActive) return;
    const update = () => setElapsedMs(Math.max(0, Date.now() - turn.startedAt));
    update();
    const timer = window.setInterval(update, 200);
    return () => window.clearInterval(timer);
  }, [isActive, turn.startedAt]);

  if (turn.steps.length === 0 && !isActive) return null;

  const toolSteps = turn.steps.filter((s) => s.kind === "tool_call") as ToolCallStep[];
  const readCount = toolSteps.filter((t) => t.category === "read").length;
  const cmdCount = toolSteps.filter((t) => t.category === "command").length;

  const summaryParts: string[] = [];
  if (isActive) {
    summaryParts.push(
      turn.status === "waiting_approval"
        ? "等待人工确认或补充信息"
        : `正在执行任务 · ${formatDuration(elapsedMs)}`
    );
  } else {
    summaryParts.push(`已完成 ${turn.steps.length} 个执行步骤`);
    if (readCount > 0) summaryParts.push(`读取 ${readCount} 个文件`);
    if (cmdCount > 0) summaryParts.push(`执行 ${cmdCount} 条命令`);
    if (turn.usage?.durationMs) summaryParts.push(formatDuration(turn.usage.durationMs));
  }

  const grouped = groupSteps(turn.steps);

  return (
    <div className="my-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
          isActive
            ? "border-primary/40 bg-accent text-accent-foreground"
            : turn.status === "error"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-border bg-surface text-muted-foreground hover:text-foreground"
        )}
      >
        {isActive ? (
          <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
        ) : turn.status === "error" ? (
          <AlertCircle className="h-3.5 w-3.5 text-destructive" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
        )}
        <span>{summaryParts.join(" · ")}</span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 opacity-75" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 opacity-75" />
        )}
      </button>

      {expanded && grouped.length > 0 && (
        <div className="mt-2.5 ml-2 border-l-2 border-border/80 pl-4 space-y-2.5">
          {grouped.map((item, idx) => {
            if (item.kind === "read_cluster") {
              return <FileReadCluster key={`cluster-${idx}`} steps={item.steps} />;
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
                return (
                  <div
                    key={step.id}
                    className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs text-muted-foreground"
                  >
                    {step.message}
                  </div>
                );
            }
          })}
        </div>
      )}
    </div>
  );
}
