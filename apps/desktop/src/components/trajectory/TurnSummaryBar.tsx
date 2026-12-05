import { useState } from "react";
import { Check, Clock, Copy, Cpu, FileDiff, Wrench } from "lucide-react";
import { formatDuration } from "@/lib/utils";
import type { UsageStats, WorkspaceGitDiffEntry } from "@/lib/types";

export function TurnSummaryBar({
  usage,
  assistantMessage,
  changedFiles = [],
  onViewTurnChanges,
}: {
  usage?: UsageStats | null;
  assistantMessage?: string | null;
  changedFiles?: WorkspaceGitDiffEntry[];
  onViewTurnChanges?: () => void;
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
      <div className="flex flex-wrap items-center gap-3">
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
        {changedFiles.length > 0 && onViewTurnChanges && (
          <button
            type="button"
            onClick={onViewTurnChanges}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background-subtle px-2 py-0.5 text-foreground hover:border-primary/60 cursor-pointer"
          >
            <FileDiff className="h-3 w-3 text-primary" />
            查看本轮变更 ({changedFiles.length})
          </button>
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
