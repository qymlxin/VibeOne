import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Loader2,
  RotateCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

export function BrowserView({ visible }: { visible: boolean }) {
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
      {/* 浏览器地址栏 */}
      <div className="flex items-center gap-1 border-b border-border bg-surface px-2 py-1.5">
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0"
          disabled={!currentUrl}
          onClick={() => void handleAction("back")}
          aria-label="后退"
          title="后退"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0"
          disabled={!currentUrl}
          onClick={() => void handleAction("forward")}
          aria-label="前进"
          title="前进"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0"
          disabled={!currentUrl}
          onClick={() => void handleAction("reload")}
          aria-label="刷新页面"
          title="刷新页面"
        >
          {loadState === "loading" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          ) : (
            <RotateCw className="h-3.5 w-3.5" />
          )}
        </Button>

        <div className="relative flex-1 min-w-0">
          <Input
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void navigateTo(inputUrl);
            }}
            placeholder="输入本地服务或网页地址（如 localhost:5173）"
            className="h-7 bg-background-subtle pl-2.5 pr-12 text-xs font-mono"
          />
          <button
            type="button"
            onClick={() => void navigateTo(inputUrl)}
            className="absolute right-1 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-accent cursor-pointer"
          >
            前往
          </button>
        </div>

        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0"
          disabled={!currentUrl}
          onClick={() => currentUrl && void openExternalUrl(currentUrl)}
          aria-label="在系统浏览器中打开"
          title="在系统浏览器中打开"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="border-b border-destructive/25 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          {errorMsg}
        </div>
      )}

      {/* 视图容器 */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {!currentUrl ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-border bg-surface text-primary shadow-xs">
              <Globe className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-semibold">内嵌网页预览</h3>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
              {nativeMode
                ? "基于原生 Chromium WebContentsView 渲染，1:1 自适应容器宽高，无 iframe 跨域限制。"
                : "输入本地开发服务器地址快速预览页面效果。"}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
              {QUICK_URLS.map((item) => (
                <button
                  key={item.url}
                  type="button"
                  onClick={() => void navigateTo(item.url)}
                  className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-mono text-foreground hover:border-primary/50 hover:bg-accent/50 transition-colors cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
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
