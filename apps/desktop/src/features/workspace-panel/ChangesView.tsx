import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  GitBranch,
  Rows2,
  Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PierrePatchView } from "@/components/ui/pierre-code";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { WorkspaceGitDiffEntry, WorkspaceGitSummary } from "@/lib/types";

function statusMeta(status: string): { label: string; className: string } {
  const s = status.trim().toUpperCase();
  if (s.includes("A") || s === "??") {
    return {
      label: s === "??" ? "新增" : "A",
      className:
        "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25",
    };
  }
  if (s.includes("D")) {
    return {
      label: "D",
      className:
        "bg-rose-500/12 text-rose-700 dark:text-rose-400 border-rose-500/25",
    };
  }
  return {
    label: "M",
    className:
      "bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/25",
  };
}

function DiffFileCard({
  entry,
  defaultExpanded,
  diffStyle,
}: {
  entry: WorkspaceGitDiffEntry;
  defaultExpanded: boolean;
  diffStyle: "unified" | "split";
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [copied, setCopied] = useState(false);

  const badge = statusMeta(entry.status);
  const slashIdx = entry.path.lastIndexOf("/");
  const fileName = slashIdx >= 0 ? entry.path.slice(slashIdx + 1) : entry.path;
  const dirName = slashIdx >= 0 ? entry.path.slice(0, slashIdx) : "";
  const totalDelta = Math.max(1, entry.additions + entry.deletions);
  const addPct = Math.round((entry.additions / totalDelta) * 100);

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-surface transition-colors">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-surface hover:bg-background-subtle/60 transition-colors">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <span
            className={`inline-flex h-4.5 min-w-5 items-center justify-center rounded border px-1 font-mono text-[10px] font-semibold shrink-0 ${badge.className}`}
          >
            {badge.label}
          </span>
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
            <span className="font-mono text-xs font-medium text-foreground shrink-0">
              {fileName}
            </span>
            {dirName && (
              <span className="font-mono text-[10.5px] text-muted-foreground truncate">
                {dirName}
              </span>
            )}
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400">+{entry.additions}</span>
            <span className="text-rose-600 dark:text-rose-400">-{entry.deletions}</span>
            <div className="hidden sm:flex h-1.5 w-10 overflow-hidden rounded-full bg-rose-500/35">
              <div
                style={{ width: `${addPct}%` }}
                className="h-full bg-emerald-500"
              />
            </div>
          </div>
          {entry.diff && (
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              onClick={() => {
                void navigator.clipboard.writeText(entry.diff);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              title="复制 Diff"
              aria-label="复制 Diff"
            >
              {copied ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-border bg-[#fafbfd] dark:bg-[#0b101b] overflow-x-auto max-h-96 overflow-y-auto">
          {entry.diff ? (
            <PierrePatchView
              patch={entry.diff}
              path={entry.path}
              diffStyle={diffStyle}
            />
          ) : (
            <div className="px-3 py-4 text-center text-[11px] text-muted-foreground">
              暂无文本 Diff 内容（可能是二进制文件或新未追踪文件）
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function ChangesView({
  git,
  changes,
  isRunSnapshot = false,
}: {
  git: WorkspaceGitSummary | null;
  changes: WorkspaceGitDiffEntry[];
  isRunSnapshot?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [diffStyle, setDiffStyle] = useState<"unified" | "split">("unified");
  const [expandVersion, setExpandVersion] = useState<{ key: number; expanded: boolean }>({
    key: 0,
    expanded: true,
  });

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return changes;
    return changes.filter((c) => c.path.toLowerCase().includes(q));
  }, [changes, filter]);

  const totals = useMemo(
    () =>
      changes.reduce(
        (acc, c) => ({
          additions: acc.additions + c.additions,
          deletions: acc.deletions + c.deletions,
        }),
        { additions: 0, deletions: 0 }
      ),
    [changes]
  );

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {/* 顶部摘要、Unified/Split 视图切换与筛选条 */}
      <div className="border-b border-border bg-surface/60 px-3 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate font-mono font-medium">
              {isRunSnapshot
                ? "本轮执行变更快照"
                : git?.isRepo
                  ? git.branch
                  : "非 Git 仓库"}
            </span>
            {!isRunSnapshot && git?.isRepo && (
              <Badge variant={git.dirty ? "warning" : "success"} className="text-[10px]">
                {git.dirty ? `${changes.length} 个文件待提交` : "工作区干净"}
              </Badge>
            )}
          </div>
          {changes.length > 0 && (
            <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">+{totals.additions}</span>
              <span className="text-rose-600 dark:text-rose-400">-{totals.deletions}</span>
            </div>
          )}
        </div>

        {changes.length > 0 && (
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="筛选变更文件…"
                className="h-7 bg-surface pl-7 text-xs"
              />
            </div>
            <div className="inline-flex items-center rounded-md border border-border bg-surface p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setDiffStyle("unified")}
                title="统一 Diff 视图"
                aria-label="统一 Diff 视图"
                className={`rounded px-1.5 py-0.5 text-[10.5px] cursor-pointer transition-colors ${
                  diffStyle === "unified"
                    ? "bg-accent text-accent-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Rows2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDiffStyle("split")}
                title="左右分栏 Diff 视图"
                aria-label="左右分栏 Diff 视图"
                className={`rounded px-1.5 py-0.5 text-[10.5px] cursor-pointer transition-colors ${
                  diffStyle === "split"
                    ? "bg-accent text-accent-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px] shrink-0"
              onClick={() =>
                setExpandVersion((v) => ({ key: v.key + 1, expanded: !v.expanded }))
              }
            >
              {expandVersion.expanded ? "全部折叠" : "全部展开"}
            </Button>
          </div>
        )}
      </div>

      <ScrollArea className="flex-1">
        <div className="p-3 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12 px-4 text-center">
              <GitBranch className="h-5 w-5 text-muted-foreground/60 mb-2" />
              <p className="text-xs font-medium text-foreground">
                {changes.length === 0 ? "当前工作区暂无未提交变更" : "没有匹配的变更文件"}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {changes.length === 0
                  ? "当 Agent 或你在工作区修改代码后，这里将实时呈现语法高亮 Diff。"
                  : "尝试清除筛选关键词以查看全部变更。"}
              </p>
            </div>
          ) : (
            filtered.map((ch) => (
              <DiffFileCard
                key={`${ch.path}-${expandVersion.key}`}
                entry={ch}
                defaultExpanded={expandVersion.expanded && filtered.length <= 8}
                diffStyle={diffStyle}
              />
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
