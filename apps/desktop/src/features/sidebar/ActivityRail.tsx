import {
  Home,
  LayoutGrid,
  MessageSquare,
  Moon,
  Plug,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/types";

export type RailSection =
  | "global_home"
  | "project_overview"
  | "project_im"
  | "settings";

export type RailHoverScope =
  | { kind: "global" }
  | { kind: "project"; projectId: string };

interface ActivityRailProps {
  projects: Project[];
  activeProject: Project | null;
  section: RailSection;
  pendingCount: number;
  pluginCount: number;
  effectiveTheme: "light" | "dark";
  onOpenGlobalHome: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenProjectOverview: () => void;
  onOpenProjectIm: () => void;
  onOpenNewProject: () => void;
  onToggleTheme: () => void;
  onOpenSettings: (page?: string) => void;
  onHoverScope?: (scope: RailHoverScope) => void;
  onLeaveRail?: () => void;
}

/**
 * 最左侧 48px 极简纯色导航轨（对标已批准的 v5 原型）：
 * - 去掉难懂的项目首字母方块（项目切换统一归口顶部居中切换器）；
 * - 顶部：首页 / 项目总览 / 对话与协作（悬停图标支持收起态 Codex 浮出圆角侧边栏）；
 * - 底部：明暗主题、插件中心、系统设置。
 */
export function ActivityRail({
  activeProject,
  section,
  pendingCount,
  pluginCount,
  effectiveTheme,
  onOpenGlobalHome,
  onOpenProjectOverview,
  onOpenProjectIm,
  onToggleTheme,
  onOpenSettings,
  onHoverScope,
  onLeaveRail,
}: ActivityRailProps) {
  const railButton = (
    active: boolean,
    label: string,
    onClick: () => void,
    children: React.ReactNode,
    badge?: number,
    onHover?: () => void
  ) => (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={onHover}
      title={label}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex h-8 w-8 items-center justify-center rounded-xl transition-all cursor-pointer",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      )}
    >
      {active && (
        <span
          className="absolute -left-[8px] top-1.5 bottom-1.5 w-[2.5px] rounded-r-full bg-foreground"
          aria-hidden="true"
        />
      )}
      {children}
      {badge && badge > 0 ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-foreground px-1 text-[9.5px] font-semibold text-background ring-2 ring-[var(--rail-bg)]">
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </button>
  );

  return (
    <nav
      aria-label="主空间导航"
      onMouseLeave={onLeaveRail}
      className="relative z-30 flex h-full w-[48px] shrink-0 flex-col items-center justify-between border-r border-border bg-[var(--rail-bg)] py-2.5 select-none"
    >
      {/* 顶部：清晰纯粹的三项导航 */}
      <div className="flex flex-col items-center gap-1.5">
        {railButton(
          section === "global_home",
          "首页（全部项目）",
          onOpenGlobalHome,
          <Home className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          undefined,
          () => onHoverScope?.({ kind: "global" })
        )}

        {activeProject && (
          <>
            <div className="my-1 h-px w-6 bg-border" />

            {railButton(
              section === "project_overview",
              "项目总览",
              onOpenProjectOverview,
              <LayoutGrid className="h-[17px] w-[17px]" strokeWidth={1.75} />,
              undefined,
              () => onHoverScope?.({ kind: "project", projectId: activeProject.id })
            )}

            {railButton(
              section === "project_im",
              "对话与协作",
              onOpenProjectIm,
              <MessageSquare className="h-[17px] w-[17px]" strokeWidth={1.75} />,
              pendingCount,
              () => onHoverScope?.({ kind: "project", projectId: activeProject.id })
            )}
          </>
        )}
      </div>

      {/* 底部：主题切换、插件中心、系统设置 */}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleTheme}
          title={effectiveTheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
          aria-label="切换明暗主题"
          className="flex h-8 w-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          {effectiveTheme === "dark" ? (
            <Sun className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Moon className="h-4 w-4" strokeWidth={1.75} />
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("plugins")}
          title={`插件中心（已启用 ${pluginCount} 个）`}
          aria-label="插件中心"
          className="flex h-8 w-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Plug className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("general")}
          title="系统设置"
          aria-label="系统设置"
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer",
            section === "settings"
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          )}
        >
          <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>
    </nav>
  );
}
