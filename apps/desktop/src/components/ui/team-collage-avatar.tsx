import { Crown } from "lucide-react";
import type { SpaceAgent } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Agent 群组成员缩略图拼贴图标（2 宫格 / 3 成员 / 4 宫格 2x2）：
 * - 展示群内成员的标志色与双竖眼缩略图，一眼识别群组成员构成；
 * - 负责人（ownerAgentId）优先排在左上角并带金色高亮边框与微皇冠角标。
 */
export function TeamCollageAvatar({
  members,
  ownerAgentId,
  size = "md",
  className,
}: {
  members: SpaceAgent[];
  ownerAgentId?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  // 负责人优先排首位，最多渲染 4 个成员缩略图
  const sorted = [...members].sort((a, b) => {
    if (a.id === ownerAgentId) return -1;
    if (b.id === ownerAgentId) return 1;
    return 0;
  });
  const visible = sorted.slice(0, 4);

  const boxSize =
    size === "xs"
      ? "h-5 w-5 rounded-md p-[1.5px] gap-[1.5px]"
      : size === "sm"
        ? "h-7 w-7 rounded-lg p-[2px] gap-[2px]"
        : size === "lg"
          ? "h-11 w-11 rounded-2xl p-[3px] gap-[2.5px]"
          : "h-9 w-9 rounded-xl p-[2.5px] gap-[2px]";

  const renderMiniCell = (agent: SpaceAgent, idx: number, fullRow = false) => {
    const isOwner = agent.id === ownerAgentId;
    return (
      <span
        key={agent.id || idx}
        className={cn(
          "relative flex items-center justify-center overflow-hidden rounded-[4px]",
          fullRow && "col-span-2",
          isOwner && "ring-1 ring-amber-400/90"
        )}
        style={{ backgroundColor: agent.avatarColor || "#3564f5" }}
        title={`${agent.name}${isOwner ? " · 负责人" : ""}`}
      >
        <svg viewBox="0 0 24 24" className="h-[68%] w-[68%]" aria-hidden="true">
          <rect x="6.5" y="7" width="3.4" height="9.5" rx="1.7" fill="#ffffff" />
          <rect x="14.1" y="7" width="3.4" height="9.5" rx="1.7" fill="#ffffff" />
        </svg>
      </span>
    );
  };

  const count = visible.length;

  return (
    <span
      className={cn(
        "relative inline-grid shrink-0 border border-border/80 bg-[var(--collage-bg)] shadow-2xs",
        count <= 1 ? "grid-cols-1 grid-rows-1" : "grid-cols-2",
        count >= 3 && "grid-rows-2",
        boxSize,
        className
      )}
      aria-hidden="true"
    >
      {count === 0 ? (
        <span className="flex h-full w-full items-center justify-center rounded-[4px] bg-primary/15">
          <svg viewBox="0 0 24 24" className="h-3/4 w-3/4 text-primary" aria-hidden="true">
            <rect x="6.5" y="7" width="3.4" height="9.5" rx="1.7" fill="currentColor" />
            <rect x="14.1" y="7" width="3.4" height="9.5" rx="1.7" fill="currentColor" />
          </svg>
        </span>
      ) : count === 3 ? (
        <>
          {renderMiniCell(visible[0], 0, true)}
          {renderMiniCell(visible[1], 1)}
          {renderMiniCell(visible[2], 2)}
        </>
      ) : (
        visible.map((agent, idx) => renderMiniCell(agent, idx))
      )}

      {ownerAgentId && size !== "xs" && (
        <span
          className={cn(
            "absolute -right-1 -top-1 flex items-center justify-center rounded-full bg-amber-500 text-white shadow-xs ring-1 ring-background",
            size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5"
          )}
        >
          <Crown className={size === "sm" ? "h-2 w-2" : "h-2.5 w-2.5"} />
        </span>
      )}
    </span>
  );
}
