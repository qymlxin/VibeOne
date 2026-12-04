import { cn } from "@/lib/utils";

export function SessionAvatar({
  label,
  color = "#2563eb",
  shape = "circle",
  size = "sm",
  className,
}: {
  label: string;
  color?: string;
  shape?: string;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const short = (label || "V").trim().slice(0, 1).toUpperCase();
  const dim =
    size === "xs"
      ? "h-5 w-5 text-[10px]"
      : size === "md"
        ? "h-8 w-8 text-xs"
        : "h-6 w-6 text-[11px]";

  const shapeClass =
    shape === "square"
      ? "rounded-md"
      : shape === "diamond"
        ? "rounded-md rotate-45"
        : shape === "hex"
          ? "rounded-lg"
          : "rounded-full";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold text-white shadow-xs",
        dim,
        shapeClass,
        className
      )}
      style={{ backgroundColor: color || "#2563eb" }}
      aria-hidden="true"
    >
      <span className={shape === "diamond" ? "-rotate-45" : ""}>{short}</span>
    </span>
  );
}
