import { useEffect, useRef, useState } from "react";
import { Crown, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 1:1 还原原版 VibeOne 动态拟人 Agent 图标（双竖眼 + 6 种几何形态 + 眨眼/打招呼微动效）：
 * - `variant="agent"`（默认）：带预设身份的 Agent（含 Master 指挥官），呈现双竖眼灵动拟人形态，Master 带皇冠角标；
 * - `variant="direct"`：普通闲聊单聊，呈现柔和轻盈的气泡标识，一眼区分「单聊」与「带预设的 Agent」。
 */
export function SessionAvatar({
  label,
  color = "#3564f5",
  shape = "circle",
  size = "sm",
  variant = "agent",
  animated = true,
  isMaster = false,
  className,
}: {
  label: string;
  color?: string;
  shape?: string;
  size?: "xs" | "sm" | "md" | "lg";
  variant?: "agent" | "direct";
  animated?: boolean;
  isMaster?: boolean;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!animated || variant === "direct" || typeof IntersectionObserver === "undefined") {
      return;
    }
    const el = svgRef.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [animated, variant]);

  const dim =
    size === "xs"
      ? "h-5 w-5"
      : size === "md"
        ? "h-8 w-8"
        : size === "lg"
          ? "h-11 w-11"
          : "h-6 w-6";

  // 普通单聊（闲聊模式）：柔和气泡徽标，清晰区别于有预设的 Agent
  if (variant === "direct") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground shadow-2xs",
          dim,
          className
        )}
        title={`单聊 · ${label}`}
        aria-hidden="true"
      >
        <MessageCircle
          className={
            size === "xs"
              ? "h-3 w-3"
              : size === "md"
                ? "h-4 w-4"
                : size === "lg"
                  ? "h-5 w-5"
                  : "h-3.5 w-3.5"
          }
        />
      </span>
    );
  }

  const normalizedShape = shape === "hex" ? "hexagon" : shape;

  return (
    <span
      className={cn(
        "agent-avatar-root relative inline-flex shrink-0 items-center justify-center",
        dim,
        className
      )}
      aria-hidden="true"
      title={isMaster ? `Master 指挥官 · ${label}` : label}
    >
      <svg
        ref={svgRef}
        viewBox="0 0 40 40"
        className={cn(
          "h-full w-full overflow-visible",
          animated && visible && "agent-avatar-animated"
        )}
      >
        <g className="agent-avatar-body" fill={color || "#3564f5"}>
          {normalizedShape === "square" ? (
            <rect x="3" y="3" width="34" height="34" rx="11" />
          ) : normalizedShape === "diamond" ? (
            <rect
              x="6"
              y="6"
              width="28"
              height="28"
              rx="8"
              transform="rotate(45 20 20)"
            />
          ) : normalizedShape === "hexagon" ? (
            <path d="M17 2Q20 0 23 2L35 9Q38 11 38 14V26Q38 29 35 31L23 38Q20 40 17 38L5 31Q2 29 2 26V14Q2 11 5 9Z" />
          ) : normalizedShape === "capsule" ? (
            <rect x="1" y="7" width="38" height="26" rx="13" />
          ) : normalizedShape === "triangle" ? (
            <path d="M15 5Q20 -2 25 5L38 29Q42 37 33 37H7Q-2 37 2 29Z" />
          ) : (
            <circle cx="20" cy="20" r="18" />
          )}
        </g>
        <g className="agent-avatar-eyes" fill="#ffffff">
          <rect x="13" y="14" width="4" height="11" rx="2" />
          <rect x="23" y="14" width="4" height="11" rx="2" />
        </g>
      </svg>

      {isMaster && (
        <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs ring-1 ring-background">
          <Crown className="h-2.5 w-2.5" />
        </span>
      )}
    </span>
  );
}
