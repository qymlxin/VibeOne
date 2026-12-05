import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ChevronRight } from "lucide-react";
import { ApprovalInlineCard } from "./ApprovalInlineCard";
import { InputRequestCard } from "./InputRequestCard";
import { MarkdownContent } from "./MarkdownContent";
import { PlanStepCard } from "./PlanStepCard";
import { ReasoningBlock } from "./ReasoningBlock";
import {
  CommandClusterCard,
  FileDiffCard,
  FileReadCluster,
  GenericToolCard,
  ImageViewCluster,
  NoticeStepCard,
  isImageViewStep,
  type ToolCallStep,
} from "./ToolStepCard";
import type { TrajectoryDisplayMode } from "@/lib/appearance";
import type { DaemonClient } from "@/lib/daemon";
import { cn, formatDuration } from "@/lib/utils";
import type { ApprovalDecision, TrajectoryStep, Turn } from "@/lib/types";

type GroupedTimelineItem =
  | { kind: "command_cluster"; id: string; steps: ToolCallStep[] }
  | { kind: "image_cluster"; id: string; steps: ToolCallStep[] }
  | { kind: "read_cluster"; id: string; steps: ToolCallStep[] }
  | { kind: "single"; id: string; step: TrajectoryStep };

/**
 * 严格按事件真实发生顺序对步骤做同类相邻聚合（Codex 1:1 对齐）：
 * - 相邻命令 → 合并为「运行了 N 条命令」（CommandClusterCard）
 * - 相邻图片查看 → 合并为「已查看 N 张图像」（ImageViewCluster，带真实缩略图）
 * - 相邻文件读取/搜索 → 合并为「已检索代码库」（FileReadCluster）
 * - 思考、计划卡、助手中间说明、文件 Diff、审批卡均严格停留在其原始时间位置
 */
function groupStepsInOrder(steps: TrajectoryStep[]): GroupedTimelineItem[] {
  const result: GroupedTimelineItem[] = [];
  let cmdBuf: ToolCallStep[] = [];
  let imgBuf: ToolCallStep[] = [];
  let readBuf: ToolCallStep[] = [];

  const flushCmd = () => {
    if (cmdBuf.length > 0) {
      result.push({
        kind: "command_cluster",
        id: `cmd-${cmdBuf[0].id}`,
        steps: cmdBuf,
      });
      cmdBuf = [];
    }
  };
  const flushImg = () => {
    if (imgBuf.length > 0) {
      result.push({
        kind: "image_cluster",
        id: `img-${imgBuf[0].id}`,
        steps: imgBuf,
      });
      imgBuf = [];
    }
  };
  const flushRead = () => {
    if (readBuf.length > 0) {
      result.push({
        kind: "read_cluster",
        id: `read-${readBuf[0].id}`,
        steps: readBuf,
      });
      readBuf = [];
    }
  };
  const flushAll = () => {
    flushCmd();
    flushImg();
    flushRead();
  };

  for (const step of steps) {
    if (step.kind === "tool_call") {
      if (isImageViewStep(step)) {
        flushCmd();
        flushRead();
        imgBuf.push(step);
        continue;
      }
      if (step.category === "command") {
        flushImg();
        flushRead();
        cmdBuf.push(step);
        continue;
      }
      if (step.category === "read" || step.category === "search") {
        flushCmd();
        flushImg();
        readBuf.push(step);
        continue;
      }
    }
    flushAll();
    if (
      step.kind === "assistant_message" &&
      step.content.trim().length === 0 &&
      step.finished
    ) {
      continue;
    }
    result.push({ kind: "single", id: step.id, step });
  }
  flushAll();
  return result;
}

