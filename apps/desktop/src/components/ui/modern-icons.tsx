import { cn } from "@/lib/utils";

interface IconProps {
  className?: string;
}

/**
 * VibeOne v4 现代化双色调（Duotone）矢量图标系统
 * 统一 1.5px 清晰描边 + 柔和半透明分层填充，彻底替代生硬的系统 Emoji。
 */

export function FilesDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-5 w-5", className)} aria-hidden="true">
      <path
        d="M4.5 6.5C4.5 5.4 5.4 4.5 6.5 4.5H10.2L12.1 6.7H17.5C18.6 6.7 19.5 7.6 19.5 8.7V17.5C19.5 18.6 18.6 19.5 17.5 19.5H6.5C5.4 19.5 4.5 18.6 4.5 17.5V6.5Z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 12.2H15.5M8.5 15.2H12.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function GitDiffDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-5 w-5", className)} aria-hidden="true">
      <circle cx="7" cy="6.5" r="2.25" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="17" cy="6.5" r="2.25" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="7" cy="17.5" r="2.25" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M7 8.75V15.25M17 8.75C17 12.2 14.4 13.5 10.5 13.5H7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M15.2 16.5H19.2M17.2 14.5V18.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function TerminalDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-5 w-5", className)} aria-hidden="true">
      <rect
        x="3.5"
        y="4.5"
        width="17"
        height="15"
        rx="3.5"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M7.5 10L10.3 12.3L7.5 14.6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M12.5 14.6H16.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function BrowserDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-5 w-5", className)} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.5" />
      <ellipse cx="12" cy="12" rx="3.7" ry="8.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.2 9.4H19.8M4.2 14.6H19.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function AnnotateDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-4 w-4", className)} aria-hidden="true">
      <rect
        x="4"
        y="4"
        width="12"
        height="12"
        rx="3"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="2.5 2.5"
      />
      <path
        d="M13.5 13.5L19.5 15.8L16.6 16.9L15.5 19.8L13.5 13.5Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SkillsDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-4 w-4", className)} aria-hidden="true">
      <path
        d="M12 3.5L14.2 9.2L20 11.4L14.2 13.6L12 19.5L9.8 13.6L4 11.4L9.8 9.2L12 3.5Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function McpDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-4 w-4", className)} aria-hidden="true">
      <rect
        x="4.5"
        y="4.5"
        width="6.5"
        height="6.5"
        rx="2"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect
        x="13"
        y="13"
        width="6.5"
        height="6.5"
        rx="2"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M11 7.75H15.25C16.2 7.75 17 8.5 17 9.5V13M13 16.25H8.75C7.8 16.25 7 15.5 7 14.5V11"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MobileAppDuotoneIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-4 w-4", className)} aria-hidden="true">
      <rect
        x="7"
        y="3.5"
        width="10"
        height="17"
        rx="2.6"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M10.5 17.2H13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function EngineMarkIcon({
  loopPlugin,
  className,
}: {
  loopPlugin?: string;
  className?: string;
}) {
  const isClaude = loopPlugin?.includes("claude");
  const isCodex = loopPlugin?.includes("codex") || loopPlugin?.includes("acp");
  if (isClaude) {
    return (
      <svg viewBox="0 0 18 18" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <path
          d="M9 2.5L14.5 15H11.9L10.7 12.1H7.3L6.1 15H3.5L9 2.5ZM9 6.3L7.9 9.8H10.1L9 6.3Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  if (isCodex) {
    return (
      <svg viewBox="0 0 18 18" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <circle cx="9" cy="9" r="6.2" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3.2 2" />
        <circle cx="9" cy="9" r="2.3" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 18 18" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
      <rect x="3" y="3" width="12" height="12" rx="4" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="7" cy="9" r="1.2" fill="currentColor" />
      <circle cx="11" cy="9" r="1.2" fill="currentColor" />
    </svg>
  );
}
