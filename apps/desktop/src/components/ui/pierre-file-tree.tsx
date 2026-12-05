import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { Search, X } from "lucide-react";
import { usePierreTheme } from "@/components/ui/pierre-code";

export interface PierreTreeEntry {
  path: string;
  isDir?: boolean;
  status?: string;
  additions?: number;
  deletions?: number;
}

function mapGitStatus(
  status?: string
): "added" | "modified" | "deleted" | "renamed" | "untracked" | undefined {
  if (!status) return undefined;
  const s = status.trim().toUpperCase();
  if (s === "??") return "untracked";
  if (s.includes("D")) return "deleted";
  if (s.includes("A")) return "added";
  if (s.includes("R")) return "renamed";
  if (s.includes("M")) return "modified";
  return undefined;
}

/**
 * 1:1 复刻原版 `PierreFileTree`：
 * 基于 `@pierre/trees/react` 专业虚拟文件树，支持彩色完整文件图标集、
 * Git 状态着色、行右侧 `+N −M` 变更统计装饰、Sticky folders、筛选搜索与自动滚动定位。
 */
export function PierreFileTree({
  entries,
  selectedPath,
  filter,
  onFilterChange,
  onSelectFile,
  changesMode = false,
  heading,
  width = 232,
}: {
  entries: PierreTreeEntry[];
  selectedPath?: string | null;
  filter: string;
  onFilterChange: (next: string) => void;
  onSelectFile: (entry: PierreTreeEntry) => void;
  changesMode?: boolean;
  heading?: string;
  width?: number;
}) {
  const mode = usePierreTheme();

  const index = useMemo(() => {
    const map = new Map<string, PierreTreeEntry>();
    const paths: string[] = [];
    const seen = new Set<string>();

    for (const raw of entries) {
      const clean = raw.path.replace(/^\/+|\/+$/g, "");
      if (!clean) continue;
      if (clean.split("/").some((p) => p === ".git" || p === ".DS_Store")) {
        continue;
      }
      const key = raw.isDir ? `${clean}/` : clean;
      if (seen.has(key)) continue;
      seen.add(key);
      map.set(clean, { ...raw, path: clean });
      paths.push(key);
    }
    return { map, paths };
  }, [entries]);

  const latestRef = useRef({ index, selectedPath, onSelectFile });
  latestRef.current = { index, selectedPath, onSelectFile };
  const syncingRef = useRef(false);

  const { model } = useFileTree({
    paths: index.paths,
    initialExpansion: changesMode ? "open" : "closed",
    flattenEmptyDirectories: false,
    icons: { set: "complete", colored: true },
    density: "default",
    search: false,
    fileTreeSearchMode: "hide-non-matches",
    stickyFolders: true,
    onSelectionChange: (selectedPaths: readonly string[]) => {
      if (syncingRef.current) return;
      const rawLast = selectedPaths.at(-1);
      if (!rawLast) return;
      const last = rawLast.replace(/^\/+|\/+$/g, "");
      if (!last) return;
      const node = latestRef.current.index.map.get(last);
      const currentSelected =
        latestRef.current.selectedPath?.replace(/^\/+|\/+$/g, "") ?? null;
      if (node && !node.isDir && node.path !== currentSelected) {
        latestRef.current.onSelectFile(node);
      }
    },
    renderRowDecoration: ({ row }: { row: { path: string } }) => {
      const clean = row.path.replace(/\/+$/, "");
      const node = latestRef.current.index.map.get(clean);
      if (!node || (node.additions == null && node.deletions == null)) {
        return null;
      }
      const add = node.additions ?? 0;
      const del = node.deletions ?? 0;
      return {
        text: `+${add} −${del}`,
        parts: [
          { text: `+${add}`, color: "var(--diff-green)" },
          { text: ` −${del}`, color: "var(--diff-red)" },
        ],
      };
    },
  });

  // 同步路径与 Git 状态（保持目录展开态不丢失）
  useEffect(() => {
    const visibleExpanded = model
      .getVisibleRows(0, model.getVisibleCount())
      .filter((r) => r.isExpanded)
      .map((r) => r.path);

    const allDirs = [...index.map.values()]
      .filter((e) => e.isDir)
      .map((e) => `${e.path}/`);

    const initialExpandedPaths = changesMode
      ? Array.from(new Set([...visibleExpanded, ...allDirs]))
      : visibleExpanded;

    syncingRef.current = true;
    model.resetPaths(index.paths, { initialExpandedPaths });

    const gitStatuses = [...index.map.values()]
      .filter((e) => !e.isDir && mapGitStatus(e.status))
      .map((e) => ({
        path: e.path,
        status: mapGitStatus(e.status)!,
      }));
    model.setGitStatus(gitStatuses);
    syncingRef.current = false;
  }, [model, index, changesMode]);

  // 同步搜索过滤
  useEffect(() => {
    model.setSearch(filter.trim() || null);
  }, [model, filter, index]);

  // 同步外部选中路径
  useEffect(() => {
    const target = selectedPath?.replace(/^\/+|\/+$/g, "") || null;
    syncingRef.current = true;
    for (const p of model.getSelectedPaths()) {
      if (p !== target) model.getItem(p)?.deselect();
    }
    if (target) {
      model.getItem(target)?.select();
      model.scrollToPath(target, { focus: false, offset: "nearest" });
    }
    syncingRef.current = false;
  }, [model, selectedPath, index]);

  const treeStyle = {
    "--trees-theme-sidebar-bg": "var(--bg)",
    "--trees-theme-sidebar-fg": "var(--fg)",
    "--trees-theme-list-active-selection-bg": "var(--selected)",
    "--trees-theme-list-active-selection-fg": "var(--fg)",
    "--trees-theme-list-hover-bg": "var(--hover)",
    "--trees-theme-git-added-fg": "var(--diff-green)",
    "--trees-theme-git-modified-fg": "var(--primary)",
    "--trees-theme-git-deleted-fg": "var(--diff-red)",
  } as CSSProperties;

  return (
    <div
      style={{ width, colorScheme: mode }}
      className="flex h-full shrink-0 flex-col border-l border-border bg-background overflow-hidden"
    >
      <label className="mx-2 mt-2 mb-1 flex items-center gap-1.5 rounded-[7px] border border-border bg-[var(--sidebar)] px-2 py-1 text-muted-foreground focus-within:border-primary transition-colors">
        <Search className="h-3 w-3 shrink-0 opacity-75" />
        <input
          aria-label="筛选文件"
          value={filter}
          onChange={(e) => onFilterChange(e.target.value)}
          placeholder={changesMode ? "筛选变更文件…" : "筛选文件…"}
          className="w-full min-w-0 bg-transparent text-[11px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
        />
        {filter && (
          <button
            type="button"
            onClick={() => onFilterChange("")}
            aria-label="清除筛选"
            className="text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </label>

      <div className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-medium text-muted-foreground">
        {heading ?? (changesMode ? "已更改文件" : "项目文件")}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-1 pb-2 text-[12px]">
        {index.paths.length === 0 ? (
          <div className="px-2 py-4 text-center text-[11px] text-muted-foreground">
            暂无文件
          </div>
        ) : (
          <FileTree
            model={model}
            className="block w-full min-w-0"
            style={treeStyle}
          />
        )}
      </div>
    </div>
  );
}