/** 格式化类似 Codex 的精炼时长：`1m 7s` / `12s` / `850ms` */
function formatCodexElapsed(ms: number): string {
  if (ms <= 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

/**
 * 统一对话执行轨迹组件（支持设置中切换 方案 A / 方案 B）：
 * - 方案 A（`collapsed`，默认 · 1:1 贴近 Codex）：
 *   运行中实时展开步骤与 ACP 计划卡；一轮完成后自动收拢为极简一行 `用时 Xm Xs >`，
 *   仅在主区域露出最终交付答复，点开即可按真实发生时间顺序回溯中间说明、合并命令组、图片缩略图与思考。
 * - 方案 B（`expanded`）：
 *   完成后默认保持展开态，同样具备命令合并分组、图片缩略图与极简单行思考。
 */
export function TurnTrajectory({
  turn,
  client,
  workspacePath,
  displayMode = "collapsed",
  onResolveApproval,
  onResolveInput,
  onOpenFile,
  onOpenDiff,
}: {
  turn: Turn;
  client?: DaemonClient;
  workspacePath?: string;
  displayMode?: TrajectoryDisplayMode;
  defaultExpanded?: boolean;
  onResolveApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  onResolveInput: (
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ) => Promise<void>;
  onOpenFile?: (path: string, mode?: "preview" | "source") => void;
  onOpenDiff?: (path: string) => void;
}) {
  const isActive = turn.status === "running" || turn.status === "waiting_approval";
  const hasPendingAction = turn.steps.some(
    (s) =>
      (s.kind === "approval" && s.status === "pending") ||
      (s.kind === "input_request" && s.status === "pending")
  );

  const [elapsedMs, setElapsedMs] = useState(() =>
    turn.endedAt && turn.startedAt
      ? Math.max(0, turn.endedAt - turn.startedAt)
      : turn.usage?.durationMs ?? 0
  );

  useEffect(() => {
    if (!isActive) {
      const doneMs =
        turn.usage?.durationMs ||
        (turn.endedAt && turn.startedAt ? Math.max(0, turn.endedAt - turn.startedAt) : 0);
      setElapsedMs(doneMs);
      return;
    }
    const update = () => setElapsedMs(Math.max(0, Date.now() - turn.startedAt));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [isActive, turn.startedAt, turn.endedAt, turn.usage?.durationMs]);

  // 区分「执行过程步骤（可收起）」与「最终交付回复（始终露出）」
  const { processSteps, finalMessageStep } = useMemo(() => {
    if (isActive) {
      return { processSteps: turn.steps, finalMessageStep: null };
    }
    // 找出最后一条非空助手消息：如果它位于轨迹末尾，则视作最终交付回复露在折叠区外
    let lastMsgIdx = -1;
    for (let i = turn.steps.length - 1; i >= 0; i -= 1) {
      const s = turn.steps[i];
      if (s.kind === "assistant_message" && s.content.trim().length > 0) {
        lastMsgIdx = i;
        break;
      }
    }
    const hasToolsAfterLastMsg =
      lastMsgIdx >= 0 &&
      turn.steps.slice(lastMsgIdx + 1).some((s) => s.kind !== "assistant_message");

    if (lastMsgIdx >= 0 && !hasToolsAfterLastMsg) {
      const finalStep = turn.steps[lastMsgIdx] as Extract<
        TrajectoryStep,
        { kind: "assistant_message" }
      >;
      return {
        processSteps: turn.steps.slice(0, lastMsgIdx),
        finalMessageStep: finalStep,
      };
    }
    return { processSteps: turn.steps, finalMessageStep: null };
  }, [turn.steps, isActive]);

  const [expanded, setExpanded] = useState<boolean>(
    isActive || hasPendingAction || displayMode === "expanded"
  );

  // 响应运行态结束（方案 A 自动收起）或用户在设置中切换默认模式
  useEffect(() => {
    if (isActive || hasPendingAction) {
      setExpanded(true);
    } else {
      setExpanded(displayMode === "expanded");
    }
  }, [isActive, hasPendingAction, displayMode, turn.id]);

  const groupedProcess = useMemo(
    () => groupStepsInOrder(processSteps),
    [processSteps]
  );

  const renderItem = (item: GroupedTimelineItem) => {
    if (item.kind === "command_cluster") {
      return <CommandClusterCard key={item.id} steps={item.steps} />;
    }
    if (item.kind === "image_cluster") {
      return (
        <ImageViewCluster
          key={item.id}
          steps={item.steps}
          client={client}
          workspacePath={workspacePath}
          onOpenFile={onOpenFile}
        />
      );
    }
    if (item.kind === "read_cluster") {
      return (
        <FileReadCluster
          key={item.id}
          steps={item.steps}
          onOpenFile={onOpenFile}
        />
      );
    }

    const step = item.step;
    switch (step.kind) {
      case "assistant_message":
        return (
          <div key={step.id} className="py-0.5">
            <MarkdownContent
              content={step.content}
              streaming={isActive && !step.finished}
              onOpenFile={onOpenFile}
            />
          </div>
        );
      case "plan":
        return (
          <PlanStepCard
            key={step.id}
            step={step}
            elapsedMs={elapsedMs}
            onOpenFile={onOpenFile}
          />
        );
      case "reasoning":
        return <ReasoningBlock key={step.id} step={step} />;
      case "tool_call":
        return <GenericToolCard key={step.id} step={step} />;
      case "file_diff":
        return (
          <FileDiffCard
            key={step.id}
            step={step}
            onOpenDiff={onOpenDiff}
          />
        );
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
      default:
        return null;
    }
  };

  // 空步骤且正在运行：给出高对比清晰加载提示（彻底告别透明隐身文字）
  if (turn.steps.length === 0) {
    if (!isActive || turn.assistantMessage) return null;
    return (
      <div className="flex items-center gap-2 py-1 text-[12.5px] text-foreground">
        <span className="h-[7px] w-[7px] rounded-full bg-foreground animate-pulse" />
        <span className="vibe-shimmer font-medium">正在思考并准备执行…</span>
        {elapsedMs > 500 && (
          <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
            {formatDuration(elapsedMs)}
          </span>
        )}
      </div>
    );
  }

  // 顶行精炼摘要文案（运行中：`正在执行 · Xs`；完成后：`用时 1m 7s` 或步数摘要）
  const elapsedLabel = formatCodexElapsed(elapsedMs);
  const completedLabel = elapsedLabel
    ? `用时 ${elapsedLabel}`
    : `已完成 ${processSteps.length} 个步骤`;
  const runningLabel =
    turn.status === "waiting_approval" || hasPendingAction
      ? "等待确认或补充信息"
      : elapsedLabel
        ? `正在执行 · ${elapsedLabel}`
        : "正在执行…";

  return (
    <div className="space-y-2.5">
      {groupedProcess.length > 0 && (
        <div className="space-y-2">
          {/* Codex 风格极简顶行汇总开关（彻底修掉空白胶囊 Bug） */}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12.5px] transition-colors cursor-pointer",
              isActive
                ? "text-foreground hover:bg-accent/70"
                : turn.status === "error"
                  ? "text-destructive hover:bg-destructive/10"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            )}
          >
            {isActive ? (
              <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-foreground animate-pulse" />
            ) : turn.status === "error" ? (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
            ) : null}
            <span className={cn(isActive && "vibe-shimmer font-medium")}>
              {isActive ? runningLabel : completedLabel}
            </span>
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 shrink-0 opacity-70 transition-transform duration-150",
                expanded && "rotate-90"
              )}
            />
          </button>

          {expanded && (
            <div className="space-y-2.5">
              {groupedProcess.map(renderItem)}
            </div>
          )}
        </div>
      )}

      {/* 最终交付正文：无论方案 A（默认收起）还是方案 B（保持展开），始终清晰呈现在外 */}
      {finalMessageStep && (
        <div className="py-0.5">
          <MarkdownContent
            content={finalMessageStep.content}
            streaming={isActive && !finalMessageStep.finished}
            onOpenFile={onOpenFile}
          />
        </div>
      )}
    </div>
  );
}
