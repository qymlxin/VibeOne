import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export interface CodexHoverCardContent {
  headIcon?: ReactNode;
  title: string;
  badgeText?: string;
  badgeClassName?: string;
  metaIcon?: ReactNode;
  metaText: string;
  detailIcon?: ReactNode;
  detailText?: string;
  /** 可选富信息区（如群成员列表、所属群组、模型与目录信息） */
  bodyNode?: ReactNode;
  actionIcon?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Codex 风格分割线详情浮卡（全区域延迟悬停触发）：
 * - 鼠标停留 `delayMs` 后柔和浮现（快速划过不闪烁误触）；
 * - 支持将鼠标移入浮卡点击操作，自动做视口边界防溢出；
 * - 通过 Portal 挂载至 `document.body`，绝不被滚动容器裁切。
 */
export function CodexHoverCard({
  content,
  placement = "right",
  delayMs = 420,
  className,
  children,
}: {
  content: CodexHoverCardContent;
  placement?: "right" | "bottom";
  delayMs?: number;
  className?: string;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: -9999,
    top: -9999,
  });

  const clearTimers = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const computePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cardW = 276;
    const cardH = 228;
    let left: number;
    let top: number;
    if (placement === "right") {
      left = rect.right + 10;
      if (left + cardW > window.innerWidth - 12) {
        left = Math.max(12, rect.left - cardW - 10);
      }
      top = Math.min(rect.top - 4, window.innerHeight - cardH - 16);
      top = Math.max(46, top);
    } else {
      left = Math.min(rect.left + 12, window.innerWidth - cardW - 16);
      left = Math.max(12, left);
      top = rect.bottom + 8;
      if (top + cardH > window.innerHeight - 16) {
        top = Math.max(46, rect.top - cardH - 8);
      }
    }
    setPos({ left, top });
  }, [placement]);

  const handleEnterTrigger = () => {
    clearTimers();
    openTimer.current = window.setTimeout(() => {
      computePosition();
      setOpen(true);
    }, delayMs);
  };

  const handleLeave = () => {
    clearTimers();
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
    }, 180);
  };

  const handleEnterCard = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  return (
    <div
      ref={triggerRef}
      onMouseEnter={handleEnterTrigger}
      onMouseLeave={handleLeave}
      onContextMenu={() => {
        clearTimers();
        setOpen(false);
      }}
      onClick={() => {
        clearTimers();
        setOpen(false);
      }}
      className={className}
    >
      {children}
      {open &&
        createPortal(
          <div
            onMouseEnter={handleEnterCard}
            onMouseLeave={handleLeave}
            style={{ left: pos.left, top: pos.top }}
            className="fixed z-[130] w-[276px] overflow-hidden rounded-[14px] border border-border-strong bg-popover text-foreground shadow-[var(--popover-shadow)] animate-in fade-in-0 zoom-in-95 duration-150"
          >
            <div className="border-b border-border/70 py-1.5">
              <div className="flex items-center gap-2 px-3.5 py-1.5 text-[12.5px] font-semibold">
                {content.headIcon && (
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground">
                    {content.headIcon}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{content.title}</span>
                {content.badgeText && (
                  <span
                    className={
                      content.badgeClassName ??
                      "shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    }
                  >
                    {content.badgeText}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 px-3.5 py-1 text-[11.5px] text-muted-foreground">
                {content.metaIcon && (
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                    {content.metaIcon}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{content.metaText}</span>
              </div>
            </div>

            {content.bodyNode && (
              <div className="border-b border-border/70 px-3.5 py-2.5 text-[11.5px] last:border-b-0">
                {content.bodyNode}
              </div>
            )}

            {content.detailText && (
              <div className="border-b border-border/70 py-1.5 last:border-b-0">
                <div className="flex items-start gap-2.5 px-3.5 py-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
                  {content.detailIcon && (
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center">
                      {content.detailIcon}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 break-words">{content.detailText}</span>
                </div>
              </div>
            )}

            {content.actionLabel && content.onAction && (
              <div className="py-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    content.onAction?.();
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  {content.actionIcon && (
                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground">
                      {content.actionIcon}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{content.actionLabel}</span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
