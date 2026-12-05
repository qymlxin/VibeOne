import { useEffect, useState } from "react";
import { Check, ChevronDown, FolderOpen, GitBranch, Plus } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { queryProjectDetails } from "@/lib/native";
import type { Project } from "@/lib/types";

export function ProjectSwitcher({
  projects,
  activeProject,
  onSelectProject,
  onNewProject,
}: {
  projects: Project[];
  activeProject: Project | null;
  onSelectProject: (projectId: string) => void;
  onNewProject: () => void;
}) {
  const [branch, setBranch] = useState("");

  useEffect(() => {
    const firstPath = activeProject?.paths[0];
    if (!firstPath) {
      setBranch("");
      return;
    }
    let stale = false;
    void queryProjectDetails(firstPath).then((info) => {
      if (!stale && info?.branch) setBranch(info.branch);
    });
    return () => {
      stale = true;
    };
  }, [activeProject?.id, activeProject?.paths]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-surface px-2.5 py-2 text-left hover:bg-surface-elevated transition-colors cursor-pointer"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-white"
              style={{ backgroundColor: activeProject?.color ?? "#2563eb" }}
            >
              {(activeProject?.name ?? "V").slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-foreground">
                {activeProject?.name ?? "选择项目"}
              </div>
              {branch ? (
                <div className="flex items-center gap-1 text-[10px] text-muted-foreground font-mono">
                  <GitBranch className="h-2.5 w-2.5" />
                  <span className="truncate">{branch}</span>
                </div>
              ) : (
                <div className="truncate text-[10px] text-muted-foreground">
                  {activeProject?.paths[0] ?? "点击管理项目目录"}
                </div>
              )}
            </div>
          </div>
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-[240px]">
        {projects.map((p) => (
          <DropdownMenuItem
            key={p.id}
            onClick={() => onSelectProject(p.id)}
            className="justify-between"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-bold text-white"
                style={{ backgroundColor: p.color || "#2563eb" }}
              >
                {p.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <div className="truncate font-medium">{p.name}</div>
                <div className="truncate text-[10px] text-muted-foreground">
                  {p.paths.length} 个目录
                </div>
              </div>
            </div>
            {p.id === activeProject?.id && (
              <Check className="h-3.5 w-3.5 text-primary shrink-0" />
            )}
          </DropdownMenuItem>
        ))}

        <div className="my-1 h-px bg-border" />
        <DropdownMenuItem onClick={onNewProject} className="text-primary">
          <Plus className="h-3.5 w-3.5" />
          新建工程项目…
        </DropdownMenuItem>
        {projects.length === 0 && (
          <DropdownMenuItem onClick={onNewProject}>
            <FolderOpen className="h-3.5 w-3.5" />
            导入工程目录
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
