import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  PanelLeft,
  PanelRight,
  Search,
} from "lucide-react";
import { BrandMark } from "@/components/ui/brand";
import { isMacElectron } from "@/lib/native";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/types";

const BADGE_COLORS = [
  "#9B7410",
  "#43745B",
  "#5473A6",
  "#8D5AA6",
  "#AB6550",
  "#387D87",
];

function ProjectBadge({ project }: { project: Project }) {
  const words = project.name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s_\-./]+/)
    .filter(Boolean);
  const initials = (
    words.length > 1
      ? `${words[0][0] ?? ""}${words[1][0] ?? ""}`
      : Array.from(project.name).slice(0, 2).join("")
  ).toUpperCase();

  let hash = 2166136261;
  for (const ch of project.id) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  }

  return (
    <span
      style={{ backgroundColor: project.color || BADGE_COLORS[hash % BADGE_COLORS.length] }}
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-bold text-white"
      aria-hidden="true"
    >
      {initials || "P"}
    </span>
  );
}

/**
 * 经典重构前通栏顶部窗口栏（Editorial Cobalt 紧凑版 · 38px 高）：
 * - 左侧：侧边栏切换 + 面包屑标题（VibeOne › 当前项目/会话/设置）+ 项目快速切换器
 * - 右侧：工作主机连接状态胶囊 + 右侧工作区展开/收起按钮
 */
export function WindowBar({
  title,
  projects,
  activeProject,
  sidebarOpen,
  rightPanelOpen,
  wsConnected,
  settingsOpen,
  onToggleSidebar,
  onToggleRightPanel,
  onSelectProject,
  onOpenNewProject,
}: {
  title: string;
  projects: Project[];
  activeProject: Project | null;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  wsConnected: boolean;
  settingsOpen: boolean;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenNewProject: () => void;
}) {
  const macInset = isMacElectron();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    searchRef.current?.focus();
    const onOutside = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
        setQuery("");
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSwitcherOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [switcherOpen]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.paths.some((dir) => dir.toLowerCase().includes(q))
    );
  }, [projects, query]);

  return (
    <header
      className={cn(
        "app-drag-region flex h-[38px] shrink-0 items-center gap-2 border-b border-border bg-[var(--bar)] pr-2.5 text-xs select-none",
        macInset ? "pl-[78px]" : "pl-2.5"
      )}
    >
      {/* 左侧栏折叠/展开按钮 */}
      <button
        type="button"
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? "收起会话栏" : "展开会话栏"}
        aria-pressed={sidebarOpen}
        title={sidebarOpen ? "收起会话栏 (⌘B)" : "展开会话栏 (⌘B)"}
        className={cn(
          "app-no-drag inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors cursor-pointer",
          sidebarOpen
            ? "text-foreground/80 hover:bg-accent hover:text-foreground"
            : "bg-[var(--selected)] text-[var(--selected-fg)]"
        )}
      >
        <PanelLeft className="h-3.5 w-3.5" />
      </button>

      {/* 面包屑路径：VibeOne Logo › 当前标题 */}
      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
        <BrandMark className="h-3.5 w-3.5 shrink-0" />
        <span className="shrink-0 font-semibold text-foreground/90">
          Vibe<span className="text-primary">One</span>
        </span>
        <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />
        <span className="max-w-[200px] truncate text-foreground/90">
          {settingsOpen ? "设置" : title}
        </span>
      </div>

      {/* 经典项目切换器下拉（ProjectSwitcher） */}
      <div ref={rootRef} className="app-no-drag relative ml-1">
        <button
          type="button"
          onClick={() => {
            setSwitcherOpen((v) => !v);
            setQuery("");
          }}
          aria-expanded={switcherOpen}
          aria-haspopup="listbox"
          className={cn(
            "inline-flex h-[26px] max-w-[210px] items-center gap-1.5 rounded-md border border-border bg-surface px-2 text-[12px] font-medium text-foreground shadow-2xs transition-colors cursor-pointer",
            switcherOpen ? "border-primary/60" : "hover:bg-surface-elevated"
          )}
          title={activeProject?.paths.join("\n") || "切换项目"}
        >
          {activeProject ? (
            <ProjectBadge project={activeProject} />
          ) : (
            <FolderOpen className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          )}
          <span className="truncate">{activeProject?.name ?? "选择项目"}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>

        {switcherOpen && (
          <div className="absolute left-0 top-full z-50 mt-1.5 w-64 rounded-xl border border-border bg-surface p-1.5 shadow-xl">
            <div className="flex items-center gap-1.5 border-b border-border px-2 pb-1.5 mb-1">
              <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索项目名称或路径…"
                className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus-visible:shadow-none"
              />
            </div>

            <div className="max-h-60 overflow-y-auto space-y-0.5" role="listbox">
              {filteredProjects.map((proj) => {
                const selected = proj.id === activeProject?.id;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onSelectProject(proj.id);
                      setSwitcherOpen(false);
                      setQuery("");
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer",
                      selected
                        ? "bg-[var(--selected)] text-foreground"
                        : "hover:bg-accent text-foreground/85"
                    )}
                  >
                    <ProjectBadge project={proj} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{proj.name}</div>
                      <div className="truncate font-mono text-[10px] text-muted-foreground">
                        {proj.paths[0] ?? "未关联目录"}
                      </div>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}

              {filteredProjects.length === 0 && (
                <div className="px-2 py-4 text-center text-[11px] text-muted-foreground">
                  未找到匹配的项目
                </div>
              )}
            </div>

            <div className="mt-1 border-t border-border pt-1">
              <button
                type="button"
                onClick={() => {
                  setSwitcherOpen(false);
                  onOpenNewProject();
                }}
                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>新建或导入项目…</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 右侧：连接状态胶囊 + 右侧工作区开关 */}
      <div className="ml-auto flex items-center gap-2 shrink-0">
        <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 text-[11px] text-muted-foreground">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              wsConnected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
            )}
          />
          {wsConnected ? "工作主机 · 已连接" : "正在连接工作主机…"}
        </span>

        <div className="app-no-drag flex items-center border-l border-border pl-2">
          <button
            type="button"
            onClick={onToggleRightPanel}
            aria-label={rightPanelOpen ? "收起工作区" : "展开工作区"}
            aria-pressed={rightPanelOpen}
            title={rightPanelOpen ? "收起右侧工作区" : "展开右侧工作区"}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              rightPanelOpen
                ? "bg-[var(--selected)] text-[var(--selected-fg)]"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
