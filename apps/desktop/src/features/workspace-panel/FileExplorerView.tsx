import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  FolderOpen,
  PanelRight,
  RotateCw,
  Save,
  X,
} from "lucide-react";
import { MarkdownContent } from "@/components/trajectory/MarkdownContent";
import { Button } from "@/components/ui/button";
import { CodeEditor } from "@/components/ui/code-editor";
import { FileContextMenu, type FileContextMenuState } from "@/components/ui/file-context-menu";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import { PierreCodeView } from "@/components/ui/pierre-code";
import { PierreFileTree, type PierreTreeEntry } from "@/components/ui/pierre-file-tree";
import { ScrollArea } from "@/components/ui/scroll-area";
import { openExternalUrl, revealInFolder } from "@/lib/native";
import type { WorkspacePreviewFile, WorkspaceTreeEntry } from "@/lib/types";

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", ".git"]);

function fileBadgeMeta(filename: string): {
  lang: string;
  colorClass: string;
  kind: "code" | "json" | "text" | "image" | "html";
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
    case "htm":
      return { lang: "HTML", colorClass: "text-rose-500", kind: "html" };
    case "svg":
      return { lang: "SVG", colorClass: "text-emerald-500", kind: "image" };
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "ico":
      return { lang: ext.toUpperCase(), colorClass: "text-pink-500", kind: "image" };
    case "md":
    case "markdown":
    case "mdx":
      return { lang: "Markdown", colorClass: "text-slate-500", kind: "text" };
    case "sh":
    case "zsh":
      return { lang: "Shell", colorClass: "text-emerald-500", kind: "code" };
    default:
      return { lang: ext ? ext.toUpperCase() : "TEXT", colorClass: "text-muted-foreground", kind: "text" };
  }
}

/** 构造安全自适应 SVG 渲染画布文档（完整支持 SMIL / CSS / 内嵌 JS 动画） */
function buildSvgSrcDoc(svgMarkup: string, canvasBg: "checker" | "light" | "dark"): string {
  const bgStyle =
    canvasBg === "light"
      ? "background: #ffffff;"
      : canvasBg === "dark"
        ? "background: #0e1116;"
        : "background-color: #f3f4f6; background-image: linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%); background-size: 16px 16px; background-position: 0 0, 0 8px, 8px -8px, -8px 0;";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      height: 100%;
      overflow: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      ${bgStyle}
    }
    svg {
      max-width: 100%;
      max-height: 100%;
      height: auto;
      display: block;
    }
  </style>
