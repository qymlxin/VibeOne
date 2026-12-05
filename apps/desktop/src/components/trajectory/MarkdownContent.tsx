import { useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, ExternalLink, FileCode2 } from "lucide-react";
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

/**
 * 统一的对话流 Markdown 渲染器：
 * - 优雅支持 GFM 表格、列表、任务清单、代码块一键复制；
 * - 智能拦截 `file://` 与工作区文件链接，点击直达右侧文件浏览器或系统打开；
 * - 安全渲染内嵌 base64 / 本地 / 远程预览图。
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
  onOpenFile?: (filePath: string) => void;
}) {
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
              return (
                <a
                  {...props}
                  href={targetHref}
                  onClick={(e) => {
                    e.preventDefault();
                    if (onOpenFile) {
                      onOpenFile(localPath);
                    } else {
                      void openExternalUrl(targetHref);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-background-subtle/80 px-1.5 py-0.5 text-[12.5px] font-medium text-foreground no-underline hover:bg-accent transition-colors align-baseline"
                  title={localPath}
                >
                  <FileCode2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span>{children}</span>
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
                className="inline-flex items-center gap-0.5 text-[#2f74ff] hover:underline"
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
          className="ml-1 inline-block h-4 w-1.5 align-middle rounded-xs bg-[#2f74ff] animate-pulse"
        />
      )}
    </div>
  );
}
