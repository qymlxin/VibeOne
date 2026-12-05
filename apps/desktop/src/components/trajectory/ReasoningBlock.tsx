import { useEffect, useRef, useState } from "react";
import { Brain, ChevronRight, Loader2 } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn, formatDuration } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";

type ReasoningStep = Extract<TrajectoryStep, { kind: "reasoning" }>;

export function ReasoningBlock({ step }: { step: ReasoningStep }) {
  const [open, setOpen] = useState(!step.finished);
  const wasUnfinishedRef = useRef(!step.finished);

  // 思考中实时展开；思考完成瞬间自动优雅收拢，保持轨迹简洁（用户仍可随时展开回看）
  useEffect(() => {
    if (wasUnfinishedRef.current && step.finished) {
      setOpen(false);
      wasUnfinishedRef.current = false;
    } else if (!step.finished) {
      wasUnfinishedRef.current = true;
    }
  }, [step.finished]);

  return (
    <Collapsible
      open={step.finished ? open : true}
      onOpenChange={(next) => {
        if (step.finished) setOpen(next);
      }}
      className="text-xs"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer transition-colors">
        {step.finished ? (
          <Brain className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        ) : (
          <Loader2 className="h-3.5 w-3.5 text-[#2f74ff] animate-spin shrink-0" />
        )}
        <span className="font-medium text-foreground/85 truncate">{step.title}</span>
        {step.finished ? (
          <span className="ml-auto text-[10.5px] text-muted-foreground font-mono tabular-nums">
            {formatDuration(step.durationMs)}
          </span>
        ) : (
          <span className="ml-auto text-[10.5px] text-[#2f74ff] font-mono animate-pulse">
            思考中…
          </span>
        )}
        {step.finished && (
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform duration-150",
              open && "rotate-90"
            )}
          />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="ml-6 mt-1 mb-1.5 rounded-lg border border-border/70 bg-background-subtle/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap max-h-60 overflow-y-auto">
        {step.content}
        {!step.finished && (
          <span className="ml-0.5 inline-block h-3.5 w-1.5 align-middle bg-[#2f74ff]/70 animate-pulse rounded-xs" />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
