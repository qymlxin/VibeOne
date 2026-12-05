import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  Check,
  Copy,
  Eraser,
  Plus,
  RotateCcw,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  isTauriRuntime,
  listenTerminalEvents,
  terminalClose,
  terminalOpen,
  terminalResize,
  terminalWrite,
} from "@/lib/native";

interface TermTab {
  id: string;
  title: string;
  attempt: number;
}

function getXtermTheme(isDark: boolean) {
  if (isDark) {
    return {
      background: "#0b101b",
      foreground: "#e2e8f0",
      cursor: "#60a5fa",
      cursorAccent: "#0b101b",
      selectionBackground: "rgba(79, 134, 247, 0.35)",
      black: "#1e293b",
      red: "#f87171",
      green: "#4ade80",
      yellow: "#fbbf24",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e2e8f0",
      brightBlack: "#64748b",
      brightRed: "#fca5a5",
      brightGreen: "#86efac",
      brightYellow: "#fde047",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#f8fafc",
    };
  }
  return {
    background: "#f8fafc",
    foreground: "#0f172a",
    cursor: "#2563eb",
    cursorAccent: "#ffffff",
    selectionBackground: "rgba(37, 99, 235, 0.22)",
    black: "#0f172a",
    red: "#dc2626",
    green: "#16a34a",
    yellow: "#b45309",
    blue: "#2563eb",
    magenta: "#7c3aed",
    cyan: "#0891b2",
    white: "#e2e8f0",
    brightBlack: "#64748b",
    brightRed: "#ef4444",
    brightGreen: "#22c55e",
    brightYellow: "#d97706",
    brightBlue: "#3b82f6",
    brightMagenta: "#8b5cf6",
    brightCyan: "#06b6d4",
    brightWhite: "#ffffff",
  };
}

function XtermPane({
  tabId,
  attempt,
  workspacePath,
  visible,
  onRestart,
}: {
  tabId: string;
  attempt: number;
  workspacePath: string;
  visible: boolean;
  onRestart: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  const [error, setError] = useState("");
  const [exited, setExited] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let disposed = false;
    let started = false;
    const ptyId = `${tabId}-${attempt}`;
    ptyIdRef.current = ptyId;
    setError("");
    setExited(null);

    const isDark = document.documentElement.classList.contains("dark");
    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Monaco, Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      scrollback: 5000,
      theme: getXtermTheme(isDark),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;

    const doFit = () => {
      if (disposed || el.clientWidth < 32 || el.clientHeight < 32) return;
      try {
        fit.fit();
        if (started) {
          void terminalResize(ptyId, term.cols, term.rows);
        }
      } catch {
        // 忽略隐藏态尺寸计算异常
      }
    };

    const rafId = requestAnimationFrame(doFit);

    let unlisten: (() => void) | null = null;
    const setup = async () => {
      try {
        unlisten = await listenTerminalEvents(
          (id, data, bytes) => {
            if (disposed || id !== ptyId) return;
            if (bytes && bytes.length > 0) {
              term.write(new Uint8Array(bytes));
            } else if (data) {
              term.write(data);
            }
          },
          (id, code) => {
            if (disposed || id !== ptyId) return;
            setExited(code ?? 0);
          }
        );
        if (disposed) return;
        await terminalOpen(workspacePath, Math.max(40, term.cols), Math.max(12, term.rows), ptyId);
        started = true;
        if (!disposed) {
          doFit();
          term.focus();
        }
      } catch (err) {
        if (!disposed) setError(String(err));
      }
    };
    void setup();

    let writeQueue = Promise.resolve();
    const dataDisposable = term.onData((chunk) => {
      writeQueue = writeQueue
        .then(async () => {
          if (started && !disposed) {
            await terminalWrite(ptyId, chunk);
          }
        })
        .catch((err) => {
          if (!disposed) setError(String(err));
        });
    });

    let resizingPanel = false;
    const resizeObserver = new ResizeObserver(() => {
      if (!resizingPanel) doFit();
    });
    resizeObserver.observe(el);

    const onPanelResize = (ev: Event) => {
      const active = Boolean((ev as CustomEvent<{ active?: boolean }>).detail?.active);
      resizingPanel = active;
      if (!active) doFit();
    };
    window.addEventListener("vibeone:panel-resize", onPanelResize);

    const themeObserver = new MutationObserver(() => {
      const darkNow = document.documentElement.classList.contains("dark");
      term.options.theme = getXtermTheme(darkNow);
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener("vibeone:panel-resize", onPanelResize);
      themeObserver.disconnect();
      dataDisposable.dispose();
      unlisten?.();
      termRef.current = null;
      fitRef.current = null;
      void terminalClose(ptyId);
      term.dispose();
    };
  }, [tabId, attempt, workspacePath]);

  useEffect(() => {
    if (visible && fitRef.current && termRef.current) {
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
          if (ptyIdRef.current && termRef.current) {
            void terminalResize(ptyIdRef.current, termRef.current.cols, termRef.current.rows);
          }
          termRef.current?.focus();
        } catch {
          // 忽略切换时暂态
        }
      });
    }
  }, [visible]);

  const clearTerminal = useCallback(() => {
    termRef.current?.clear();
    termRef.current?.focus();
  }, []);

  return (
    <div className={visible ? "flex flex-1 min-h-0 flex-col" : "hidden"}>
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface/60 px-3 py-1.5 text-[11px] text-muted-foreground">
        <span className="truncate font-mono" title={workspacePath}>
          {workspacePath}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6"
            onClick={clearTerminal}
            title="清空终端输出"
            aria-label="清空终端输出"
          >
            <Eraser className="h-3 w-3" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6"
            onClick={onRestart}
            title="重启 Shell"
            aria-label="重启 Shell"
          >
            <RotateCcw className="h-3 w-3" />
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span className="truncate">{error}</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onRestart}>
            重试
          </Button>
        </div>
      )}

      {exited !== null && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5 text-xs text-muted-foreground">
          <span>Shell 会话已退出（退出码 {exited}）</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onRestart}>
            重新打开
          </Button>
        </div>
      )}

      <div
        ref={containerRef}
        className="flex-1 min-h-0 w-full overflow-hidden p-2 bg-[#f8fafc] dark:bg-[#0b101b]"
        aria-label="交互式终端画布"
      />
    </div>
  );
}

