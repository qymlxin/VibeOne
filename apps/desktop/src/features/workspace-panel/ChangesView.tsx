import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  GitBranch,
  List,
  Rows2,
  Search,
  X,
} from "lucide-react";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import { PierrePatchView, Virtualizer } from "@/components/ui/pierre-code";
import type { WorkspaceGitDiffEntry, WorkspaceGitSummary } from "@/lib/types";

function splitFilePath(fullPath: string): { name: string; dir: string } {
  const idx = fullPath.lastIndexOf("/");
  if (idx < 0) return { name: fullPath, dir: "" };
  return { name: fullPath.slice(idx + 1), dir: fullPath.slice(0, idx) };
}

function statusBadge(status: string): { label: string; cls: string } {
  if (status === "??" || status === "A") {
    return { label: "新增", cls: "text-emerald-600 dark:text-emerald-400" };
  }
  if (status === "D") {
    return { label: "删除", cls: "text-rose-600 dark:text-rose-400" };
  }
  if (status === "R") {
    return { label: "重命名", cls: "text-amber-600 dark:text-amber-400" };
  }
  return { label: "修改", cls: "text-muted-foreground" };
}

function ChangeFileCard({
  entry,
  diffStyle,
  selected,
  open,
  onToggle,
  onSelect,
}: {
  entry: WorkspaceGitDiffEntry;
  diffStyle: "unified" | "split";
  selected: boolean;
  open: boolean;
  onToggle: () => void;
  onSelect: () => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const { name, dir } = splitFilePath(entry.path);
  const hasDiff = Boolean(entry.diff && entry.diff.trim());

  useEffect(() => {
    if (selected) {
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selected]);

  return (
    <article
      ref={cardRef}
      className={`min-w-0 overflow-hidden rounded-xl border transition-colors ${
        selected
          ? "border-foreground/30 bg-surface"
          : "border-border bg-surface"
      }`}
    >
      {/* Codex 风格清晰文件卡片头：单行完整展示文件名 + 目录 + 增删行数 + 折叠箭头 */}
      <button
        type="button"
        onClick={() => {
          onToggle();
          onSelect();
        }}
        className="flex w-full items-center justify-between gap-2 bg-background-subtle/60 px-3 py-2 text-left transition-colors hover:bg-accent/60 cursor-pointer"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <FileTypeIcon path={entry.path} size={14} />
          <span className="truncate font-mono text-[12px] font-semibold text-foreground">
            {name}
          </span>
          {dir && (
            <span className="hidden sm:inline min-w-0 truncate font-mono text-[11px] text-muted-foreground/75">
              {dir}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
          {entry.additions > 0 && (
            <span style={{ color: "var(--diff-green)" }}>+{entry.additions}</span>
          )}
          {entry.deletions > 0 && (
            <span style={{ color: "var(--diff-red)" }}>−{entry.deletions}</span>
          )}
          {entry.additions === 0 && entry.deletions === 0 && (
            <span className={`font-sans text-[10.5px] ${statusBadge(entry.status).cls}`}>
              {statusBadge(entry.status).label}
            </span>
          )}
        </div>
      </button>

      {open && (
        <div className="border-t border-border bg-background">
          {hasDiff ? (
            <PierrePatchView
              patch={entry.diff}
              path={entry.path}
              diffStyle={diffStyle}
              collapsed={false}
              disableFileHeader
            />
          ) : (
            <div className="px-3.5 py-3 text-[11.5px] text-muted-foreground">
              {entry.status === "??"
                ? "未追踪文件（非纯文本或体积超过预览上限）"
                : "无文本行差异（可能为二进制文件、权限变更或空文件）"}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * Codex 风格现代 Git Diff 审阅视图（底层由 `@pierre/diffs` 驱动）：
 * - 单行极简顶栏（分支 + 文件数 + `+N −M` + 全部展开/收起 + 统一/双栏 + 变更清单抽屉），彻底去掉重复双层工具栏与底栏；
 * - 窄侧栏默认 100% 宽度留给代码差异，绝不被过窄目录树挤成 `a...ts` / `..ings`；
 * - 点击右上角列表按钮（或全屏宽屏时）可切换清晰扁平的变更文件清单，文件名与路径完整可读、点击一键定位。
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
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(500);
  const [filter, setFilter] = useState("");
  const [diffStyle, setDiffStyle] = useState<"unified" | "split">("unified");
  const [showList, setShowList] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(focusPath ?? null);
  const [collapsedSet, setCollapsedSet] = useState<Set<string>>(() => new Set());

  const changes = overrideChanges ?? git?.changes ?? [];

  // 自适应容器宽度：窄于 620px 时自动强制使用统一视图，避免双栏对比挤成乱码
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 500;
      setContainerWidth(w);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (focusPath) {
      setSelectedPath(focusPath);
      setCollapsedSet((prev) => {
        if (!prev.has(focusPath)) return prev;
        const next = new Set(prev);
        next.delete(focusPath);
        return next;
      });
    }
  }, [focusPath]);

  // 变更列表刷新时：≤ 6 个文件默认全部展开，更多文件默认展开前 3 个，自然直观
  const changeSignature = changes.map((c) => c.path).join("|");
  useEffect(() => {
    if (changes.length <= 6) {
      setCollapsedSet(new Set());
    } else {
      setCollapsedSet(new Set(changes.slice(3).map((c) => c.path)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeSignature]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return changes;
    return changes.filter((c) => c.path.toLowerCase().includes(q));
  }, [changes, filter]);

  const totalAdd = changes.reduce((sum, c) => sum + c.additions, 0);
  const totalDel = changes.reduce((sum, c) => sum + c.deletions, 0);
  const effectiveDiffStyle: "unified" | "split" =
    containerWidth < 600 ? "unified" : diffStyle;
  const allCollapsed =
    filtered.length > 0 && filtered.every((c) => collapsedSet.has(c.path));

  const toggleAll = () => {
    if (allCollapsed) {
      setCollapsedSet(new Set());
    } else {
      setCollapsedSet(new Set(filtered.map((c) => c.path)));
    }
  };

  const toggleOne = (path: string) => {
    setCollapsedSet((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col bg-background">
      {/* 单行极简紧凑顶栏（合并分支、文件数、增删统计与视图操作，无重复冗余行） */}
      <div className="flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/60 px-3 text-[12px]">
        <div className="flex min-w-0 items-center gap-2">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium text-foreground">
            {git?.branch || title}
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {changes.length} 个文件
          </span>
          {changes.length > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
              <span style={{ color: "var(--diff-green)" }}>+{totalAdd}</span>
              <span style={{ color: "var(--diff-red)" }}>−{totalDel}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {filtered.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              title={allCollapsed ? "全部展开" : "全部收起"}
              aria-label={allCollapsed ? "全部展开" : "全部收起"}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {/* 仅在宽屏（>= 600px）提供「统一 / 双栏」切换，窄屏自动用更清晰的统一视图 */}
          {containerWidth >= 600 && (
            <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5">
              <button
                type="button"
                onClick={() => setDiffStyle("unified")}
                title="统一视图"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition-colors cursor-pointer ${
                  diffStyle === "unified"
                    ? "bg-surface text-foreground font-medium shadow-2xs"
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
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition-colors cursor-pointer ${
                  diffStyle === "split"
                    ? "bg-surface text-foreground font-medium shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Columns2 className="h-3 w-3" />
                双栏
              </button>
            </div>
          )}

          {changes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowList((v) => !v)}
              title={showList ? "收起变更文件清单" : "显示变更文件清单"}
              aria-label="切换变更文件清单"
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] transition-colors cursor-pointer ${
                showList
                  ? "bg-accent text-foreground font-medium"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">文件</span>
            </button>
          )}
        </div>
      </div>

      {/* 可折叠的清晰扁平变更文件清单（窄屏顶部弹出不挤占 Diff 宽度；宽屏作为独立右侧清单，彻底告别 a...ts 截断） */}
      {showList && changes.length > 0 && containerWidth < 760 && (
        <div className="max-h-56 shrink-0 overflow-y-auto border-b border-border bg-surface/80 p-2 space-y-1.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground/70" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="筛选变更文件…"
              className="h-7 w-full rounded-lg border border-border bg-background pl-7 pr-7 text-[11.5px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-foreground/35"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="space-y-0.5">
            {filtered.map((c) => {
              const { name, dir } = splitFilePath(c.path);
              const isSel = selectedPath === c.path;
              return (
                <button
                  key={c.path}
                  type="button"
                  onClick={() => {
                    setSelectedPath(c.path);
                    setCollapsedSet((prev) => {
                      const next = new Set(prev);
                      next.delete(c.path);
                      return next;
                    });
                    setShowList(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer ${
                    isSel
                      ? "bg-accent text-foreground font-medium"
                      : "text-foreground/85 hover:bg-accent/60"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FileTypeIcon path={c.path} size={13} />
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[11.5px]">{name}</div>
                      {dir && (
                        <div className="truncate font-mono text-[10px] text-muted-foreground/75">
                          {dir}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                    {c.additions > 0 && (
                      <span style={{ color: "var(--diff-green)" }}>+{c.additions}</span>
                    )}
                    {c.deletions > 0 && (
                      <span style={{ color: "var(--diff-red)" }}>−{c.deletions}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 主体：舒展卡片式 @pierre/diffs 变更流 + 宽屏右侧清单 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 flex-1 overflow-auto bg-background p-3">
          {!overrideChanges && git && !git.isRepo ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
              当前工作区未初始化 Git 仓库。
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {changes.length === 0 ? "当前工作区干净，暂无未提交变更。" : "没有匹配的变更文件。"}
            </div>
          ) : (
            <Virtualizer className="min-h-0 w-full space-y-3">
              {filtered.map((entry) => (
                <ChangeFileCard
                  key={entry.path}
                  entry={entry}
                  diffStyle={effectiveDiffStyle}
                  selected={selectedPath === entry.path}
                  open={!collapsedSet.has(entry.path)}
                  onToggle={() => toggleOne(entry.path)}
                  onSelect={() => setSelectedPath(entry.path)}
                />
              ))}
            </Virtualizer>
          )}
        </div>

        {showList && changes.length > 0 && containerWidth >= 760 && (
          <aside className="flex w-[250px] shrink-0 flex-col border-l border-border bg-surface/60">
            <div className="border-b border-border p-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground/70" />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="筛选变更文件…"
                  className="h-7 w-full rounded-lg border border-border bg-background pl-7 pr-7 text-[11.5px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-foreground/35"
                />
                {filter && (
                  <button
                    type="button"
                    onClick={() => setFilter("")}
                    className="absolute right-2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {filtered.map((c) => {
                const { name, dir } = splitFilePath(c.path);
                const isSel = selectedPath === c.path;
                return (
                  <button
                    key={c.path}
                    type="button"
                    onClick={() => {
                      setSelectedPath(c.path);
                      setCollapsedSet((prev) => {
                        const next = new Set(prev);
                        next.delete(c.path);
                        return next;
                      });
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer ${
                      isSel
                        ? "bg-accent text-foreground font-medium"
                        : "text-foreground/85 hover:bg-accent/60"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <FileTypeIcon path={c.path} size={13} />
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[11.5px]">{name}</div>
                        {dir && (
                          <div className="truncate font-mono text-[10px] text-muted-foreground/75">
                            {dir}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                      {c.additions > 0 && (
                        <span style={{ color: "var(--diff-green)" }}>+{c.additions}</span>
                      )}
                      {c.deletions > 0 && (
                        <span style={{ color: "var(--diff-red)" }}>−{c.deletions}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
