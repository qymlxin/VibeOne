import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ExternalLink,
  Loader2,
  RotateCw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import {
  AnnotateDuotoneIcon,
  FilesDuotoneIcon,
  GitDiffDuotoneIcon,
  TerminalDuotoneIcon,
} from "@/components/ui/modern-icons";
import {
  browserAction,
  browserLayout,
  browserOpen,
  isDesktopRuntime,
  listenBrowserState,
  openExternalUrl,
  type BrowserBounds,
} from "@/lib/native";
import type { WebAnnotationItem } from "@/lib/types";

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
  initialUrl,
  onConsumeInitialUrl,
  onChooseTool,
  onSendAnnotations,
}: {
  visible: boolean;
  initialUrl?: string | null;
  onConsumeInitialUrl?: () => void;
  onChooseTool?: (kind: "changes" | "files" | "terminal") => void;
  onSendAnnotations?: (items: WebAnnotationItem[]) => void;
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

  // 可视化「圈选批注」模式状态
  const [annotateMode, setAnnotateMode] = useState(false);
  const [annotations, setAnnotations] = useState<WebAnnotationItem[]>([]);
  const [draftPin, setDraftPin] = useState<{
    xPct: number;
    yPct: number;
    label: string;
    note: string;
  } | null>(null);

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
      // 批注模式下隐藏原生顶层 WebContentsView 或保持可标注（Web 模式下通过 iframe + 叠加层完美呈现）
      const shown =
        isVisible &&
        !annotateMode &&
        Boolean(el && el.offsetWidth > 8 && el.offsetHeight > 8);
      void browserLayout(viewIdRef.current, measureBounds(), shown);
    },
    [nativeMode, measureBounds, annotateMode]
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
      setDraftPin(null);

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

  // 支持外部（如右侧 + 新标签页）直接传入 URL 打开
  useEffect(() => {
    if (initialUrl) {
      void navigateTo(initialUrl);
      onConsumeInitialUrl?.();
    }
  }, [initialUrl, navigateTo, onConsumeInitialUrl]);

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

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!annotateMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.max(4, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(6, Math.min(92, ((e.clientY - rect.top) / rect.height) * 100));
    const regionHint =
      yPct < 22 ? "顶部导航/页眉区域" : yPct > 78 ? "底部操作区域" : xPct < 30 ? "左侧栏区域" : "页面主内容区域";
    setDraftPin({
      xPct,
      yPct,
      label: `区域 #${annotations.length + 1} (${regionHint})`,
      note: "",
    });
  };

  const commitDraftPin = () => {
    if (!draftPin) return;
    const item: WebAnnotationItem = {
      id: Date.now() + Math.floor(Math.random() * 10000),
      url: currentUrl || "about:blank",
      label: draftPin.label,
      selector: `viewport(${Math.round(draftPin.xPct)}%, ${Math.round(draftPin.yPct)}%)`,
      note: draftPin.note.trim() || "请优化此处视觉与交互细节",
      xPercent: draftPin.xPct,
      yPercent: draftPin.yPct,
    };
    setAnnotations((prev) => [...prev, item]);
    setDraftPin(null);
  };

  const handleSendToChat = () => {
    if (annotations.length === 0) return;
    onSendAnnotations?.(annotations);
    setAnnotations([]);
    setDraftPin(null);
    setAnnotateMode(false);
  };

  return (
    <div className={visible ? "flex flex-1 min-h-0 flex-col bg-background" : "hidden"}>
      {/* 顶部现代胶囊地址栏 + 可视化「圈选批注」开关 */}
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

        {/* 圈选批注开关（呼应 Codex 浏览器可视化注释模式） */}
        <button
          type="button"
          disabled={!currentUrl}
          onClick={() => {
            setAnnotateMode((v) => !v);
            setDraftPin(null);
          }}
          title="开启可视化网页圈选批注：点击网页任意区域标注并一键发送到对话"
          aria-label="圈选批注模式"
          className={`inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
            annotateMode
              ? "border-primary bg-primary text-primary-foreground shadow-xs"
              : "border-border bg-surface text-foreground/85 hover:border-primary/40 hover:text-primary"
          }`}
        >
          <AnnotateDuotoneIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">圈选批注</span>
        </button>

        <input
          aria-label="预览网址"
          value={inputUrl}
          onChange={(e) => setInputUrl(e.target.value)}
          placeholder="搜索或输入网址（如 localhost:5174）"
          className="min-w-0 flex-1 h-[32px] rounded-full border border-border bg-accent/60 px-3.5 text-[12px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-primary focus:bg-background transition-colors"
        />

        <button
          type="submit"
          className="inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-2.5 text-[11.5px] font-medium text-foreground hover:bg-accent cursor-pointer"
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
          <span className="truncate">
            {annotateMode
              ? "批注模式已开启 · 点击页面任意区域添加可视化标注"
              : loadState === "loading"
                ? "正在加载网页…"
                : loadState === "error"
                  ? "网页加载失败"
                  : nativeMode
                    ? "加载完成 · Electron 原生内嵌浏览器"
                    : "已加载预览"}
          </span>
          <button
            type="button"
            onClick={() => void openExternalUrl(currentUrl)}
            className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline cursor-pointer"
          >
            外部打开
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

      {/* 视图容器 */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        {!currentUrl ? (
          <section className="flex-1 overflow-auto px-5 py-6">
            <div className="mx-auto max-w-[460px] space-y-4">
              <div className="space-y-1">
                <h2 className="text-[13.5px] font-semibold tracking-tight text-foreground">
                  内置网页预览与可视化批注
                </h2>
                <p className="text-[11.5px] text-muted-foreground">
                  输入本地开发服务器或目标网址，开启「圈选批注」即可把页面问题直接发送到对话。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_URLS.map((item) => (
                  <button
                    key={item.url}
                    type="button"
                    onClick={() => void navigateTo(item.url)}
                    className="rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-mono text-muted-foreground hover:border-primary/40 hover:text-primary transition-colors cursor-pointer"
                  >
                    {item.url}
                  </button>
                ))}
              </div>

              <div className="pt-2 space-y-2">
                <div className="text-[11.5px] font-medium text-muted-foreground">
                  或快速切换工作台工具
                </div>
                <div className="grid gap-2">
                  {[
                    {
                      id: "files" as const,
                      title: "文件预览",
                      desc: "@pierre/trees 目录树 · SVG / HTML / Markdown 与源码高亮",
                      icon: FilesDuotoneIcon,
                      tint: "bg-primary/10 text-primary",
                    },
                    {
                      id: "changes" as const,
                      title: "Git Diff",
                      desc: "@pierre/diffs 实时代码差异审阅与文件统计",
                      icon: GitDiffDuotoneIcon,
                      tint: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
                    },
                    {
                      id: "terminal" as const,
                      title: "集成终端",
                      desc: "本地交互式 PTY Shell，实时与工作区联动",
                      icon: TerminalDuotoneIcon,
                      tint: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
                    },
                  ].map((tool) => {
                    const Icon = tool.icon;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => onChooseTool?.(tool.id)}
                        className="group flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-border bg-surface px-3.5 py-2.5 text-left transition-all hover:border-primary/35 hover:bg-surface-elevated cursor-pointer"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tool.tint}`}
                        >
                          <Icon className="h-4.5 w-4.5" />
                        </span>
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <strong className="truncate text-[13px] font-semibold text-foreground">
                            {tool.title}
                          </strong>
                          <small className="truncate text-[11px] text-muted-foreground">
                            {tool.desc}
                          </small>
                        </span>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        ) : nativeMode && !annotateMode ? (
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

        {/* 可视化圈选批注叠加层 */}
        {currentUrl && annotateMode && (
          <div
            role="presentation"
            onClick={handleOverlayClick}
            className="absolute inset-0 z-20 cursor-crosshair bg-primary/[0.04] ring-2 ring-inset ring-primary/45"
          >
            {/* 顶部引导提示气泡 */}
            {annotations.length === 0 && !draftPin && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-primary px-3.5 py-1 text-[11.5px] font-medium text-white shadow-lg">
                点击网页任意区域即可打点批注，完成后一键发送到对话
              </div>
            )}

            {/* 已保存的编号标点 */}
            {annotations.map((ann, idx) => (
              <div
                key={ann.id}
                onClick={(e) => e.stopPropagation()}
                style={{
                  left: `${ann.xPercent ?? 50}%`,
                  top: `${ann.yPercent ?? 50}%`,
                }}
                className="group/pin absolute -translate-x-1/2 -translate-y-1/2"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-[11.5px] font-bold text-white shadow-lg ring-2 ring-white">
                  {idx + 1}
                </div>
                <div className="absolute left-8 top-0 z-30 flex min-w-[160px] max-w-[230px] items-center justify-between gap-2 rounded-xl border border-border bg-surface/95 px-2.5 py-1.5 text-[11px] text-foreground shadow-xl backdrop-blur-md">
                  <span className="truncate">{ann.note}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAnnotations((prev) => prev.filter((x) => x.id !== ann.id))
                    }
                    className="shrink-0 text-muted-foreground hover:text-destructive cursor-pointer"
                    aria-label="删除此标点"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}

            {/* 正在输入的临时标点气泡 */}
            {draftPin && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  left: `${Math.min(72, Math.max(12, draftPin.xPct))}%`,
                  top: `${Math.min(78, Math.max(12, draftPin.yPct))}%`,
                }}
                className="absolute z-30 -translate-x-1/2 -translate-y-1/2"
              >
                <div className="flex items-center gap-1.5 rounded-full border border-white/15 bg-[#181b22]/95 px-3 py-1.5 text-white shadow-2xl backdrop-blur-md">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10.5px] font-bold">
                    {annotations.length + 1}
                  </span>
                  <input
                    autoFocus
                    value={draftPin.note}
                    onChange={(e) =>
                      setDraftPin((prev) =>
                        prev ? { ...prev, note: e.target.value } : null
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitDraftPin();
                      } else if (e.key === "Escape") {
                        setDraftPin(null);
                      }
                    }}
                    placeholder="添加批注说明..."
                    className="w-40 bg-transparent text-[12px] text-white placeholder:text-white/55 outline-none"
                  />
                  <button
                    type="button"
                    onClick={commitDraftPin}
                    aria-label="确认批注"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-white hover:opacity-90 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraftPin(null)}
                    aria-label="取消批注"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/65 hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* 底部悬浮胶囊控制条（Codex 同款暗黑胶囊 dock） */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-white/12 bg-[#161921]/95 px-3.5 py-1.5 text-[11.5px] text-white shadow-2xl backdrop-blur-md"
            >
              <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                正在批注 · {annotations.length}
              </span>
              <span className="h-3.5 w-px shrink-0 bg-white/15" />
              <button
                type="button"
                disabled={annotations.length === 0}
                onClick={() => setAnnotations([])}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-white/75 hover:bg-white/10 hover:text-white disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3 w-3 shrink-0" />
                清空
              </button>
              <button
                type="button"
                disabled={annotations.length === 0}
                onClick={handleSendToChat}
                className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                <Send className="h-3 w-3" />
                发送到对话
              </button>
              <button
                type="button"
                onClick={() => {
                  setAnnotateMode(false);
                  setDraftPin(null);
                }}
                aria-label="退出批注模式"
                className="flex h-6 w-6 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
