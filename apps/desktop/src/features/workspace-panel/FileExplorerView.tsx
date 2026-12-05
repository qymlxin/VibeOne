import { useEffect, useMemo, useRef, useState } from "react";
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
  PanelRight,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PierreCodeView } from "@/components/ui/pierre-code";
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
    case "go":
      return { lang: "Go", colorClass: "text-cyan-500", kind: "code" };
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
      return { lang: "CSS", colorClass: "text-sky-500", kind: "code" };
    case "html":
      return { lang: "HTML", colorClass: "text-rose-500", kind: "code" };
    case "md":
      return { lang: "Markdown", colorClass: "text-slate-500", kind: "text" };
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

/**
 * 1:1 复刻 Trae CN Agent 右侧文件面板布局：
 * 左侧为全高 Shiki 语法高亮代码主视区，右侧为可折叠、带搜索的项目目录树。
 */
export function FileExplorerView({
  workspaceName,
  files,
  selectedFile,
  loading,
  canSaveArtifact,
  onOpenFile,
  onCloseFile,
  onSaveArtifact,
}: {
  workspaceName?: string;
  files: WorkspaceTreeEntry[];
  selectedFile: { path: string; content: string } | null;
  loading: boolean;
  canSaveArtifact: boolean;
  onOpenFile: (entry: WorkspaceTreeEntry) => void;
  onCloseFile: () => void;
  onSaveArtifact: (path: string, content: string) => Promise<void>;
}) {
  const [treeOpen, setTreeOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const autoOpenedRef = useRef<string | null>(null);

  const tree = useMemo(() => buildTree(files), [files]);

  // 首次进入工作区自动选中首个核心代码/配置文件（类似 Trae 默认展示 main.go）
  useEffect(() => {
    if (selectedFile || files.length === 0) return;
    const preferred = [
      "README.md",
      "Cargo.toml",
      "package.json",
      "main.go",
      "src/main.rs",
      "src/App.tsx",
    ];
    const target =
      preferred
        .map((p) => files.find((f) => !f.isDir && f.path === p))
        .find(Boolean) ??
      files.find((f) => !f.isDir && !f.path.split("/").some((p) => IGNORED_NAMES.has(p)));
    if (target && autoOpenedRef.current !== target.path) {
      autoOpenedRef.current = target.path;
      onOpenFile(target);
    }
  }, [files, selectedFile, onOpenFile]);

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
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            className={`group flex w-full items-center gap-1.5 rounded-md pr-2 py-1 text-left text-[12.5px] transition-colors cursor-pointer ${
              isSelected
                ? "bg-accent text-foreground font-medium"
                : "text-foreground/80 hover:bg-accent/60"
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
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" />
                <FileIcon name={node.name} />
              </>
            )}
            <span className="truncate">{node.name}</span>
          </button>
          {node.isDir && isExpanded && node.children.length > 0 && (
            <div className="relative">
              <div
                style={{ left: `${depth * 12 + 13}px` }}
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-border/60"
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
    const numbered =
      rawLines.length > 0 &&
      rawLines.slice(0, Math.min(5, rawLines.length)).every((l, i) =>
        new RegExp(`^${i + 1}:\\s?`).test(l)
      );
    return numbered ? rawLines.map((l) => l.replace(/^\d+:\s?/, "")) : rawLines;
  }, [selectedFile]);

  const selectedFileName = selectedFile?.path.split("/").pop() ?? "";
  const selectedMeta = selectedFile ? fileBadgeMeta(selectedFile.path) : null;

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-surface">
      {/* 次级文件操作栏（对齐 Trae 截图：左文件名，右操作按钮 + 目录树开关） */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {selectedFile ? (
            <>
              <FileIcon name={selectedFileName} />
              <span className="truncate font-medium text-foreground" title={selectedFile.path}>
                {selectedFileName}
              </span>
              {selectedMeta && (
                <span className="hidden sm:inline text-[10.5px] text-muted-foreground font-mono">
                  {selectedMeta.lang} · {codeLines.length} 行
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">选择右侧文件查看源码</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {selectedFile && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  void navigator.clipboard.writeText(codeLines.join("\n"));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }}
              >
                {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                {copied ? "已复制" : "复制"}
              </Button>
              {canSaveArtifact && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => void onSaveArtifact(selectedFile.path, codeLines.join("\n"))}
                  title="保存为会话产物"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                onClick={onCloseFile}
                title="关闭文件预览"
                aria-label="关闭文件预览"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          <Button
            size="icon"
            variant={treeOpen ? "secondary" : "ghost"}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={() => setTreeOpen((v) => !v)}
            title={treeOpen ? "收起右侧目录树" : "展开右侧目录树"}
            aria-label="切换目录树"
          >
            <PanelRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* 左右双栏主体：左侧全高语法高亮代码，右侧可折叠目录树 */}
      <div className="flex flex-1 min-h-0">
        {/* 左侧主代码阅读区 */}
        <div className="flex flex-1 min-w-0 flex-col overflow-auto bg-[#fafbfd] dark:bg-[#0f1116]">
          {selectedFile ? (
            selectedFile.content ? (
              <PierreCodeView
                path={selectedFile.path}
                content={codeLines.join("\n")}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                （空文件）
              </div>
            )
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground">
              <FileCode2 className="mb-2 h-6 w-6 opacity-40" />
              <p>从右侧项目目录选择任意文件即可语法高亮预览</p>
            </div>
          )}
        </div>

        {/* 右侧项目目录树（1:1 复刻 Trae 右侧文件树） */}
        {treeOpen && (
          <div className="flex w-[206px] shrink-0 flex-col border-l border-border bg-surface">
            <div className="flex h-9 shrink-0 items-center justify-between gap-1 px-2.5 text-xs">
              <span className="truncate font-medium text-foreground/90">
                {workspaceName || "工作区文件"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setFilter("");
                }}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                title="搜索文件"
                aria-label="搜索文件"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            </div>

            {searchOpen && (
              <div className="px-2 pb-1.5">
                <Input
                  autoFocus
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="过滤文件…"
                  className="h-7 bg-background-subtle text-xs"
                />
              </div>
            )}

            <ScrollArea className="flex-1">
              <div className="px-1.5 pb-2">
                {loading && files.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    正在索引目录…
                  </div>
                ) : flatMatches ? (
                  flatMatches.length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">
                      未找到匹配文件
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {flatMatches.map((entry) => {
                        const name = entry.path.split("/").pop() ?? entry.path;
                        const active = selectedFile?.path === entry.path;
                        return (
                          <button
                            key={entry.path}
                            type="button"
                            onClick={() => onOpenFile(entry)}
                            className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors cursor-pointer ${
                              active ? "bg-accent text-foreground font-medium" : "hover:bg-accent/60"
                            }`}
                          >
                            <FileIcon name={name} />
                            <span className="truncate">{name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : tree.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    暂无文件
                  </div>
                ) : (
                  <div className="space-y-0.5">{renderNodes(tree, 0)}</div>
                )}
              </div>
            </ScrollArea>
          </div>
        )}
      </div>
    </div>
  );
}