export function TerminalView({
  workspacePath,
  sessionId,
  visible,
}: {
  workspacePath: string | null;
  sessionId: string | null;
  visible: boolean;
}) {
  const tauriMode = isTauriRuntime();
  const [tabs, setTabs] = useState<TermTab[]>([
    { id: "term-1", title: "zsh · 1", attempt: 0 },
  ]);
  const [activeId, setActiveId] = useState("term-1");
  const [copied, setCopied] = useState(false);

  const attachCmd = sessionId ? `vibeone attach ${sessionId}` : "vibeone list";

  const addTab = () => {
    const nextNum = tabs.length + 1;
    const id = `term-${Date.now()}`;
    setTabs((prev) => [...prev, { id, title: `zsh · ${nextNum}`, attempt: 0 }]);
    setActiveId(id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (activeId === id && next[0]) setActiveId(next[0].id);
      return next;
    });
  };

  const restartTab = (id: string) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === id ? { ...t, attempt: t.attempt + 1 } : t))
    );
  };

  if (!tauriMode) {
    return (
      <div className={visible ? "flex flex-1 min-h-0 flex-col p-4" : "hidden"}>
        <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <TerminalIcon className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">桌面与 CLI 实时互通终端</h3>
              <p className="text-xs text-muted-foreground">
                在 Tauri 桌面客户端中提供内置 `portable-pty` 交互终端；当前处于浏览器预览模式。
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>在系统终端中附着到当前会话：</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(attachCmd);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? "已复制" : "复制命令"}
              </button>
            </div>
            <pre className="rounded-lg border border-border bg-code-bg px-3 py-2.5 text-xs font-mono text-code-fg overflow-x-auto">
              {attachCmd}
            </pre>
          </div>
        </div>
      </div>
    );
  }

  if (!workspacePath) {
    return (
      <div className={visible ? "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground" : "hidden"}>
        请先选择或打开一个项目工作区以启动交互终端。
      </div>
    );
  }

  return (
    <div className={visible ? "flex flex-1 min-h-0 flex-col" : "hidden"}>
      {/* 终端多实例标签条 */}
      <div className="flex items-center gap-1 border-b border-border bg-background-subtle px-2 py-1.5 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div
              key={tab.id}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors shrink-0 ${
                active
                  ? "bg-surface text-foreground border border-border shadow-2xs"
                  : "text-muted-foreground hover:bg-surface/60"
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveId(tab.id)}
                className="inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    active ? "bg-emerald-500" : "bg-muted-foreground/40"
                  }`}
                />
                {tab.title}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => closeTab(tab.id)}
                  aria-label={`关闭 ${tab.title}`}
                  className="opacity-60 hover:opacity-100 hover:text-destructive cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground shrink-0"
          onClick={addTab}
        >
          <Plus className="h-3 w-3" />
          新建终端
        </Button>
      </div>

      {/* 各终端实例保持挂载以保留 Shell 状态 */}
      {tabs.map((tab) => (
        <XtermPane
          key={tab.id}
          tabId={tab.id}
          attempt={tab.attempt}
          workspacePath={workspacePath}
          visible={visible && tab.id === activeId}
          onRestart={() => restartTab(tab.id)}
        />
      ))}
    </div>
  );
}
