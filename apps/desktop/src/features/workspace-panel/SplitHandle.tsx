import { useRef } from "react";

export function SplitHandle({
  width,
  min = 300,
  max = 720,
  onResize,
}: {
  width: number;
  min?: number;
  max?: number;
  onResize: (nextWidth: number) => void;
}) {
  const dragging = useRef(false);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="拖拽调节工作区面板宽度"
      tabIndex={0}
      onPointerDown={(e) => {
        dragging.current = true;
        const startX = e.clientX;
        const startWidth = width;
        const target = e.currentTarget;
        target.setPointerCapture(e.pointerId);

        const onMove = (ev: PointerEvent) => {
          if (!dragging.current) return;
          const delta = startX - ev.clientX;
          onResize(Math.max(min, Math.min(max, startWidth + delta)));
        };
        const onUp = () => {
          dragging.current = false;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") onResize(Math.min(max, width + 24));
        if (e.key === "ArrowRight") onResize(Math.max(min, width - 24));
      }}
      className="w-1.5 shrink-0 cursor-col-resize bg-border/60 hover:bg-primary/60 transition-colors"
    />
  );
}
