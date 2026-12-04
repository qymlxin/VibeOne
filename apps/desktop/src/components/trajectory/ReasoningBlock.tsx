import { useState } from "react";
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

  return (
    <Collapsible
      open={step.finished ? open : true}
      onOpenChange={(next) => {
        if (step.finished) setOpen(next);
      }}
      className="rounded-lg border border-border/70 bg-background-subtle/60 text-xs"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left text-muted-foreground hover:text-foreground cursor-pointer">
        {step.finished ? (
          <Brain className="h-3.5 w-3.5 text-primary shrink-0" />
        ) : (
          <Loader2 className="h-3.5 w-3.5 text-primary animate-spin shrink-0" />
        )}
        <span className="font-medium text-foreground/90 truncate">{step.title}</span>
        {step.finished && (
          <span className="ml-auto text-[11px] text-muted-foreground font-mono">
            {formatDuration(step.durationMs)}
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
      <CollapsibleContent className="border-t border-border/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap">
        {step.content}
      </CollapsibleContent>
    </Collapsible>
  );
}
