import { PanelLeft, PanelRight } from "lucide-react";
import { BrandMark } from "@/components/ui/brand";
import { isMacElectron } from "@/lib/native";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/types";

/**
 * 极简通栏顶部窗口栏（对标 Codex 顶栏：零重复项目名、零运维技术状态噪音）
 */
export function WindowBar({
  title,
  sidebarOpen,
  rightPanelOpen,
  wsConnected,
  settingsOpen,
  onToggleSidebar,
  onToggleRightPanel,
}: {
  title: string;
  projects?: Project[];
  activeProject?: Project | null;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  wsConnected: boolean;
  settingsOpen: boolean;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSelectProject?: (projectId: string) => void;
  onOpenNewProject?: () => void;
}) {
  const macInset = isMacElectron();

  return (
    <header
      className={cn(
        "app-drag-region flex h-[38px] shrink-0 items-center gap-2 border-b border-border bg-[var(--bar)] pr-2.5 text-xs select-none",
        macInset ? "pl-[78px]" : "pl-2.5"
      )}
    >
      <button
        type="button"
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? "收起侧边栏" : "展开侧边栏"}
        aria-pressed={sidebarOpen}
        title={sidebarOpen ? "收起侧边栏 (⌘B)" : "展开侧边栏 (⌘B)"}
        className={cn(
          "app-no-drag inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors cursor-pointer",
          sidebarOpen
            ? "text-foreground/80 hover:bg-accent hover:text-foreground"
            : "bg-accent text-foreground"
        )}
      >
        <PanelLeft className="h-3.5 w-3.5" />
      </button>

      <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
        <BrandMark className="h-3.5 w-3.5 shrink-0 opacity-85" />
        <span className="max-w-[260px] truncate font-medium text-foreground/90">
          {settingsOpen ? "设置" : title}
        </span>
      </div>

      <div className="ml-auto flex items-center gap-2 shrink-0">
        {!wsConnected && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
            重连中…
          </span>
        )}

        <div className="app-no-drag flex items-center">
          <button
            type="button"
            onClick={onToggleRightPanel}
            aria-label={rightPanelOpen ? "收起右侧面板" : "展开右侧面板"}
            aria-pressed={rightPanelOpen}
            title={rightPanelOpen ? "收起右侧面板" : "展开右侧面板"}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              rightPanelOpen
                ? "bg-accent text-foreground"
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
