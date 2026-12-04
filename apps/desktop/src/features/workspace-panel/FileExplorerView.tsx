import { useMemo, useState } from "react";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { WorkspaceTreeEntry } from "@/lib/types";

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", ".git"]);

function buildTree(entries: WorkspaceTreeEntry[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", isDir: true, children: [] };
  const dirMap = new Map<string, TreeNode>([["", root]]);

  const ensureDir = (dirPath: string): TreeNode => {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;
    const parts = dirPath.split("/");
    const name = parts[parts.length - 1] ?? dirPath;
    const parentPath = parts.slice(0, -1).join("/");
    const parent = ensureDir(parentPath);
    const node: TreeNode = { name, path: dirPath, isDir: true, children: [] };
    parent.children.push(node);
    dirMap.set(dirPath, node);
    return node;
  };

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+|\/+$/g, "");
    if (!cleanPath) continue;
    const parts = cleanPath.split("/");
    if (parts.some((p) => IGNORED_NAMES.has(p))) continue;

    if (entry.isDir) {
      ensureDir(cleanPath);
    } else {
      const name = parts[parts.length - 1] ?? cleanPath;
      const parentPath = parts.slice(0, -1).join("/");
      const parent = ensureDir(parentPath);
      if (!parent.children.some((c) => c.path === cleanPath)) {
        parent.children.push({
          name,
          path: cleanPath,
          isDir: false,
          children: [],
        });
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    for (const n of nodes) {
      if (n.children.length > 0) sortNodes(n.children);
    }
  };
  sortNodes(root.children);
  return root.children;
}

function fileBadgeMeta(filename: string): {
  lang: string;
  colorClass: string;
  kind: "code" | "json" | "text";
} {
  const ext = filename.includes(".")
    ? filename.slice(filename.lastIndexOf(".") + 1).toLowerCase()
    : "";
  switch (ext) {
    case "rs":
      return { lang: "Rust", colorClass: "text-orange-500", kind: "code" };
    case "ts":
    case "tsx":
      return { lang: "TypeScript", colorClass: "text-blue-500", kind: "code" };
    case "js":
    case "jsx":
    case "mjs":
      return { lang: "JavaScript", colorClass: "text-amber-500", kind: "code" };
    case "json":
      return { lang: "JSON", colorClass: "text-violet-500", kind: "json" };
    case "toml":
    case "yaml":
    case "yml":
      return { lang: ext.toUpperCase(), colorClass: "text-indigo-500", kind: "json" };
    case "css":
    case "scss":
      return { lang: "CSS", colorClass: "text-cyan-500", kind: "code" };
    case "html":
      return { lang: "HTML", colorClass: "text-rose-500", kind: "code" };
    case "md":
      return { lang: "Markdown", colorClass: "text-sky-500", kind: "text" };
    case "sh":
    case "zsh":
      return { lang: "Shell", colorClass: "text-emerald-500", kind: "code" };
    default:
      return { lang: ext ? ext.toUpperCase() : "TEXT", colorClass: "text-muted-foreground", kind: "text" };
  }
}

function FileIcon({ name }: { name: string }) {
  const meta = fileBadgeMeta(name);
  if (meta.kind === "json") {
    return <FileJson className={`h-3.5 w-3.5 shrink-0 ${meta.colorClass}`} />;
  }
  if (meta.kind === "code") {
    return <FileCode2 className={`h-3.5 w-3.5 shrink-0 ${meta.colorClass}`} />;
  }
  return <FileText className={`h-3.5 w-3.5 shrink-0 ${meta.colorClass}`} />;
}

export function FileExplorerView({
  files,
  selectedFile,
  loading,
  canSaveArtifact,
  onOpenFile,
  onCloseFile,
  onSaveArtifact,
}: {
  files: WorkspaceTreeEntry[];
  selectedFile: { path: string; content: string } | null;
  loading: boolean;
  canSaveArtifact: boolean;
  onOpenFile: (entry: WorkspaceTreeEntry) => void;
  onCloseFile: () => void;
  onSaveArtifact: (path: string, content: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);

  const tree = useMemo(() => buildTree(files), [files]);

  const flatMatches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return null;
    return files
      .filter((f) => !f.isDir && !f.path.split("/").some((p) => IGNORED_NAMES.has(p)))
      .filter((f) => f.path.toLowerCase().includes(q))
      .slice(0, 120);
  }, [files, filter]);

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderNodes = (nodes: TreeNode[], depth: number) =>
    nodes.map((node) => {
      const isExpanded = expandedDirs.has(node.path);
      const isSelected = !node.isDir && selectedFile?.path === node.path;
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => {
              if (node.isDir) toggleDir(node.path);
              else onOpenFile({ path: node.path, name: node.name, isDir: false, size: 0 });
            }}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`group flex w-full items-center gap-1.5 rounded-md pr-2 py-1 text-left text-xs transition-colors cursor-pointer ${
              isSelected
                ? "bg-accent text-accent-foreground font-medium"
                : "text-foreground/90 hover:bg-surface"
            }`}
          >
            {node.isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                )}
                {isExpanded ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-primary/85" />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" />
                <FileIcon name={node.name} />
              </>
            )}
            <span className="truncate font-mono text-[11.5px]">{node.name}</span>
          </button>
          {node.isDir && isExpanded && node.children.length > 0 && (
            <div className="relative">
              <div
                style={{ left: `${depth * 14 + 14}px` }}
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-border/70"
              />
              {renderNodes(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });

  const codeLines = useMemo(() => {
    if (!selectedFile) return [];
    const rawLines = (selectedFile.content || "").split("\n");
    // 若后端 workspaceFileContent 返回带 `1: ...` 行号前缀，自动剥离避免与左侧行号槽重复
    const numbered =
      rawLines.length > 0 &&
      rawLines.slice(0, Math.min(5, rawLines.length)).every((l, i) =>
        new RegExp(`^${i + 1}:\\s?`).test(l)
      );
    return numbered ? rawLines.map((l) => l.replace(/^\d+:\s?/, "")) : rawLines;
  }, [selectedFile]);

  const selectedMeta = selectedFile ? fileBadgeMeta(selectedFile.path) : null;

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {/* 搜索栏 */}
      <div className="border-b border-border bg-surface/50 px-2.5 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="快速查找工作区文件…"
            className="h-7 bg-surface pl-8 pr-7 text-xs"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              aria-label="清除搜索"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* 目录树 / 搜索结果 */}
      <ScrollArea className={selectedFile ? "h-[42%] border-b border-border" : "flex-1"}>
        <div className="p-1.5">
          {loading && files.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              正在索引工作区文件…
            </div>
          ) : flatMatches ? (
            flatMatches.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                未找到匹配 “{filter}” 的文件
              </div>
            ) : (
              <div className="space-y-0.5">
                {flatMatches.map((entry) => {
                  const name = entry.path.split("/").pop() ?? entry.path;
                  const dir = entry.path.includes("/")
                    ? entry.path.slice(0, entry.path.lastIndexOf("/"))
                    : "";
                  const active = selectedFile?.path === entry.path;
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => onOpenFile(entry)}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                        active ? "bg-accent text-accent-foreground" : "hover:bg-surface"
                      }`}
                    >
                      <FileIcon name={name} />
                      <span className="truncate font-mono text-[11.5px] font-medium">
                        {name}
                      </span>
                      {dir && (
                        <span className="truncate font-mono text-[10.5px] text-muted-foreground ml-auto">
                          {dir}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )
          ) : tree.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              当前工作区暂无可展示文件
            </div>
          ) : (
            <div className="space-y-0.5">{renderNodes(tree, 0)}</div>
          )}
        </div>
      </ScrollArea>

      {/* 代码预览面板（双色主题自适应） */}
      {selectedFile && (
        <div className="flex flex-1 min-h-0 flex-col bg-surface">
          <div className="flex items-center justify-between gap-2 border-b border-border bg-background-subtle px-3 py-1.5 text-[11px]">
            <div className="flex min-w-0 items-center gap-1.5">
              <FileIcon name={selectedFile.path.split("/").pop() ?? selectedFile.path} />
              <span className="truncate font-mono font-medium text-foreground" title={selectedFile.path}>
                {selectedFile.path}
              </span>
              {selectedMeta && (
                <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground border border-border shrink-0">
                  {selectedMeta.lang} · {codeLines.length} 行
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                onClick={() => {
                  void navigator.clipboard.writeText(selectedFile.content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }}
                title="复制文件内容"
                aria-label="复制文件内容"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              </Button>
              {canSaveArtifact && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px] text-primary"
                  onClick={() => void onSaveArtifact(selectedFile.path, selectedFile.content)}
                >
                  <BookmarkPlus className="h-3 w-3" />
                  存为产物
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                onClick={onCloseFile}
                title="关闭预览"
                aria-label="关闭预览"
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-auto bg-[#fafbfd] dark:bg-[#0b101b]">
            {selectedFile.content ? (
              <table className="w-full border-collapse font-mono text-[11.5px] leading-[1.6]">
                <tbody>
                  {codeLines.map((line, idx) => (
                    <tr
                      key={idx}
                      className="hover:bg-accent/30 transition-colors"
                    >
                      <td className="w-10 select-none border-r border-border/60 bg-background-subtle/50 px-2 text-right text-[10.5px] tabular-nums text-muted-foreground/70 align-top">
                        {idx + 1}
                      </td>
                      <td className="px-3 whitespace-pre text-foreground/95 align-top">
                        {line || " "}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-6 text-center text-xs text-muted-foreground">（空文件）</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
