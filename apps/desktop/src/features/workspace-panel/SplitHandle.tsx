import { useRef, useState } from "react";

export function SplitHandle({
  width,
  min = 320,
  max = 820,
  onResize,
}: {
  width: number;
  min?: number;
  max?: number;
  onResize: (nextWidth: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const rafRef = useRef<number | null>(null);
  const latestWidthRef = useRef(width);

  return (
    <>
      {dragging && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-50 cursor-col-resize select-none"
        />
      )}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调节工作区面板宽度"
        tabIndex={0}
        onPointerDown={(e) => {
          // 阻止默认文本选中行为，避免拖动时误选中间对话内容
          e.preventDefault();
          window.getSelection()?.removeAllRanges();

          const startX = e.clientX;
          const startWidth = width;
          latestWidthRef.current = startWidth;
          setDragging(true);

          const prevUserSelect = document.body.style.userSelect;
          const prevWebkitUserSelect = document.body.style.webkitUserSelect;
          const prevCursor = document.body.style.cursor;
          document.body.style.userSelect = "none";
          document.body.style.webkitUserSelect = "none";
          document.body.style.cursor = "col-resize";

          window.dispatchEvent(
            new CustomEvent("vibeone:panel-resize", { detail: { active: true } })
          );

          const target = e.currentTarget;
          try {
            target.setPointerCapture(e.pointerId);
          } catch {
            // 忽略不支持指针捕获的环境
          }

          const flush = () => {
            rafRef.current = null;
            onResize(latestWidthRef.current);
          };

          const onMove = (ev: PointerEvent) => {
            ev.preventDefault();
            const delta = startX - ev.clientX;
            latestWidthRef.current = Math.max(min, Math.min(max, startWidth + delta));
            if (rafRef.current === null) {
              rafRef.current = requestAnimationFrame(flush);
            }
          };

          const cleanup = () => {
            if (rafRef.current !== null) {
              cancelAnimationFrame(rafRef.current);
              rafRef.current = null;
              onResize(latestWidthRef.current);
            }
            setDragging(false);
            document.body.style.userSelect = prevUserSelect;
            document.body.style.webkitUserSelect = prevWebkitUserSelect;
            document.body.style.cursor = prevCursor;
            window.dispatchEvent(
              new CustomEvent("vibeone:panel-resize", { detail: { active: false } })
            );
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", cleanup);
            window.removeEventListener("pointercancel", cleanup);
            window.removeEventListener("blur", cleanup);
          };

          window.addEventListener("pointermove", onMove, { passive: false });
          window.addEventListener("pointerup", cleanup);
          window.addEventListener("pointercancel", cleanup);
          window.addEventListener("blur", cleanup);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") onResize(Math.min(max, width + 24));
          if (e.key === "ArrowRight") onResize(Math.max(min, width - 24));
        }}
        className={`relative w-1.5 shrink-0 cursor-col-resize select-none transition-colors ${
          dragging ? "bg-primary" : "bg-border/60 hover:bg-primary/60"
        }`}
      />
    </>
  );
}
