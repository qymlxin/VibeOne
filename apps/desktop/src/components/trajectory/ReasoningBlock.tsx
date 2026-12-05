import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn, formatDuration } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";

type ReasoningStep = Extract<TrajectoryStep, { kind: "reasoning" }>;

/**
 * Codex / Antigravity 风格实时灰色思考链：
 * - 思考进行中时直接以柔和灰色 Markdown 无框实时流式展示，零空行、零原始 `**` 星号；
 * - 思考完成后优雅收拢为精炼单行摘要（自动展示提取的首行标题与真实耗时），点击随时展开回看。
 */
export function ReasoningBlock({ step }: { step: ReasoningStep }) {
  const [open, setOpen] = useState(!step.finished);
  const wasUnfinishedRef = useRef(!step.finished);
  const cleanedContent = step.content.trim();

  useEffect(() => {
    if (wasUnfinishedRef.current && step.finished) {
      setOpen(false);
      wasUnfinishedRef.current = false;
    } else if (!step.finished) {
      wasUnfinishedRef.current = true;
    }
  }, [step.finished]);

  if (!cleanedContent && step.finished) return null;

  return (
    <Collapsible
      open={step.finished ? open : true}
      onOpenChange={(next) => {
        if (step.finished) setOpen(next);
      }}
      className="py-0.5 text-xs"
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-muted-foreground hover:bg-accent/60 hover:text-foreground cursor-pointer transition-colors">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full shrink-0",
            step.finished
              ? "bg-muted-foreground/45"
              : "bg-muted-foreground animate-pulse"
          )}
        />
        <span className="truncate text-[12.5px] font-medium text-muted-foreground group-hover:text-foreground/90">
          {step.finished ? step.title : `思考中 · ${step.title}`}
        </span>
        {step.durationMs > 0 && (
          <span className="ml-auto text-[10.5px] text-muted-foreground/75 font-mono tabular-nums shrink-0">
            {formatDuration(step.durationMs)}
          </span>
        )}
        {step.finished && (
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150",
              open && "rotate-90"
            )}
          />
        )}
      </CollapsibleTrigger>

      <CollapsibleContent className="ml-2.5 mt-1 mb-1.5 border-l border-border/70 pl-3 text-[12.5px] leading-[1.65] text-muted-foreground/85 max-h-64 overflow-y-auto">
        <div className="space-y-1.5 [&_strong]:font-medium [&_strong]:text-foreground/75 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-4 [&_code]:rounded [&_code]:bg-accent [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11px]">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {cleanedContent || "正在分析问题…"}
          </ReactMarkdown>
          {!step.finished && (
            <span className="inline-block h-3 w-1 align-middle bg-muted-foreground/60 animate-pulse rounded-xs" />
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
