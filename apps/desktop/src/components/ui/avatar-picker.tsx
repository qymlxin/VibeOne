import { useState } from "react";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { AVATAR_COLORS, AVATAR_SHAPES } from "@/lib/appearance";
import { cn } from "@/lib/utils";

/**
 * 1:1 复刻原版 `.new-avatar-setting` / `.space-avatar-editor` 拟人头像编辑器：
 * - 左侧 52px 大号动态双眸头像实时预览；
 * - 右侧极简「颜色 | 形状」Tab 切换，克制安静、呼吸感充足。
 */
export function AvatarPicker({
  label,
  color,
  shape,
  onColorChange,
  onShapeChange,
  title = "成员图标",
  className,
}: {
  label: string;
  color: string;
  shape: string;
  onColorChange: (color: string) => void;
  onShapeChange: (shape: string) => void;
  title?: string;
  className?: string;
}) {
  const [tab, setTab] = useState<"color" | "shape">("color");

  return (
    <div className={cn("flex items-center gap-4", className)}>
      <SessionAvatar
        label={label || "Agent"}
        color={color}
        shape={shape}
        size="lg"
        animated
        className="!h-[52px] !w-[52px]"
      />
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex items-center gap-1">
          <span className="mr-auto text-[11px] text-muted-foreground">
            {title}
          </span>
          <button
            type="button"
            aria-pressed={tab === "color"}
            onClick={() => setTab("color")}
            className={cn(
              "rounded-[6px] px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer",
              tab === "color"
                ? "bg-accent text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            颜色
          </button>
          <button
            type="button"
            aria-pressed={tab === "shape"}
            onClick={() => setTab("shape")}
            className={cn(
              "rounded-[6px] px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer",
              tab === "shape"
                ? "bg-accent text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            形状
          </button>
        </div>

        {tab === "color" ? (
          <div className="flex min-h-[30px] flex-wrap items-center gap-1">
            {AVATAR_COLORS.map((c) => {
              const active = color === c;
              return (
                <button
                  key={c}
                  type="button"
                  aria-label={`选择颜色 ${c}`}
                  aria-pressed={active}
                  onClick={() => onColorChange(c)}
                  className={cn(
                    "grid h-6 w-6 place-items-center rounded-full border transition-colors cursor-pointer",
                    active
                      ? "border-foreground"
                      : "border-transparent hover:border-border"
                  )}
                >
                  <span
                    className="h-4 w-4 rounded-full border border-black/15 dark:border-white/20"
                    style={{ backgroundColor: c }}
                  />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex min-h-[30px] flex-wrap items-center gap-1">
            {AVATAR_SHAPES.map((s) => {
              const active = shape === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  title={s.label}
                  aria-label={s.label}
                  aria-pressed={active}
                  onClick={() => onShapeChange(s.id)}
                  className={cn(
                    "grid h-[29px] w-[30px] place-items-center rounded-[6px] border transition-colors cursor-pointer",
                    active
                      ? "border-border bg-accent"
                      : "border-transparent hover:bg-accent/60"
                  )}
                >
                  <SessionAvatar
                    label={s.label}
                    color={color}
                    shape={s.id}
                    size="xs"
                    animated={false}
                    className="!h-[22px] !w-[22px]"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
