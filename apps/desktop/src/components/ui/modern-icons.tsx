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
  name,
  className,
}: {
  loopPlugin?: string;
  name?: string;
  className?: string;
}) {
  const key = `${loopPlugin ?? ""} ${name ?? ""}`.toLowerCase();
  if (key.includes("claude")) {
    // Anthropic Claude 官方星芒放射图标
    return (
      <svg viewBox="0 0 24 24" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <path
          d="M12 2.2v6.6M12 15.2v6.6M2.2 12h6.6M15.2 12h6.6M5.1 5.1l4.6 4.6M14.3 14.3l4.6 4.6M18.9 5.1l-4.6 4.6M9.7 14.3l-4.6 4.6"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (key.includes("codex") || key.includes("openai")) {
    // OpenAI 官方花瓣螺旋图标
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07Zm-9.02 12.61a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.79.79 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5Zm-9.66-4.13a4.47 4.47 0 0 1-.53-3.01l.14.09 4.78 2.75a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06l-4.84 2.79a4.5 4.5 0 0 1-6.14-1.64ZM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.86-5.84-3.37 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.68a.79.79 0 0 0-.4-.68Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66ZM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08-4.78 2.76a.79.79 0 0 0-.4.68v6.72Zm1.1-2.36 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z" />
      </svg>
    );
  }
  if (key.includes("gemini")) {
    // Google Gemini 官方四角星芒图标
    return (
      <svg viewBox="0 0 24 24" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <path
          d="M12 2C12 8.2 8.2 12 2 12C8.2 12 12 15.8 12 22C12 15.8 15.8 12 22 12C15.8 12 12 8.2 12 2Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  if (key.includes("opencode")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke="currentColor" strokeWidth="1.9" />
        <rect x="8.5" y="8.5" width="7" height="7" rx="1.6" fill="currentColor" />
      </svg>
    );
  }
  if (key.includes("cursor")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
        <path d="M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4L12 2.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M12 2.5V12L20.5 16.6M12 12L3.5 16.6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  // VibeOne 官方六边形双竖眼标识
  return (
    <svg viewBox="0 0 40 40" fill="none" className={cn("h-3.5 w-3.5 shrink-0", className)} aria-hidden="true">
      <path d="M17 3Q20 1 23 3L35 10Q37 11.5 37 14.5V25.5Q37 28.5 35 30L23 37Q20 39 17 37L5 30Q3 28.5 3 25.5V14.5Q3 11.5 5 10Z" stroke="currentColor" strokeWidth="2.8" />
      <rect x="13.5" y="15" width="3.8" height="10" rx="1.9" fill="currentColor" />
      <rect x="22.7" y="15" width="3.8" height="10" rx="1.9" fill="currentColor" />
    </svg>
  );
}
