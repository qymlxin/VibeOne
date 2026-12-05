import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Home,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
} from "lucide-react";
import { BrandMark } from "@/components/ui/brand";
import { isMacElectron } from "@/lib/native";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/types";

/**
 * 顶部通栏窗口栏（对标已批准的 v5 原型）：
 * - 左：侧栏开关 + 纯色 BrandMark；
 * - 中：居中 JetBrains/macOS 风格项目空间切换器（切换后整窗进入目标项目独立空间）；
 * - 右：断线重连提示（仅异常时出现）+ 右侧工作台开关。
 */
export function WindowBar({
  title,
  projects = [],
  activeProject,
  isHomeView = false,
  sidebarOpen,
  rightPanelOpen,
  wsConnected,
  settingsOpen,
  onToggleSidebar,
  onToggleRightPanel,
  onSelectProject,
  onOpenNewProject,
  onOpenHome,
  onOpenSearch,
}: {
  title: string;
  projects?: Project[];
  activeProject?: Project | null;
  isHomeView?: boolean;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  wsConnected: boolean;
  settingsOpen: boolean;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSelectProject?: (projectId: string) => void;
  onOpenNewProject?: () => void;
  onOpenHome?: () => void;
  onOpenSearch?: () => void;
}) {
  const macInset = isMacElectron();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const initialsFor = (name: string) =>
    name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, "").slice(0, 2).toUpperCase() || "PR";

  const compactPath = (raw?: string) => {
    if (!raw) return "未绑定目录";
    return raw.replace(/^\/Users\/[^/]+/, "~");
  };

  return (
    <header
      className={cn(
        "app-drag-region relative z-30 grid h-[40px] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-border bg-[var(--bar)] pr-2.5 text-xs select-none",
        macInset ? "pl-[78px]" : "pl-2.5"
      )}
    >
      {/* 左侧：侧边栏开关 + 纯色品牌标 */}
      <div className="flex min-w-0 items-center gap-2">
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

        <BrandMark className="h-3.5 w-3.5 shrink-0 opacity-85" />
        {onOpenSearch && (
          <button
            type="button"
            onClick={onOpenSearch}
            title="全局搜索（⌘K）"
            aria-label="全局搜索"
            className="app-no-drag inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2 text-[11px] text-muted-foreground shadow-2xs transition-colors hover:border-border-strong hover:text-foreground cursor-pointer"
          >
            <Search className="h-3 w-3 shrink-0" />
            <span className="hidden sm:inline">搜索</span>
            <kbd className="inline-flex h-[16px] items-center rounded border border-border bg-background-subtle px-1 text-[9.5px] font-medium text-muted-foreground">
              ⌘K
            </kbd>
          </button>
        )}
        {settingsOpen && (
          <span className="truncate text-[12.5px] font-medium text-foreground/90">
            系统设置
          </span>
        )}
      </div>

      {/* 中间：居中清晰的项目空间切换器 */}
      <div ref={menuRef} className="app-no-drag relative flex items-center justify-center">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="切换项目空间"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          className="inline-flex h-[28px] max-w-[260px] items-center gap-2 rounded-lg border border-border bg-surface pl-1.5 pr-2.5 text-[12.5px] font-medium text-foreground shadow-2xs transition-colors hover:border-foreground/30 cursor-pointer"
          title="切换项目空间（整窗与终端目录同步切换）"
        >
          {activeProject && !isHomeView ? (
            <>
              <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] bg-foreground text-[9.5px] font-bold text-background">
                {initialsFor(activeProject.name)}
              </span>
              <span className="truncate">{activeProject.name}</span>
            </>
          ) : (
            <>
              <Home className="ml-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{settingsOpen ? title : "首页 · 全部项目"}</span>
            </>
          )}
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>

        {menuOpen && (
          <>
            {/* 全屏透明遮罩：穿透 macOS 标题栏拖拽区，确保点击窗口任意外部位置立即关闭 */}
            <div
              className="fixed inset-0 z-40"
              onMouseDown={() => setMenuOpen(false)}
              aria-hidden="true"
            />
            <div
              role="menu"
              className="absolute left-1/2 top-[calc(100%+7px)] z-50 w-[300px] -translate-x-1/2 overflow-hidden rounded-2xl border border-border-strong bg-popover shadow-[var(--popover-shadow)]"
            >
            {onOpenNewProject && (
              <div className="border-b border-border/70 p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenNewProject();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>新建项目空间…</span>
                </button>
              </div>
            )}

            <div className="max-h-[280px] overflow-y-auto border-b border-border/70 p-1.5">
              <div className="px-2.5 pb-1 pt-1 text-[10.5px] font-medium text-muted-foreground">
                切换项目空间（独立上下文与终端目录）
              </div>
              {projects.length === 0 ? (
                <div className="px-2.5 py-3 text-[11.5px] text-muted-foreground">
                  暂无项目，请先新建项目空间
                </div>
              ) : (
                projects.map((p) => {
                  const selected = !isHomeView && activeProject?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSelectProject?.(p.id);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer",
                        selected ? "bg-accent" : "hover:bg-accent/60"
                      )}
                    >
                      <span
                        className={cn(
                          "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-bold",
                          selected
                            ? "bg-foreground text-background"
                            : "border border-border bg-background text-foreground"
                        )}
                      >
                        {initialsFor(p.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] font-medium text-foreground">
                          {p.name}
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                          {compactPath(p.paths[0])}
                        </div>
                      </div>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {onOpenHome && (
              <div className="p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenHome();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <Home className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>回到首页 · 查看全部项目</span>
                </button>
              </div>
            )}
            </div>
          </>
        )}
      </div>

      {/* 右侧：断线重连提示（仅断线时出现）+ 右侧面板开关 */}
      <div className="flex items-center justify-end gap-2">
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
                : "text-foreground/75 hover:bg-accent hover:text-foreground"
            )}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
