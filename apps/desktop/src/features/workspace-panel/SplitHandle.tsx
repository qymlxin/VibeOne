import { useEffect, useRef } from "react";

/**
 * 经典 Editorial Cobalt 零重渲染分隔条：
 * - 拖动期间直接修改相邻面板 DOM 宽度（0 次 React 重渲染），保持 120fps 丝滑跟手；
 * - 还原重构前手势：向内拖过最小宽度一半自动收起；双击把手快速切换展开/收起；
 * - 视觉克制：1px 极细分割线 + 5px 宽命中热区，悬停/拖拽时泛出钴蓝指示线。
 */
export function SplitHandle({
  width,
  min = 200,
  max = 820,
  side = "right",
  collapsed = false,
  onResize,
  onCollapse,
  onExpand,
}: {
  width: number;
  min?: number;
  max?: number;
  side?: "left" | "right";
  collapsed?: boolean;
  onResize: (nextWidth: number) => void;
  onCollapse?: () => void;
  onExpand?: () => void;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    rawWidth: number;
    currentWidth: number;
    panelEl: HTMLElement | null;
  } | null>(null);

  const finishDrag = (commit: boolean) => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    delete document.documentElement.dataset.panelResizing;
    window.dispatchEvent(
      new CustomEvent("vibeone:panel-resize", { detail: { active: false } })
    );

    if (commit) {
      // 向内拖过最小宽度 55% 时自动折叠
      if (onCollapse && active.rawWidth < min * 0.55) {
        if (active.panelEl) {
          active.panelEl.style.width = `${active.startWidth}px`;
        }
        onCollapse();
      } else {
        onResize(active.currentWidth);
      }
    } else if (active.panelEl) {
      active.panelEl.style.width = `${active.startWidth}px`;
    }
  };

  useEffect(() => () => finishDrag(false), []);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "拖拽调节左侧会话栏宽度" : "拖拽调节右侧工作区宽度"}
      title="拖动调整宽度；向内拖过一半自动收起；双击切换"
      tabIndex={0}
      onDoubleClick={() => {
        if (collapsed) {
          onExpand?.();
        } else {
          onCollapse?.();
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        window.getSelection()?.removeAllRanges();

        const handleEl = e.currentTarget;
        const panelEl = (
          side === "left"
            ? handleEl.previousElementSibling
            : handleEl.nextElementSibling
        ) as HTMLElement | null;
        const measuredWidth = panelEl
          ? Math.round(panelEl.getBoundingClientRect().width)
          : width;

        dragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startWidth: measuredWidth,
          rawWidth: measuredWidth,
          currentWidth: measuredWidth,
          panelEl,
        };

        document.documentElement.dataset.panelResizing = "true";
        window.dispatchEvent(
          new CustomEvent("vibeone:panel-resize", { detail: { active: true } })
        );

        try {
          handleEl.setPointerCapture(e.pointerId);
        } catch {
          // 忽略不支持 pointer capture 的环境
        }
      }}
      onPointerMove={(e) => {
        const active = dragRef.current;
        if (!active || e.pointerId !== active.pointerId) return;
        e.preventDefault();
        const delta =
          side === "left" ? e.clientX - active.startX : active.startX - e.clientX;
        const raw = active.startWidth + delta;
        active.rawWidth = raw;
        const clamped = Math.round(Math.max(min, Math.min(max, raw)));
        if (clamped !== active.currentWidth) {
          active.currentWidth = clamped;
          if (active.panelEl) {
            active.panelEl.style.width = `${clamped}px`;
          }
        }
      }}
      onPointerUp={(e) => {
        const active = dragRef.current;
        if (!active || e.pointerId !== active.pointerId) return;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // 忽略已释放
        }
        finishDrag(true);
      }}
      onPointerCancel={() => finishDrag(false)}
      onLostPointerCapture={() => finishDrag(true)}
      onKeyDown={(e) => {
        if (side === "left") {
          if (e.key === "ArrowRight") onResize(Math.min(max, width + 24));
          if (e.key === "ArrowLeft") onResize(Math.max(min, width - 24));
        } else {
          if (e.key === "ArrowLeft") onResize(Math.min(max, width + 24));
          if (e.key === "ArrowRight") onResize(Math.max(min, width - 24));
        }
      }}
      className="group relative z-10 w-[5px] -mx-[2px] shrink-0 cursor-col-resize select-none"
    >
      <div className="mx-auto h-full w-px bg-border transition-all group-hover:w-[2px] group-hover:bg-primary/70 group-active:w-[2px] group-active:bg-primary" />
    </div>
  );
}
