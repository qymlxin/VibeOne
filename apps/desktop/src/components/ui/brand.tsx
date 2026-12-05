import { cn } from "@/lib/utils";

/**
 * VibeOne 官方品牌标志（四条由长到短居中的圆角横杠，底条随主题强调色联动）
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      role="img"
      aria-label="VibeOne"
      className={cn("h-5 w-5 shrink-0 text-foreground", className)}
    >
      <rect x="2" y="10" width="96" height="14" rx="7" fill="currentColor" />
      <rect x="14" y="32" width="72" height="14" rx="7" fill="currentColor" />
      <rect x="26" y="54" width="48" height="14" rx="7" fill="currentColor" />
      <rect x="38" y="76" width="24" height="14" rx="7" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

/** VibeOne 完整品牌徽标 + 字标（VibeOne） */
export function Brand({
  className,
  markClassName,
}: {
  className?: string;
  markClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2 min-w-0", className)}>
      <BrandMark className={markClassName} />
      <strong className="truncate text-[14.5px] font-semibold tracking-tight text-foreground">
        <span>Vibe</span>
        <span className="text-primary">One</span>
      </strong>
    </span>
  );
}
