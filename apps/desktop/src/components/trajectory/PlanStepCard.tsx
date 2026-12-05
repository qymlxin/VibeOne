import { CheckCircle2, Circle } from "lucide-react";
import { MarkdownContent } from "./MarkdownContent";
import { cn, formatDuration } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";

export type PlanStep = Extract<TrajectoryStep, { kind: "plan" }>;

/**
 * Antigravity 风格 ACP 标准化实时计划步骤卡片：
 * - 统一适配 Codex `plan_update`（items / markdown）、Claude Code `plan`（TodoWrite / Task*）与内置引擎；
 * - 已完成使用绿色圆勾、进行中使用 2×2 动态点阵、待办使用空心圆；
 * - 底部实时展示当前进行中条目摘要与完成进度。
 */
export function PlanStepCard({
  step,
  elapsedMs = 0,
  onOpenFile,
}: {
  step: PlanStep;
  elapsedMs?: number;
  onOpenFile?: (path: string, mode?: "preview" | "source") => void;
}) {
  const items = step.items ?? [];
  const doneCount = items.filter((it) => it.status === "completed").length;
  const activeItem = items.find((it) => it.status === "in_progress");

  if (items.length === 0 && step.markdown) {
    return (
      <div className="overflow-hidden rounded-[14px] border border-border bg-surface shadow-2xs">
        <div className="flex items-center justify-between border-b border-border bg-background-subtle/60 px-3.5 py-2 text-[11.5px] text-muted-foreground">
          <span className="font-medium text-foreground">执行计划</span>
          <span className="rounded-full border border-border bg-surface px-2 py-0.5 text-[10.5px]">
            ACP Plan
          </span>
        </div>
        <div className="px-3.5 py-3 text-[12.5px]">
          <MarkdownContent content={step.markdown} onOpenFile={onOpenFile} />
        </div>
      </div>
    );
  }

  if (items.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-[14px] border border-border bg-surface shadow-2xs">
      <div className="space-y-2 px-3.5 py-2.5">
        {items.map((item, idx) => {
          const isDone = item.status === "completed";
          const isRunning = item.status === "in_progress";
          return (
            <div
              key={`${step.id}-${idx}`}
              className={cn(
                "flex items-start gap-2.5 text-[13px] leading-snug",
                isRunning
                  ? "font-medium text-foreground"
                  : isDone
                    ? "text-foreground/75"
                    : "text-muted-foreground"
              )}
            >
              <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center">
                {isDone ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : isRunning ? (
                  <span className="vibe-dots-2x2 text-foreground" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  <Circle className="h-3.5 w-3.5 opacity-55" />
                )}
              </span>
              <span className="min-w-0 flex-1 break-words">{item.content}</span>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border bg-background-subtle/70 px-3.5 py-1.5 text-[11.5px] text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-foreground/80">
            {activeItem
              ? activeItem.content
              : doneCount === items.length
                ? "全部计划步骤已完成"
                : `共 ${items.length} 个计划步骤`}
          </span>
          {elapsedMs > 0 && activeItem && (
            <span className="shrink-0 font-mono text-[11px] tabular-nums opacity-75">
              {formatDuration(elapsedMs)}
            </span>
          )}
        </div>
        <span className="shrink-0 rounded-full border border-border bg-surface px-2 py-0.5 text-[10.5px] tabular-nums">
          ACP Plan · {doneCount}/{items.length}
        </span>
      </div>
    </div>
  );
}
