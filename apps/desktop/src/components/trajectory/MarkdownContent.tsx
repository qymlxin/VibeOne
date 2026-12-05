import { useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, ExternalLink, Eye, FileCode2, FileText, Globe, Image as ImageIcon } from "lucide-react";
import { FileContextMenu, type FileContextMenuState } from "@/components/ui/file-context-menu";
import { openExternalUrl } from "@/lib/native";
import { cn } from "@/lib/utils";

function CodeBlockWithCopy({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const rawText = String(children ?? "").replace(/\n$/, "");
  const langMatch = /language-([\w-]+)/.exec(className ?? "");
  const lang = langMatch?.[1] ?? "";

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(rawText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="group/code relative my-2 overflow-hidden rounded-xl border border-border bg-code-bg">
      <div className="flex items-center justify-between border-b border-border/70 px-3 py-1 text-[11px] text-muted-foreground">
        <span className="font-mono">{lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] hover:bg-accent hover:text-foreground cursor-pointer transition-colors"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-500" />
              已复制
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              复制
            </>
          )}
        </button>
      </div>
      <pre className="!my-0 !border-0 !rounded-none !bg-transparent overflow-x-auto p-3 text-[12px] leading-relaxed font-mono text-code-fg">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

/** 解析 file:// URI 或本地路径为纯净文件系统路径 */
function normalizeLocalHref(href: string): string | null {
  if (href.startsWith("file://")) {
    try {
      return decodeURIComponent(href.replace(/^file:\/\//, ""));
    } catch {
      return href.replace(/^file:\/\//, "");
    }
  }
  if (
    !href.startsWith("http://") &&
    !href.startsWith("https://") &&
    !href.startsWith("mailto:") &&
    !href.startsWith("#") &&
    (href.startsWith("/") || href.includes("/") || /\.[a-zA-Z0-9]{1,8}$/.test(href))
  ) {
    return href;
  }
  return null;
}

function getFileLinkMeta(localPath: string): { previewable: boolean; icon: "svg" | "html" | "md" | "img" | "code" } {
  const ext = localPath.includes(".")
    ? localPath.slice(localPath.lastIndexOf(".") + 1).toLowerCase()
    : "";
  if (ext === "svg") return { previewable: true, icon: "svg" };
  if (ext === "html" || ext === "htm") return { previewable: true, icon: "html" };
  if (ext === "md" || ext === "markdown" || ext === "mdx") return { previewable: true, icon: "md" };
  if (["png", "jpg", "jpeg", "gif", "webp", "ico", "bmp"].includes(ext)) {
    return { previewable: true, icon: "img" };
  }
  return { previewable: false, icon: "code" };
}

/**
 * 统一的对话流 Markdown 渲染器：
 * - 左键点击本地/产物文件链接：默认直接在 APP 内右侧工作区打开预览（SVG/HTML/Markdown/图片/源码）；
 * - 右键点击文件链接：弹出「应用内预览 / 查看源码 / 使用其他应用打开 / 在访达中显示 / 复制路径」菜单；
 * - 支持内嵌 base64 / 本地 / 远程预览图与代码块一键复制。
 */
export function MarkdownContent({
  content,
  streaming = false,
  className,
  onOpenFile,
}: {
  content: string;
  streaming?: boolean;
  className?: string;
  onOpenFile?: (filePath: string, mode?: "preview" | "source") => void;
}) {
  const [ctxMenu, setCtxMenu] = useState<FileContextMenuState | null>(null);

  return (
    <div className={cn("vibe-prose break-words", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => {
          if (
            url.startsWith("file://") ||
            url.startsWith("data:image/") ||
            (!url.includes(":") && !url.startsWith("//"))
          ) {
            return url;
          }
          return defaultUrlTransform(url);
        }}
        components={{
          a({ href, children, ...props }) {
            const targetHref = href ?? "";
            const localPath = normalizeLocalHref(targetHref);
            if (localPath) {
              const meta = getFileLinkMeta(localPath);
              const Icon =
                meta.icon === "html"
                  ? Globe
                  : meta.icon === "img" || meta.icon === "svg"
                    ? ImageIcon
                    : meta.icon === "md"
                      ? FileText
                      : FileCode2;

              return (
                <a
                  {...props}
                  href={targetHref}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenFile) {
                      onOpenFile(localPath, "preview");
                    } else {
                      void openExternalUrl(targetHref);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({
                      x: e.clientX,
                      y: e.clientY,
                      filePath: localPath,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-[12px] font-medium text-foreground no-underline shadow-2xs hover:border-primary/50 hover:bg-surface-elevated transition-colors align-baseline"
                  title={`${localPath}\n左键：应用内打开预览 · 右键：选择其他方式打开`}
                >
                  <Icon className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span>{children}</span>
                  {meta.previewable && (
                    <Eye className="h-3 w-3 text-muted-foreground/80 shrink-0" />
                  )}
                </a>
              );
            }
            return (
              <a
                {...props}
                href={targetHref}
                onClick={(e) => {
                  if (targetHref.startsWith("http://") || targetHref.startsWith("https://")) {
                    e.preventDefault();
                    void openExternalUrl(targetHref);
                  }
                }}
                className="inline-flex items-center gap-0.5 text-primary hover:underline"
              >
                <span>{children}</span>
                <ExternalLink className="h-3 w-3 opacity-70" />
              </a>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className: codeClass, children, ...props }) {
            const isBlock = Boolean(codeClass) || String(children).includes("\n");
            if (isBlock) {
              return <CodeBlockWithCopy className={codeClass}>{children}</CodeBlockWithCopy>;
            }
            return (
              <code
                {...props}
                className="rounded bg-accent/80 px-1.5 py-0.5 font-mono text-[12px] text-foreground"
              >
                {children}
              </code>
            );
          },
          img({ src, alt, ...props }) {
            return (
              <img
                {...props}
                src={src}
                alt={alt ?? "预览图"}
                loading="lazy"
                className="my-2 max-h-80 max-w-full rounded-xl border border-border bg-surface object-contain"
              />
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
      {streaming && (
        <span
          aria-label="正在流式生成"
          className="ml-1 inline-block h-4 w-1.5 align-middle rounded-xs bg-primary animate-pulse"
        />
      )}

      <FileContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onOpenInApp={onOpenFile}
      />
    </div>
  );
}
