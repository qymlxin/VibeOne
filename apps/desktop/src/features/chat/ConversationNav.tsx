import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Turn } from "@/lib/types";

function excerpt(text: string | null | undefined, max = 140): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * 重构前经典的左侧对话阅读刻度尺（Reading Rail）：
 * - 当会话 ≥ 2 轮时，在对话区最左侧悬浮一列极细短横线；
 * - 鼠标移上时以鱼眼波浪平滑拉长刻度并浮出该轮问答预览，点击直达对应轮次。
 */
export function ConversationNav({
  turns,
  activeTurnId,
  onJump,
}: {
  turns: Turn[];
  activeTurnId: string | null;
  onJump: (index: number) => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (turns.length < 2) return null;

  const hoveredTurn = hoverIdx !== null ? turns[hoverIdx] : null;
  const hoveredReply = hoveredTurn
    ? hoveredTurn.assistantMessage ||
      hoveredTurn.steps
        .filter(
          (s): s is Extract<typeof s, { kind: "assistant_message" }> =>
            s.kind === "assistant_message"
        )
        .map((s) => s.content)
        .join(" ")
    : "";

  return (
    <nav
      aria-label="对话导航刻度尺"
      onMouseLeave={() => setHoverIdx(null)}
      className="pointer-events-auto absolute left-1.5 top-1/2 z-20 -translate-y-1/2 hidden sm:flex items-center"
    >
      <div className="flex max-h-[55vh] flex-col overflow-y-auto py-1 [scrollbar-width:none]">
        {turns.map((turn, idx) => {
          const isCurrent = activeTurnId === turn.id;
          const dist = hoverIdx === null ? 99 : Math.abs(idx - hoverIdx);
          const barWidth = hoverIdx === null ? (isCurrent ? 14 : 8) : Math.max(8, 28 - dist * 6);

          return (
            <button
              key={turn.id}
              type="button"
              onMouseEnter={() => setHoverIdx(idx)}
              onFocus={() => setHoverIdx(idx)}
              onClick={() => {
                onJump(idx);
                setHoverIdx(null);
              }}
              aria-label={`跳转到第 ${idx + 1} 轮：${excerpt(turn.userMessage, 40)}`}
              aria-current={isCurrent ? "location" : undefined}
              className="group flex h-4 w-8 shrink-0 items-center justify-start px-0.5 cursor-pointer"
            >
              <span
                style={{ width: barWidth }}
                className={cn(
                  "block h-[2px] rounded-full transition-all duration-150",
                  isCurrent || hoverIdx === idx
                    ? "bg-primary"
                    : "bg-muted-foreground/35 group-hover:bg-foreground/75"
                )}
              />
            </button>
          );
        })}
      </div>

      {hoveredTurn && hoverIdx !== null && (
        <div
          role="tooltip"
          className="pointer-events-none absolute left-9 w-64 rounded-xl border border-border bg-surface p-2.5 shadow-xl"
        >
          <div className="text-[10.5px] font-medium text-muted-foreground mb-0.5">
            第 {hoverIdx + 1} 轮
          </div>
          <div className="line-clamp-2 text-xs font-semibold text-foreground">
            {excerpt(hoveredTurn.userMessage, 100) || "无文本输入"}
          </div>
          <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
            {excerpt(hoveredReply, 120) || "点击跳转查看本轮执行过程"}
          </p>
        </div>
      )}
    </nav>
  );
}
