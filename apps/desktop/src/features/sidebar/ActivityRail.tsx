import {
  Home,
  LayoutGrid,
  MessageSquare,
  Moon,
  Plug,
  Plus,
  Settings2,
  Sun,
} from "lucide-react";
import type { Project } from "@/lib/types";
import { cn } from "@/lib/utils";

export type RailSection = "global_home" | "project_overview" | "project_im";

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
  onHoverScope?: (scope: { kind: "global" } | { kind: "project"; projectId: string }) => void;
  onLeaveRail?: () => void;
}

/**
 * VibeOne v4 极简左侧 48px 空间与会话导航栏（Activity Rail）：
 * - 严格保持纯净：只承载「全局首页 / 项目切换 / 项目总览 / 协作空间 (IM)」及底部「主题 / 插件 / 设置」；
 * - 文件树、Git Diff、终端、内置浏览器统一放在右侧工作台侧边栏的新标签页与抽屉中，避免左右重复与视觉拥挤。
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
  onOpenProjectOverview,
  onOpenProjectIm,
  onOpenNewProject,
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
      className={cn(
        "group relative flex h-9 w-9 items-center justify-center rounded-xl transition-all cursor-pointer",
        active
          ? "bg-accent text-foreground shadow-2xs"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      )}
    >
      {active && (
        <span
          className="absolute -left-[6px] top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-foreground"
          aria-hidden="true"
        />
      )}
      {children}
      {badge && badge > 0 ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9.5px] font-semibold text-white ring-2 ring-[var(--rail-bg)]">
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
      {/* 顶部：全局首页 + 项目空间导航 */}
      <div className="flex flex-col items-center gap-1.5">
        {railButton(
          section === "global_home",
          "首页",
          onOpenGlobalHome,
          <Home className="h-[17px] w-[17px]" strokeWidth={1.75} />,
          undefined,
          () => onHoverScope?.({ kind: "global" })
        )}

        <div className="my-1 h-px w-6 bg-border" />

        {/* 项目徽章切换列表 */}
        {projects.slice(0, 4).map((project) => {
          const isCurrentProj = activeProject?.id === project.id;
          const initials = project.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, "").slice(0, 2).toUpperCase() || "PR";
          const projColor = project.color || "#3f3f46";
          return (
            <button
              key={project.id}
              type="button"
              onClick={() => onSelectProject(project.id)}
              onMouseEnter={() =>
                onHoverScope?.({ kind: "project", projectId: project.id })
              }
              title={project.name}
              aria-label={`进入项目 ${project.name}`}
              className={cn(
                "relative flex h-8 w-8 items-center justify-center rounded-xl text-[10.5px] font-bold tracking-tight transition-all cursor-pointer",
                isCurrentProj && section !== "global_home"
                  ? "text-white shadow-sm ring-2 ring-foreground/20 ring-offset-1 ring-offset-[var(--rail-bg)]"
                  : "border border-border bg-surface text-foreground/80 hover:border-foreground/30 hover:text-foreground"
              )}
              style={
                isCurrentProj && section !== "global_home"
                  ? { backgroundColor: projColor }
                  : undefined
              }
            >
              {initials}
              {isCurrentProj && section === "global_home" && (
                <span
                  className="absolute -bottom-0.5 right-0 h-2 w-2 rounded-full ring-2 ring-[var(--rail-bg)]"
                  style={{ backgroundColor: projColor }}
                />
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenNewProject}
          title="新建项目"
          aria-label="新建项目"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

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
              "协作空间",
              onOpenProjectIm,
              <MessageSquare className="h-[17px] w-[17px]" strokeWidth={1.75} />,
              pendingCount,
              () => onHoverScope?.({ kind: "project", projectId: activeProject.id })
            )}
          </>
        )}
      </div>

      {/* 底部：主题切换、插件、系统设置 */}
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
          title={`插件与扩展 (${pluginCount})`}
          aria-label="插件与扩展"
          className="relative flex h-8 w-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Plug className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("engines")}
          title="引擎、模型与系统设置"
          aria-label="系统设置"
          className="flex h-8 w-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Settings2 className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>
    </nav>
  );
}