</head>
<body>${svgMarkup}</body>
</html>`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 全能应用内文件浏览器与双模预览器：
 * - SVG（含动画与重播/画布底色切换）、HTML（沙盒交互预览）、Markdown（GFM 渲染）、图片（高清画布）均默认应用内预览；
 * - 任意可预览文件均可一键切换「预览 | 源码」查看 Shiki 高亮原文件内容；
 * - 支持「系统默认应用打开」「在访达中显示」以及文件树右键菜单。
 */
export function FileExplorerView({
  workspaceName,
  files,
  selectedFile,
  preferredViewMode = "preview",
  loading,
  errorMessage,
  canSaveArtifact,
  onOpenFile,
  onOpenPath,
  onCloseFile,
  onSaveArtifact,
  onSaveFile,
}: {
  workspaceName?: string;
  files: WorkspaceTreeEntry[];
  selectedFile: WorkspacePreviewFile | null;
  preferredViewMode?: "preview" | "source";
  loading: boolean;
  errorMessage?: string | null;
  canSaveArtifact: boolean;
  onOpenFile: (entry: WorkspaceTreeEntry, mode?: "preview" | "source") => void;
  onOpenPath?: (filePath: string, mode?: "preview" | "source") => void;
  onCloseFile: () => void;
  onSaveArtifact: (path: string, content: string) => Promise<void>;
  onSaveFile?: (path: string, content: string) => Promise<void>;
}) {
  const [treeOpen, setTreeOpen] = useState(true);
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<"preview" | "source">(preferredViewMode);
  const [svgBg, setSvgBg] = useState<"checker" | "light" | "dark">("checker");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [ctxMenu, setCtxMenu] = useState<FileContextMenuState | null>(null);
  const [draftContent, setDraftContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [savingFile, setSavingFile] = useState(false);
  const autoOpenedRef = useRef<string | null>(null);

  const canRichPreview =
    selectedFile !== null &&
    (selectedFile.previewType === "svg" ||
      selectedFile.previewType === "html" ||
      selectedFile.previewType === "markdown" ||
      selectedFile.previewType === "image");

  const hasTextSource = selectedFile !== null && selectedFile.previewType !== "image";

  // 每次切换文件或外部显式指定视图模式时，智能选中「预览」或「源码」
  useEffect(() => {
    if (!selectedFile) return;
    if (selectedFile.previewType === "image") {
      setViewMode("preview");
    } else if (selectedFile.previewType === "code") {
      setViewMode("source");
    } else {
      setViewMode(preferredViewMode);
    }
    const nextText = selectedFile.content ?? "";
    setDraftContent(nextText);
    setSavedContent(nextText);
    setReloadNonce((n) => n + 1);
  }, [selectedFile?.path, selectedFile?.previewType, selectedFile?.content, preferredViewMode]);

  const pierreTreeEntries = useMemo<PierreTreeEntry[]>(
    () =>
      files
        .filter(
          (f) => !f.path.split("/").some((p) => IGNORED_NAMES.has(p))
        )
        .map((f) => ({
          path: f.path,
          isDir: f.isDir,
        })),
    [files]
  );

  // 切换工作区时重置自动打开记录
  useEffect(() => {
    autoOpenedRef.current = null;
  }, [workspaceName]);

  // 首次进入工作区自动打开首个核心文件
  useEffect(() => {
    if (selectedFile || files.length === 0 || errorMessage) return;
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

  const rawText = draftContent;
  const isDirty = Boolean(
    selectedFile && hasTextSource && onSaveFile && draftContent !== savedContent
  );
  const lineCount = rawText ? rawText.split("\n").length : selectedFile?.totalLines ?? 0;

  const handleSaveCurrentFile = async () => {
    if (!selectedFile || !onSaveFile || !isDirty || savingFile) return;
    setSavingFile(true);
    try {
      await onSaveFile(selectedFile.path, draftContent);
      setSavedContent(draftContent);
    } finally {
      setSavingFile(false);
    }
  };
  const selectedFileName = selectedFile?.path.split("/").pop() ?? "";
  const selectedMeta = selectedFile ? fileBadgeMeta(selectedFile.path) : null;
  const openExternalTarget = selectedFile?.absolutePath || selectedFile?.path || "";

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-background">
      {/* 次级文件操作栏：原版 .file-tabbar + 预览/源码分段切换 + 外部打开 + 目录树开关 */}
      <div className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-border px-3 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {selectedFile ? (
            <>
              <FileTypeIcon path={selectedFileName} size={13} />
              <span
                className="truncate font-medium text-foreground"
                title={selectedFile.absolutePath || selectedFile.path}
              >
                {selectedFileName}
              </span>
              {isDirty && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                  title="有未保存改动（⌘S 保存）"
                />
              )}
              {selectedMeta && (
                <span className="hidden md:inline text-[10.5px] text-muted-foreground font-mono shrink-0">
                  {selectedMeta.lang}
                  {selectedFile.previewType === "image"
                    ? ` · ${formatBytes(selectedFile.size)}`
                    : ` · ${lineCount} 行`}
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">选择文件进行应用内预览或查看源码</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isDirty && (
            <button
              type="button"
              disabled={savingFile}
              onClick={() => void handleSaveCurrentFile()}
              className="inline-flex h-6 items-center gap-1 rounded-md bg-foreground px-2 text-[11px] font-medium text-background hover:opacity-90 disabled:opacity-50 cursor-pointer"
              title="保存修改到磁盘 (⌘S)"
            >
              <Save className="h-3 w-3" />
              <span>{savingFile ? "保存中…" : "保存"}</span>
            </button>
          )}
          {/* 预览 / 源码一键切换（对 SVG / HTML / Markdown 文件展示） */}
          {selectedFile && canRichPreview && hasTextSource && (
            <div className="inline-flex items-center rounded-md border border-border bg-background-subtle p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("preview")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer ${
                  viewMode === "preview"
                    ? "bg-surface text-foreground font-medium shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Eye className="h-3 w-3" />
                预览
              </button>
              <button
                type="button"
                onClick={() => setViewMode("source")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer ${
                  viewMode === "source"
                    ? "bg-surface text-foreground font-medium shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Code2 className="h-3 w-3" />
                源码
              </button>
            </div>
          )}

          {/* SVG / HTML 预览辅助控制（重播动画 / 刷新 / SVG 底色切换） */}
          {selectedFile &&
            viewMode === "preview" &&
            (selectedFile.previewType === "svg" || selectedFile.previewType === "html") && (
              <>
                {selectedFile.previewType === "svg" && (
                  <button
                    type="button"
                    onClick={() =>
                      setSvgBg((prev) =>
                        prev === "checker" ? "light" : prev === "light" ? "dark" : "checker"
                      )
                    }
                    className="rounded-md border border-border px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    title="切换画布背景（透明网格 / 浅白 / 深暗）"
                  >
                    {svgBg === "checker" ? "网格" : svgBg === "light" ? "浅底" : "深底"}
                  </button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  title={selectedFile.previewType === "svg" ? "重播 SVG 动画" : "刷新预览"}
                  aria-label="刷新预览"
                >
                  <RotateCw className="h-3 w-3" />
                </Button>
              </>
            )}

          {selectedFile && (
            <>
              {hasTextSource && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    void navigator.clipboard.writeText(rawText);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  title={copied ? "已复制原文件内容" : "复制原文件内容"}
                  aria-label="复制文件内容"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                </Button>
              )}

              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                onClick={() => void openExternalUrl(openExternalTarget)}
                title="使用系统默认应用打开"
                aria-label="使用其他应用打开"
              >
                <ExternalLink className="h-3 w-3" />
              </Button>

              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                onClick={() => void revealInFolder(openExternalTarget)}
                title="在访达 (Finder) 中显示"
                aria-label="在访达中显示"
              >
                <FolderOpen className="h-3 w-3" />
              </Button>

              {canSaveArtifact && hasTextSource && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  onClick={() => void onSaveArtifact(selectedFile.path, rawText)}
                  title="保存为会话产物"
                  aria-label="保存为会话产物"
                >
                  <BookmarkPlus className="h-3 w-3" />
                </Button>
              )}

              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                onClick={onCloseFile}
                title="关闭预览"
                aria-label="关闭预览"
              >
                <X className="h-3 w-3" />
              </Button>
            </>
          )}

          <Button
            size="icon"
            variant={treeOpen ? "secondary" : "ghost"}
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            onClick={() => setTreeOpen((v) => !v)}
            title={treeOpen ? "收起目录树" : "展开目录树"}
            aria-label="切换目录树"
          >
            <PanelRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* 左右双栏主体：左侧全能预览/源码主视区，右侧可折叠目录树 */}
      <div className="flex flex-1 min-h-0">
        <div className="flex flex-1 min-w-0 flex-col overflow-hidden bg-code-bg">
          {loading && !selectedFile ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
              <RotateCw className="h-4 w-4 animate-spin opacity-60" />
              <p>正在读取文件内容…</p>
            </div>
          ) : errorMessage && !selectedFile ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-destructive">
              <FileCode2 className="h-6 w-6 opacity-60" />
              <p className="max-w-md break-all">{errorMessage}</p>
            </div>
          ) : !selectedFile ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground">
              <FileCode2 className="mb-2 h-6 w-6 opacity-40" />
              <p>点击对话链接或右侧目录树即可在应用内预览 SVG / HTML / Markdown / 图片与源码</p>
            </div>
          ) : viewMode === "preview" && selectedFile.previewType === "svg" ? (
            <iframe
              key={`svg-${selectedFile.path}-${svgBg}-${reloadNonce}`}
              title={`SVG 预览 - ${selectedFileName}`}
              sandbox="allow-scripts"
              srcDoc={buildSvgSrcDoc(rawText, svgBg)}
              className="h-full w-full flex-1 border-0"
            />
          ) : viewMode === "preview" && selectedFile.previewType === "html" ? (
            <iframe
              key={`html-${selectedFile.path}-${reloadNonce}`}
              title={`HTML 预览 - ${selectedFileName}`}
              sandbox="allow-scripts allow-forms allow-modals"
              srcDoc={rawText}
              className="h-full w-full flex-1 border-0 bg-white"
            />
          ) : viewMode === "preview" && selectedFile.previewType === "markdown" ? (
            <ScrollArea className="flex-1 bg-surface">
              <div className="mx-auto max-w-3xl px-5 py-4">
                <MarkdownContent
                  content={rawText}
                  onOpenFile={(target, mode) => onOpenPath?.(target, mode)}
                />
              </div>
            </ScrollArea>
          ) : selectedFile.previewType === "image" && selectedFile.dataUrl ? (
            <div className="flex flex-1 flex-col items-center justify-center overflow-auto p-4">
              <img
                src={selectedFile.dataUrl}
                alt={selectedFileName}
                className="max-h-full max-w-full rounded-lg border border-border object-contain shadow-sm"
              />
            </div>
          ) : onSaveFile ? (
            <div className="flex-1 min-h-0 overflow-hidden">
              <CodeEditor
                path={selectedFile.path}
                value={draftContent}
                onChange={setDraftContent}
                onSave={() => void handleSaveCurrentFile()}
              />
            </div>
          ) : rawText ? (
            <div className="flex-1 overflow-auto">
              <PierreCodeView path={selectedFile.path} content={rawText} />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              （空文件）
            </div>
          )}
        </div>

        {/* 右侧 1:1 原版 `@pierre/trees` 专业彩色图标文件树 */}
        {treeOpen && (
          <PierreFileTree
            entries={pierreTreeEntries}
            selectedPath={selectedFile?.path ?? null}
            filter={filter}
            onFilterChange={setFilter}
            onSelectFile={(entry) =>
              onOpenFile(
                {
                  path: entry.path,
                  name: entry.path.split("/").pop() ?? entry.path,
                  isDir: false,
                  size: 0,
                },
                "preview"
              )
            }
            heading={workspaceName || "项目文件"}
            width={208}
          />
        )}
      </div>

      {/* 底部原版 `.panel-status` */}
      <footer className="flex h-[26px] shrink-0 items-center justify-between border-t border-border bg-[var(--sidebar)] px-3 text-[10.5px] text-muted-foreground">
        <span className="truncate font-mono">
          {selectedFile ? selectedFile.path : workspaceName || "工作区文件"}
        </span>
        <span className="shrink-0">
          {selectedFile ? "只读预览" : "项目文件"}
        </span>
      </footer>

      <FileContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onOpenInApp={(fp, mode) => {
          if (onOpenPath) {
            onOpenPath(fp, mode);
          } else {
            onOpenFile({ path: fp, name: fp.split("/").pop() ?? fp, isDir: false, size: 0 }, mode);
          }
        }}
      />
    </div>
  );
}
