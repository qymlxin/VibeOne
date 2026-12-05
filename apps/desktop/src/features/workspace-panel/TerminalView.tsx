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
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DaemonClient } from "@/lib/daemon";

interface TermTab {
  id: string;
  title: string;
  attempt: number;
}

function getXtermTheme(isDark: boolean) {
  const styles =
    typeof window !== "undefined"
      ? getComputedStyle(document.documentElement)
      : null;
  const bgVar = styles?.getPropertyValue("--bg").trim();
  const fgVar = styles?.getPropertyValue("--fg").trim();

  if (isDark) {
    const bg = bgVar || "#111318";
    const fg = fgVar || "#edf0f5";
    return {
      background: bg,
      foreground: fg,
      cursor: fg,
      cursorAccent: bg,
      selectionBackground: "#3564f566",
      black: "#1e2430",
      red: "#ff5c57",
      green: "#38c66b",
      yellow: "#f5b449",
      blue: "#527dff",
      magenta: "#c084fc",
      cyan: "#38bdf8",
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
  const bg = bgVar || "#ffffff";
  const fg = fgVar || "#111827";
  return {
    background: bg,
    foreground: fg,
    cursor: fg,
    cursorAccent: bg,
    selectionBackground: "rgba(53, 100, 245, 0.22)",
    black: "#111827",
    red: "#c62d29",
    green: "#18763b",
    yellow: "#b45309",
    blue: "#3564f5",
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

function XtermWsPane({
  client,
  tabId,
  attempt,
  workspacePath,
  visible,
  onRestart,
}: {
  client: DaemonClient;
  tabId: string;
  attempt: number;
  workspacePath: string;
  visible: boolean;
  onRestart: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let disposed = false;
    setError("");
    setClosed(false);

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

    const sendResize = () => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
      }
    };

    const doFit = () => {
      if (disposed || el.clientWidth < 32 || el.clientHeight < 32) return;
      try {
        fit.fit();
        sendResize();
      } catch {
        // 忽略隐藏态尺寸计算异常
      }
    };

    const rafId = requestAnimationFrame(doFit);

    const wsUrl = client.terminalWsUrl(
      workspacePath,
      Math.max(40, term.cols || 80),
      Math.max(12, term.rows || 24)
    );
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => {
      if (disposed) return;
      doFit();
      term.focus();
    };
    ws.onmessage = (ev) => {
      if (disposed) return;
      if (ev.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(ev.data));
      } else if (typeof ev.data === "string") {
        term.write(ev.data);
      }
    };
    ws.onerror = () => {
      if (!disposed) setError("Rust PTY WebSocket 连接异常，请确认 vibeone-daemon 运行正常");
    };
    ws.onclose = () => {
      if (!disposed) setClosed(true);
    };

    const dataDisposable = term.onData((chunk) => {
      if (!disposed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data: chunk }));
      }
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
      wsRef.current = null;
      try {
        ws.close();
      } catch {}
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
  }, [client, tabId, attempt, workspacePath]);

  useEffect(() => {
    if (visible && fitRef.current && termRef.current) {
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN && termRef.current) {
            ws.send(
              JSON.stringify({
                type: "resize",
                cols: termRef.current.cols,
                rows: termRef.current.rows,
              })
            );
          }
          termRef.current?.focus();
        } catch {
          // 忽略切换暂态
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
      <div className="flex h-[29px] shrink-0 items-center justify-between gap-2 border-b border-border bg-[var(--sidebar)] px-3 text-[10.5px] text-muted-foreground">
        <span className="truncate font-mono" title={workspacePath}>
          {workspacePath}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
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
            重连
          </Button>
        </div>
      )}

      {closed && !error && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5 text-xs text-muted-foreground">
          <span>Shell 会话已结束</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onRestart}>
            重新打开
          </Button>
        </div>
      )}

      <div
        ref={containerRef}
        className="flex-1 min-h-0 w-full overflow-hidden px-3 py-2.5 bg-background"
        aria-label="交互式终端画布"
      />
    </div>
  );
}

export function TerminalView({
  client,
  workspacePath,
  sessionId,
  visible,
}: {
  client: DaemonClient;
  workspacePath: string | null;
  sessionId: string | null;
  visible: boolean;
}) {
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

  if (!workspacePath) {
    return (
      <div className={visible ? "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground" : "hidden"}>
        请先选择或打开一个项目工作区以启动交互终端。
      </div>
    );
  }

  return (
    <div className={visible ? "flex flex-1 min-h-0 flex-col" : "hidden"}>
      {/* 终端多实例标签条 + CLI 互通快捷复制 */}
      <div className="flex items-center justify-between gap-1 border-b border-border bg-background-subtle px-2 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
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
            新建
          </Button>
        </div>

        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(attachCmd);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-mono text-muted-foreground hover:bg-surface hover:text-foreground transition-colors shrink-0 cursor-pointer"
          title={`复制终端互通命令：${attachCmd}`}
        >
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          {copied ? "已复制" : workspacePath.split("/").filter(Boolean).pop() || "终端"}
        </button>
      </div>

      {tabs.map((tab) => (
        <XtermWsPane
          key={`${tab.id}:${workspacePath}`}
          client={client}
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
