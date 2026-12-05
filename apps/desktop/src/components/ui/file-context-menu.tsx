import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Code2, Copy, ExternalLink, Eye, FolderOpen } from "lucide-react";
import { openExternalUrl, revealInFolder } from "@/lib/native";

export interface FileContextMenuState {
  x: number;
  y: number;
  filePath: string;
  absolutePath?: string;
}

/**
 * 统一文件右键菜单（对话链接 / 文件读取胶囊 / 文件树通用）：
 * - 左键默认应用内预览；
 * - 右键支持：应用内预览 / 应用内查看源码 / 系统默认应用打开 / 在访达中显示 / 复制路径。
 */
export function FileContextMenu({
  menu,
  onClose,
  onOpenInApp,
}: {
  menu: FileContextMenuState | null;
  onClose: () => void;
  onOpenInApp?: (filePath: string, mode: "preview" | "source") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onScroll = () => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menu, onClose]);

  if (!menu || typeof document === "undefined") return null;

  const targetSystemPath = menu.absolutePath || menu.filePath;
  const menuW = 204;
  const menuH = 192;
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - menuW - 8));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - menuH - 8));

  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={{ left, top }}
      className="fixed z-50 w-[196px] rounded-xl border border-border-strong bg-popover p-1 text-xs text-foreground shadow-[var(--popover-shadow)]"
    >
      <div className="truncate border-b border-border px-2 py-1 text-[10.5px] font-mono text-muted-foreground">
        {menu.filePath.split("/").pop() || menu.filePath}
      </div>

      {onOpenInApp && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenInApp(menu.filePath, "preview");
              onClose();
            }}
            className="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>应用内打开预览</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenInApp(menu.filePath, "source");
              onClose();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
          >
            <Code2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span>应用内查看源码</span>
          </button>
          <div className="my-1 h-px bg-border" />
        </>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void openExternalUrl(targetSystemPath);
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
      >
        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span>使用其他应用打开</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void revealInFolder(targetSystemPath);
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
      >
        <FolderOpen className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span>在访达中显示</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void navigator.clipboard?.writeText(targetSystemPath).catch(() => {});
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
      >
        <Copy className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span>复制文件路径</span>
      </button>
    </div>,
    document.body
  );
}
