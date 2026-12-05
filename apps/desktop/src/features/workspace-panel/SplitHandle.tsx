import { useEffect, useRef } from "react";

/**
 * 原生级零重渲染分隔条：
 * - 拖动期间直接修改相邻右侧面板 DOM 宽度（0 次 React 重渲染、0 次 Tauri IPC），在 macOS WKWebView 上保持 120fps 丝滑跟手；
 * - 通过 `html[data-panel-resizing="true"]` 彻底锁定全局 `user-select: none` 与 `col-resize` 光标，杜绝误选中间对话文本；
 * - 松手瞬间再同步一次最终宽度给 React 状态，并通知终端与原生 Webview 完成重排。
 */
export function SplitHandle({
  width,
  min = 320,
  max = 820,
  side = "right",
  onResize,
}: {
  width: number;
  min?: number;
  max?: number;
  side?: "left" | "right";
  onResize: (nextWidth: number) => void;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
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
      onResize(active.currentWidth);
    } else if (active.panelEl) {
      active.panelEl.style.width = `${active.startWidth}px`;
    }
  };

  useEffect(() => () => finishDrag(false), []);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "拖拽调节左侧边栏宽度" : "拖拽调节工作区面板宽度"}
      tabIndex={0}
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
        const clamped = Math.round(Math.max(min, Math.min(max, raw)));
        if (clamped === active.currentWidth) return;
        active.currentWidth = clamped;
        if (active.panelEl) {
          active.panelEl.style.width = `${clamped}px`;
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
      className="group relative flex w-2 shrink-0 cursor-col-resize select-none items-center justify-center bg-transparent"
    >
      <span className="h-10 w-0.5 rounded-full bg-transparent transition-colors group-hover:bg-foreground/25 group-active:bg-foreground/45" />
    </div>
  );
}
