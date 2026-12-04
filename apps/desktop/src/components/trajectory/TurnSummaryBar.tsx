import { useState } from "react";
import { Check, Clock, Copy, Cpu, Wrench } from "lucide-react";
import { formatDuration } from "@/lib/utils";
import type { UsageStats } from "@/lib/types";

export function TurnSummaryBar({
  usage,
  assistantMessage,
}: {
  usage?: UsageStats | null;
  assistantMessage?: string | null;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!assistantMessage) return;
    await navigator.clipboard?.writeText(assistantMessage).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!usage && !assistantMessage) return null;

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
      <div className="flex items-center gap-3">
        {usage && (
          <>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              耗时 {formatDuration(usage.durationMs)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Wrench className="h-3 w-3" />
              工具调用 {usage.toolCalls} 次
            </span>
            {usage.inputTokens + usage.outputTokens > 0 && (
              <span className="inline-flex items-center gap-1">
                <Cpu className="h-3 w-3" />
                {usage.inputTokens + usage.outputTokens} tokens
              </span>
            )}
          </>
        )}
      </div>

      {assistantMessage && (
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 hover:bg-surface-elevated hover:text-foreground cursor-pointer transition-colors"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-500" />
              已复制
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              复制回复
            </>
          )}
        </button>
      )}
    </div>
  );
}
