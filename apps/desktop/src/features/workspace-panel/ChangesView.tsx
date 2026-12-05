import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  GitBranch,
  PanelRight,
  Rows2,
} from "lucide-react";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import { PierrePatchView, Virtualizer } from "@/components/ui/pierre-code";
import { PierreFileTree, type PierreTreeEntry } from "@/components/ui/pierre-file-tree";
import type { WorkspaceGitDiffEntry, WorkspaceGitSummary } from "@/lib/types";

function ChangeFileItem({
  entry,
  diffStyle,
  selected,
  initialOpen,
  onSelect,
}: {
  entry: WorkspaceGitDiffEntry;
  diffStyle: "unified" | "split";
  selected: boolean;
  initialOpen: boolean;
  onSelect: () => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (selected) {
      setOpen(true);
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selected]);

  return (
    <article
      ref={cardRef}
      className="min-w-0 border-b border-border bg-background"
    >
      {entry.diff && entry.diff.trim() ? (
        <PierrePatchView
          patch={entry.diff}
          path={entry.path}
          diffStyle={diffStyle}
          collapsed={!open}
          disableFileHeader={false}
          renderHeaderPrefix={() => (
            <button
              type="button"
              aria-label={`${open ? "收起" : "展开"} ${entry.path}`}
              aria-expanded={open}
              onClick={(e) => {
                e.stopPropagation();
                setOpen((v) => !v);
                if (!open) onSelect();
              }}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-inherit hover:bg-accent cursor-pointer"
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
        />
      ) : (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <FileTypeIcon path={entry.path} size={14} />
            <span className="truncate font-mono text-[11.5px] text-foreground">
              {entry.path}
            </span>
          </div>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            {entry.status === "??" ? "未追踪新文件" : "无文本差异（可能为二进制文件）"}
          </span>
        </div>
      )}
    </article>
  );
}

/**
 * 1:1 复刻原版 `dev.vibeone.changes` Git Diff 审阅视图：
 * - 顶部原版双层极简头（文件头 + 工作区分支/统计工具条 + Unified/Split 切换 + 右侧树开关）；
 * - 左侧基于 `@pierre/diffs` `Virtualizer` 的可折叠 `ChangeStack`（bars 指示条 + line-info hunk 分隔）；
 * - 右侧基于 `@pierre/trees` 的专业变更文件树（带彩色 `+N −M` 与 Git 状态着色，点击自动滚动定位并展开）；
 * - 底部 `.panel-status` 统计状态栏。
 */
export function ChangesView({
  git,
  overrideChanges,
  title = "工作区变更",
  focusPath,
}: {
  git: WorkspaceGitSummary | null;
  overrideChanges?: WorkspaceGitDiffEntry[];
  title?: string;
  focusPath?: string | null;
}) {
  const [filter, setFilter] = useState("");
  const [diffStyle, setDiffStyle] = useState<"unified" | "split">("unified");
  const [showTree, setShowTree] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string | null>(focusPath ?? null);

  useEffect(() => {
    if (focusPath) setSelectedPath(focusPath);
  }, [focusPath]);

  const changes = overrideChanges ?? git?.changes ?? [];

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return changes;
    return changes.filter((c) => c.path.toLowerCase().includes(q));
  }, [changes, filter]);

  const treeEntries = useMemo<PierreTreeEntry[]>(() => {
    const dirs = new Set<string>();
    const list: PierreTreeEntry[] = [];
    for (const c of changes) {
      const parts = c.path.split("/").filter(Boolean);
      for (let i = 1; i < parts.length; i++) {
        const d = parts.slice(0, i).join("/");
        if (!dirs.has(d)) {
          dirs.add(d);
          list.push({ path: d, isDir: true });
        }
      }
      list.push({
        path: c.path,
        isDir: false,
        status: c.status,
        additions: c.additions,
        deletions: c.deletions,
      });
    }
    return list;
  }, [changes]);

  const totalAdd = changes.reduce((sum, c) => sum + c.additions, 0);
  const totalDel = changes.reduce((sum, c) => sum + c.deletions, 0);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 顶部 1:1 原版 `.file-tabbar` */}
      <div className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-border px-3 text-[12px]">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          {selectedPath ? (
            <FileTypeIcon path={selectedPath} size={13} />
          ) : (
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">
            {selectedPath ? selectedPath.split("/").pop() : title}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center rounded-[6px] border border-border bg-[var(--sidebar)] p-0.5">
            <button
              type="button"
              onClick={() => setDiffStyle("unified")}
              title="统一视图"
              className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer ${
                diffStyle === "unified"
                  ? "bg-background text-foreground font-medium shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Rows2 className="h-3 w-3" />
              统一
            </button>
            <button
              type="button"
              onClick={() => setDiffStyle("split")}
              title="双栏对比"
              className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer ${
                diffStyle === "split"
                  ? "bg-background text-foreground font-medium shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Columns2 className="h-3 w-3" />
              双栏
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowTree((v) => !v)}
            title={showTree ? "收起变更文件树" : "显示变更文件树"}
            aria-label="切换变更文件树"
            className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors cursor-pointer ${
              showTree
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 原版 `.file-toolbar` */}
      <div className="flex h-[29px] shrink-0 items-center justify-between gap-2 border-b border-border bg-[var(--sidebar)] px-3 text-[10.5px] text-muted-foreground">
        <span className="truncate font-mono">
          {selectedPath ?? (git?.branch ? `${git.branch} · ${changes.length} 个变更文件` : title)}
        </span>
        <span className="inline-flex shrink-0 items-center gap-2 font-mono">
          <span style={{ color: "var(--diff-green)" }}>+{totalAdd}</span>
          <span style={{ color: "var(--diff-red)" }}>−{totalDel}</span>
        </span>
      </div>

      {/* 主体：左侧 @pierre/diffs Virtualizer ChangeStack + 右侧 @pierre/trees 变更树 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 flex-1 overflow-auto bg-background">
          {!overrideChanges && git && !git.isRepo ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
              当前工作区未初始化 Git 仓库。
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {changes.length === 0 ? "当前工作区干净，暂无未提交变更。" : "没有匹配的变更文件。"}
            </div>
          ) : (
            <Virtualizer className="min-h-0 h-full w-full">
              {filtered.map((entry, idx) => (
                <ChangeFileItem
                  key={entry.path}
                  entry={entry}
                  diffStyle={diffStyle}
                  selected={selectedPath === entry.path}
                  initialOpen={idx === 0 || selectedPath === entry.path}
                  onSelect={() => setSelectedPath(entry.path)}
                />
              ))}
            </Virtualizer>
          )}
        </div>

        {showTree && changes.length > 0 && (
          <PierreFileTree
            entries={treeEntries}
            selectedPath={selectedPath}
            filter={filter}
            onFilterChange={setFilter}
            onSelectFile={(entry) => setSelectedPath(entry.path)}
            changesMode
            heading={`已更改文件 · ${changes.length}`}
            width={216}
          />
        )}
      </div>

      {/* 底部原版 `.panel-status` */}
      <footer className="flex h-[26px] shrink-0 items-center justify-between border-t border-border bg-[var(--sidebar)] px-3 text-[10.5px] text-muted-foreground">
        <span>
          {changes.length} 个文件变更
          {changes.length > 0 && (
            <span className="ml-2 font-mono">
              <em className="not-italic" style={{ color: "var(--diff-green)" }}>
                +{totalAdd}
              </em>{" "}
              <em className="not-italic" style={{ color: "var(--diff-red)" }}>
                −{totalDel}
              </em>
            </span>
          )}
        </span>
        <span>只读审阅 · @pierre/diffs</span>
      </footer>
    </div>
  );
}
