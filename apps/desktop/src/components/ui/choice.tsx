import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Folder, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ChoiceOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

/**
 * 1:1 复刻原版 Editorial Cobalt 极简自定义选择器（替代浏览器原生 select）：
 * - 平时透明无噪点，悬停/展开浮现柔和底色与 1px 细边框；
 * - 弹出面板带柔和投影、主副双行信息、选中对勾与键盘方向键/Esc 导航。
 */
export function Choice({
  label,
  value,
  options,
  onChange,
  icon: Icon = Folder,
  placeholder = "请选择",
  up = false,
  disabled = false,
  bordered = false,
  mono = false,
  className,
}: {
  label: string;
  value: string;
  options: ChoiceOption[];
  onChange: (value: string) => void;
  icon?: LucideIcon;
  placeholder?: string;
  up?: boolean;
  disabled?: boolean;
  bordered?: boolean;
  mono?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listId = useId();

  const current = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div
      ref={rootRef}
      className={cn("relative min-w-0", className)}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          const items = [
            ...(rootRef.current?.querySelectorAll<HTMLElement>(
              "[role=option]:not(:disabled)"
            ) ?? []),
          ];
          if (items.length === 0) return;
          const idx = items.indexOf(document.activeElement as HTMLElement);
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? items.length - 1
                : (idx + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                  items.length;
          items[next]?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex w-full min-w-0 items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
          bordered
            ? "border border-border bg-background hover:bg-accent/60"
            : "border border-transparent hover:border-border/80 hover:bg-accent/70",
          open && "border-border bg-accent/80"
        )}
      >
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
          <strong
            className={cn(
              "truncate text-[13px] font-medium text-foreground",
              mono && "font-mono text-[12px]"
            )}
          >
            {current?.label ?? placeholder}
          </strong>
          {current?.description && (
            <small
              title={current.description}
              className="truncate text-[10.5px] font-normal text-muted-foreground"
            >
              {current.description}
            </small>
          )}
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className={cn(
            "absolute left-0 right-0 z-50 max-h-[220px] overflow-y-auto rounded-[11px] border border-border bg-[var(--sidebar)] p-1 shadow-[0_12px_36px_rgba(0,0,0,0.22)]",
            up ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"
          )}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={opt.disabled}
                onClick={() => {
                  onChange(opt.value);
                  close();
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed",
                  selected
                    ? "bg-[var(--selected)] text-foreground"
                    : "text-foreground/90 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                )}
              >
                <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
                  <strong
                    className={cn(
                      "truncate text-[12.5px] font-medium",
                      mono && "font-mono text-[12px]"
                    )}
                  >
                    {opt.label}
                  </strong>
                  {opt.description && (
                    <small className="truncate text-[10.5px] font-normal text-muted-foreground">
                      {opt.description}
                    </small>
                  )}
                </span>
                {selected && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
