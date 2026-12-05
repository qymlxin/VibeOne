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
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-[7px] px-1.5 py-0.5 text-left text-muted-foreground hover:bg-accent/60 hover:text-foreground cursor-pointer transition-colors">
        <span
          className={cn(
            "truncate text-[12px] font-medium",
            step.finished
              ? "text-muted-foreground group-hover:text-foreground/90"
              : "vibe-shimmer"
          )}
        >
          {step.finished ? (
            <>
              <strong className="font-medium text-foreground/85">已思考</strong>
              {step.title && step.title !== "思考过程" ? ` · ${step.title}` : ""}
            </>
          ) : (
            `正在思考 · ${step.title}`
          )}
        </span>
        {step.durationMs > 0 && (
          <span className="ml-auto text-[10.5px] text-muted-foreground/75 font-mono tabular-nums shrink-0">
            {formatDuration(step.durationMs)}
          </span>
        )}
        {step.finished && (
          <ChevronRight
            className={cn(
              "h-3 w-3 shrink-0 text-muted-foreground/70 transition-transform duration-150",
              open && "rotate-90"
            )}
          />
        )}
      </CollapsibleTrigger>

      <CollapsibleContent className="ml-1 mt-1 mb-1 border-l-[1.5px] border-border/80 pl-3 text-[12px] leading-[1.68] text-muted-foreground/90 max-h-64 overflow-y-auto">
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
