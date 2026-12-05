import {
  Home,
  Moon,
  Plug,
  Plus,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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

/** Codex 风格黑底白字（暗色模式反白）圆润胶囊悬浮提示 */
function RailTooltip({
  label,
  sublabel,
  children,
}: {
  label: string;
  sublabel?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip delayDuration={180}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={10}
        className="z-[160] flex items-center gap-1.5 rounded-full border-0 bg-[#18191c] px-3 py-1.5 text-[12px] font-medium text-white shadow-lg dark:bg-[#f2f3f5] dark:text-[#111215]"
      >
        <span>{label}</span>
        {sublabel && (
          <span className="text-[11px] opacity-65 font-normal">{sublabel}</span>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * 最左侧 48px Codex 极简导航轨：
 * - 未选中无边框无底色、悬停浅灰圆角反馈、选中态为温润柔和浅灰圆角方块（首页选中实心图标 + 右上角小蓝点提醒）；
 * - 所有导航按钮均配有 Codex 同款高对比胶囊悬浮文字提示。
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

  const railBtnBase =
    "relative flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[11px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";
  const railBtnActive =
    "bg-foreground/[0.085] text-foreground dark:bg-foreground/[0.13]";
  const railBtnIdle =
    "text-muted-foreground hover:bg-foreground/[0.055] hover:text-foreground dark:hover:bg-foreground/[0.08]";

  return (
    <nav
      aria-label="主空间导航"
      onMouseLeave={onLeaveRail}
      className="relative z-30 flex h-full w-[52px] shrink-0 flex-col items-center justify-between border-r border-border bg-[var(--rail-bg)] py-2.5 select-none"
    >
      {/* 顶部：首页 + 各项目空间双字母缩写 + 新建项目 */}
      <div className="flex flex-col items-center gap-1.5 overflow-y-auto px-1">
        <RailTooltip
          label="首页"
          sublabel={pendingCount > 0 ? `${pendingCount} 项待处理` : undefined}
        >
          <button
            type="button"
            onClick={onOpenGlobalHome}
            onMouseEnter={() => onHoverScope?.({ kind: "global" })}
            aria-label="首页"
            aria-current={section === "global_home" ? "page" : undefined}
            className={cn(
              railBtnBase,
              section === "global_home" ? railBtnActive : railBtnIdle
            )}
          >
            <Home
              className="h-[18px] w-[18px]"
              strokeWidth={section === "global_home" ? 2.1 : 1.75}
              fill={section === "global_home" ? "currentColor" : "none"}
            />
            {pendingCount > 0 && (
              <span
                className="absolute right-[5px] top-[5px] h-[7px] w-[7px] rounded-full bg-primary ring-2 ring-[var(--rail-bg)]"
                aria-hidden="true"
              />
            )}
          </button>
        </RailTooltip>

        <div className="my-0.5 h-px w-5 shrink-0 bg-border-strong/70" />

        {projects.map((proj) => {
          const isCurrent = inProject && activeProject?.id === proj.id;
          return (
            <RailTooltip key={proj.id} label={proj.name}>
              <button
                type="button"
                onClick={() => onSelectProject(proj.id)}
                onMouseEnter={() =>
                  onHoverScope?.({ kind: "project", projectId: proj.id })
                }
                aria-label={`项目空间 ${proj.name}`}
                aria-current={isCurrent ? "page" : undefined}
                className={cn(
                  railBtnBase,
                  "text-[11.5px] font-semibold tracking-wide",
                  isCurrent ? railBtnActive : railBtnIdle
                )}
              >
                <span>{projectAbbr(proj.name)}</span>
              </button>
            </RailTooltip>
          );
        })}

        <RailTooltip label="新建项目空间">
          <button
            type="button"
            onClick={onOpenNewProject}
            aria-label="新建项目空间"
            className={cn(railBtnBase, railBtnIdle)}
          >
            <Plus className="h-[17px] w-[17px]" strokeWidth={1.8} />
          </button>
        </RailTooltip>
      </div>

      {/* 底部：主题切换、插件中心、系统设置 */}
      <div className="flex shrink-0 flex-col items-center gap-1 pt-2">
        <RailTooltip
          label={effectiveTheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
        >
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="切换明暗主题"
            className={cn(railBtnBase, railBtnIdle)}
          >
            {effectiveTheme === "dark" ? (
              <Sun className="h-[17px] w-[17px]" strokeWidth={1.75} />
            ) : (
              <Moon className="h-[17px] w-[17px]" strokeWidth={1.75} />
            )}
          </button>
        </RailTooltip>

        <RailTooltip label="插件中心" sublabel={`已启用 ${pluginCount}`}>
          <button
            type="button"
            onClick={() => onOpenSettings("plugins")}
            aria-label="插件中心"
            className={cn(railBtnBase, railBtnIdle)}
          >
            <Plug className="h-[17px] w-[17px]" strokeWidth={1.75} />
          </button>
        </RailTooltip>

        <RailTooltip label="系统设置">
          <button
            type="button"
            onClick={() => onOpenSettings("general")}
            aria-label="系统设置"
            className={cn(
              railBtnBase,
              section === "settings" ? railBtnActive : railBtnIdle
            )}
          >
            <SlidersHorizontal className="h-[17px] w-[17px]" strokeWidth={1.75} />
          </button>
        </RailTooltip>
      </div>
    </nav>
  );
}
