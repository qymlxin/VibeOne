import {
  Home,
  Moon,
  Plug,
  Plus,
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
  onOpenProjectOverview?: () => void;
  onOpenProjectIm?: () => void;
  onOpenNewProject: () => void;
  onToggleTheme: () => void;
  onOpenSettings: (page?: string) => void;
  onHoverScope?: (scope: RailHoverScope) => void;
  onLeaveRail?: () => void;
}

function projectAbbr(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, "");
  return cleaned.slice(0, 2).toUpperCase() || "PR";
}

/**
 * 最左侧 48px 极简导航轨（对标已批准的 v9.2 原型）：
 * - 顶部只留「首页」+ 细分割线 + 各项目空间双字母缩写徽标 + 新建项目「+」；
 * - 彻底取消总览/协作双轨分裂，项目内总览与对话统一在侧栏与顶栏「总览」按钮无缝互切；
 * - 底部保留主题、插件与设置极简纯色图标。
 */
export function ActivityRail({
  projects,
  activeProject,
  section,
  pendingCount,
  pluginCount,
  effectiveTheme,
  onOpenGlobalHome,
  onSelectProject,
  onOpenNewProject,
  onToggleTheme,
  onOpenSettings,
  onHoverScope,
  onLeaveRail,
}: ActivityRailProps) {
  const inProject = section === "project_overview" || section === "project_im";

  return (
    <nav
      aria-label="主空间导航"
      onMouseLeave={onLeaveRail}
      className="relative z-30 flex h-full w-[48px] shrink-0 flex-col items-center justify-between border-r border-border bg-[var(--rail-bg)] py-2.5 select-none"
    >
      {/* 顶部：首页 + 各项目双字母缩写徽标 */}
      <div className="flex flex-col items-center gap-1.5 overflow-y-auto px-1">
        <button
          type="button"
          onClick={onOpenGlobalHome}
          onMouseEnter={() => onHoverScope?.({ kind: "global" })}
          title="首页（全局状态看板与全部项目）"
          aria-label="首页"
          aria-current={section === "global_home" ? "page" : undefined}
          className={cn(
            "relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--rail-bg)]",
            section === "global_home"
              ? "border-primary/45 bg-primary/[0.11] text-primary ring-2 ring-primary/20 dark:border-primary/55 dark:bg-primary/[0.18] dark:text-blue-300 dark:ring-primary/25 shadow-2xs"
              : "border-border/75 bg-foreground/[0.035] text-muted-foreground hover:border-border-strong hover:bg-foreground/[0.075] hover:text-foreground dark:bg-foreground/[0.055] dark:hover:bg-foreground/[0.1]"
          )}
        >
          {section === "global_home" && (
            <span
              className="absolute -left-[7px] top-2 bottom-2 w-[2.5px] rounded-r-full bg-primary"
              aria-hidden="true"
            />
          )}
          <Home className="h-[16px] w-[16px]" strokeWidth={1.85} />
          {pendingCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[9.5px] font-semibold text-primary-foreground ring-2 ring-[var(--rail-bg)]">
              {pendingCount > 9 ? "9+" : pendingCount}
            </span>
          )}
        </button>

        <div className="my-0.5 h-px w-5 shrink-0 bg-border-strong" />

        {projects.map((proj) => {
          const isCurrent = inProject && activeProject?.id === proj.id;
          return (
            <button
              key={proj.id}
              type="button"
              onClick={() => onSelectProject(proj.id)}
              onMouseEnter={() =>
                onHoverScope?.({ kind: "project", projectId: proj.id })
              }
              title={`进入项目空间：${proj.name}`}
              aria-label={`项目空间 ${proj.name}`}
              aria-current={isCurrent ? "page" : undefined}
              className={cn(
                "relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border text-[11px] font-bold tracking-wide transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--rail-bg)]",
                isCurrent
                  ? "border-primary/45 bg-primary/[0.11] text-primary ring-2 ring-primary/20 dark:border-primary/55 dark:bg-primary/[0.18] dark:text-blue-300 dark:ring-primary/25 shadow-2xs"
                  : "border-border/80 bg-foreground/[0.04] text-foreground/75 hover:border-border-strong hover:bg-foreground/[0.08] hover:text-foreground dark:bg-foreground/[0.06] dark:hover:bg-foreground/[0.11]"
              )}
            >
              {isCurrent && (
                <span
                  className="absolute -left-[7px] top-2 bottom-2 w-[2.5px] rounded-r-full bg-primary"
                  aria-hidden="true"
                />
              )}
              <span>{projectAbbr(proj.name)}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenNewProject}
          title="新建项目空间"
          aria-label="新建项目空间"
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border border-dashed border-border-strong/75 bg-transparent text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/45 cursor-pointer"
        >
          <Plus className="h-4 w-4" strokeWidth={1.85} />
        </button>
      </div>

      {/* 底部：主题切换、插件中心、系统设置 */}
      <div className="flex shrink-0 flex-col items-center gap-1.5 pt-2">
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
