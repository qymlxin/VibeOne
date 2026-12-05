import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ExternalLink,
  Folder,
  GitBranch,
  Loader2,
  RotateCw,
  Terminal,
} from "lucide-react";
import {
  browserAction,
  browserLayout,
  browserOpen,
  isDesktopRuntime,
  listenBrowserState,
  openExternalUrl,
  type BrowserBounds,
} from "@/lib/native";

const QUICK_URLS = [
  { label: "Vite 5173", url: "http://127.0.0.1:5173" },
  { label: "Vite 5174", url: "http://127.0.0.1:5174" },
  { label: "Next 3000", url: "http://127.0.0.1:3000" },
  { label: "Preview 4173", url: "http://127.0.0.1:4173" },
];

function normalizeDisplayUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes("://")) return trimmed;
  if (trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

export function BrowserView({
  visible,
  onChooseTool,
}: {
  visible: boolean;
  onChooseTool?: (kind: "changes" | "files" | "terminal") => void;
}) {
  const nativeMode = isDesktopRuntime();
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const viewIdRef = useRef<string>(`webview-${crypto.randomUUID().slice(0, 8)}`);
  const openedRef = useRef(false);

  const [inputUrl, setInputUrl] = useState("");
  const [currentUrl, setCurrentUrl] = useState("");
  const [loadState, setLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [iframeKey, setIframeKey] = useState(0);

  const measureBounds = useCallback((): BrowserBounds => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    return {
      x: Math.max(0, rect?.x ?? 0),
      y: Math.max(0, rect?.y ?? 0),
      width: Math.max(1, rect?.width ?? 1),
      height: Math.max(1, rect?.height ?? 1),
    };
  }, []);

  const syncLayout = useCallback(
    (isVisible: boolean) => {
      if (!nativeMode || !openedRef.current) return;
      const el = surfaceRef.current;
      const shown = isVisible && Boolean(el && el.offsetWidth > 8 && el.offsetHeight > 8);
      void browserLayout(viewIdRef.current, measureBounds(), shown);
    },
    [nativeMode, measureBounds]
  );

  // 监听原生 Webview 导航与加载状态
  useEffect(() => {
    if (!nativeMode) return;
    let disposed = false;
    const p = listenBrowserState((id, state, url) => {
      if (disposed || id !== viewIdRef.current) return;
      if (state === "loading") setLoadState("loading");
      else if (state === "ready") setLoadState("ready");
      if (url) {
        setCurrentUrl(url);
        setInputUrl(url);
      }
    });
    return () => {
      disposed = true;
      void p.then((u) => u());
    };
  }, [nativeMode]);

  // 监听尺寸、窗口变化及侧栏拖拽事件，精准同步原生 WebContentsView 坐标
  useEffect(() => {
    if (!nativeMode || !surfaceRef.current) return;
    let dragging = false;
    const update = () => syncLayout(visible && !dragging);
    const observer = new ResizeObserver(update);
    observer.observe(surfaceRef.current);
    const onResizeGesture = (ev: Event) => {
      const detail = (ev as CustomEvent<{ active?: boolean }>).detail;
      dragging = Boolean(detail?.active);
      update();
    };
    window.addEventListener("resize", update);
    window.addEventListener("vibeone:panel-resize", onResizeGesture);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("vibeone:panel-resize", onResizeGesture);
    };
  }, [nativeMode, visible, syncLayout]);

  // 组件卸载时释放原生 WebContentsView
  useEffect(() => {
    const id = viewIdRef.current;
    return () => {
      if (nativeMode && openedRef.current) {
        void browserAction(id, "close").catch(() => {});
        openedRef.current = false;
      }
    };
  }, [nativeMode]);

  const navigateTo = useCallback(
    async (raw: string) => {
      const normalized = normalizeDisplayUrl(raw);
      if (!normalized) return;
      setErrorMsg("");
      setInputUrl(normalized);
      setCurrentUrl(normalized);
      setLoadState("loading");

      if (nativeMode) {
        try {
          if (!openedRef.current) {
            await browserOpen(viewIdRef.current, normalized, measureBounds());
            openedRef.current = true;
            syncLayout(visible);
          } else {
            await browserAction(viewIdRef.current, "navigate", normalized);
            syncLayout(visible);
          }
        } catch (err) {
          setLoadState("error");
          setErrorMsg(String(err));
        }
      } else {
        setIframeKey((k) => k + 1);
        setLoadState("ready");
      }
    },
    [nativeMode, measureBounds, syncLayout, visible]
  );

  const handleAction = async (action: "back" | "forward" | "reload") => {
    if (!currentUrl) return;
    if (nativeMode && openedRef.current) {
      await browserAction(viewIdRef.current, action).catch((err) => {
        setErrorMsg(String(err));
      });
    } else if (action === "reload") {
      setIframeKey((k) => k + 1);
    }
  };

  return (
    <div className={visible ? "flex flex-1 min-h-0 flex-col bg-background" : "hidden"}>
      {/* 1:1 复刻原版 `.browser-toolbar`（胶囊圆角地址栏 + 极简按钮） */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void navigateTo(inputUrl);
        }}
        className="flex items-center gap-1.5 border-b border-border bg-background px-3 py-2 shrink-0"
      >
        <button
          type="button"
          disabled={!currentUrl}
          onClick={() => void handleAction("back")}
          aria-label="后退"
          title="后退"
          className="inline-flex h-[30px] w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!currentUrl}
          onClick={() => void handleAction("forward")}
          aria-label="前进"
          title="前进"
          className="inline-flex h-[30px] w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>

        <input
          aria-label="预览网址"
          value={inputUrl}
          onChange={(e) => setInputUrl(e.target.value)}
          placeholder="搜索或输入网址（如 localhost:5174）"
          className="min-w-0 flex-1 h-[33px] rounded-[18px] border border-border bg-accent/60 px-3.5 text-[12px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-primary focus:bg-background transition-colors"
        />

        <button
          type="submit"
          className="inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-2.5 text-[11.5px] text-foreground hover:bg-accent cursor-pointer"
        >
          打开
        </button>

        <button
          type="button"
          disabled={!currentUrl}
          onClick={() => void handleAction("reload")}
          aria-label="刷新页面"
          title="刷新页面"
          className="inline-flex h-[30px] w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
        >
          {loadState === "loading" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          ) : (
            <RotateCw className="h-3.5 w-3.5" />
          )}
        </button>
      </form>

      {currentUrl && (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border bg-[var(--sidebar)] px-3.5 text-[11px] text-muted-foreground">
          <span>
            {loadState === "loading"
              ? "正在加载网页…"
              : loadState === "error"
                ? "网页加载失败"
                : nativeMode
                  ? "加载完成 · Electron 原生 WebContentsView 承载"
                  : "已加载预览"}
          </span>
          <button
            type="button"
            onClick={() => void openExternalUrl(currentUrl)}
            className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
          >
            在浏览器打开
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="border-b border-destructive/25 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          {errorMsg}
        </div>
      )}

      {/* 视图容器：空地址态 1:1 复刻原版 `ContextStart` 工具启动卡片 */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {!currentUrl ? (
          <section className="flex-1 overflow-auto px-6 py-7">
            <div className="max-w-[460px] space-y-4">
              <h2 className="text-[13px] font-semibold tracking-tight text-foreground">
                工具
              </h2>
              <div className="grid gap-2.5">
                {[
                  {
                    id: "changes" as const,
                    title: "变更",
                    desc: "使用 @pierre/diffs 审阅工作区真实 Git 差异与统计",
                    icon: GitBranch,
                  },
                  {
                    id: "files" as const,
                    title: "文件",
                    desc: "使用 @pierre/trees 浏览项目目录，应用内预览代码、SVG、HTML 与 Markdown",
                    icon: Folder,
                  },
                  {
                    id: "terminal" as const,
                    title: "终端",
                    desc: "使用 @xterm/xterm 打开与当前工作区绑定的原生交互 Shell",
                    icon: Terminal,
                  },
                ].map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => onChooseTool?.(tool.id)}
                      className="group flex min-h-[72px] w-full items-center gap-3.5 rounded-xl border border-border bg-[var(--sidebar)] px-4 py-3 text-left text-foreground transition-colors hover:bg-accent cursor-pointer"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground group-hover:text-foreground">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <strong className="truncate text-[13.5px] font-medium text-foreground">
                          {tool.title}
                        </strong>
                        <small className="truncate text-[11px] text-muted-foreground">
                          {tool.desc}
                        </small>
                      </span>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-2">
                {QUICK_URLS.map((item) => (
                  <button
                    key={item.url}
                    type="button"
                    onClick={() => void navigateTo(item.url)}
                    className="rounded-full border border-border px-2.5 py-1 text-[11px] font-mono text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
                  >
                    {item.url}
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : nativeMode ? (
          <div
            ref={surfaceRef}
            className="flex-1 min-h-0 w-full bg-surface"
            aria-label="原生内嵌网页视图"
          />
        ) : (
          <iframe
            key={iframeKey}
            title="工作区网页预览"
            src={currentUrl}
            className="flex-1 min-h-0 w-full border-0 bg-white"
          />
        )}
      </div>
    </div>
  );
}
