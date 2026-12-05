import { useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  FilePenLine,
  FolderSearch,
  Info,
  ListChecks,
  Loader2,
  Plug,
  Search,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { FileContextMenu, type FileContextMenuState } from "@/components/ui/file-context-menu";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import { PierrePatchView } from "@/components/ui/pierre-code";
import { cn, formatDuration } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";

export type ToolCallStep = Extract<TrajectoryStep, { kind: "tool_call" }>;
export type FileDiffStep = Extract<TrajectoryStep, { kind: "file_diff" }>;
export type NoticeStep = Extract<TrajectoryStep, { kind: "notice" }>;

function formatInputPreview(input: unknown): string {
  if (input === null || input === undefined) return "";
  if (typeof input === "string") return input.trim();
  if (typeof input === "object" && Object.keys(input as object).length === 0) return "";
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

/**
 * 智能探索折叠组（1:1 复刻批准稿，参考 Cursor / assistant-ui GroupedParts）：
 * - 自动归组连续的文件读取（read）与代码检索（search）操作，单行呈现汇总，展开后每行带彩色 FileTypeIcon 与耗时；
 * - 点击任意文件行左键直接在右侧 @pierre/diffs 文件预览打开，右键唤出多方式打开菜单。
 */
export function FileReadCluster({
  steps,
  onOpenFile,
}: {
  steps: ToolCallStep[];
  onOpenFile?: (path: string, mode?: "preview" | "source") => void;
}) {
  const hasRunning = steps.some((s) => s.status === "running");
  const [open, setOpen] = useState(hasRunning || steps.length <= 2);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<FileContextMenuState | null>(null);

  const readCount = steps.filter((s) => s.category === "read").length;
  const searchCount = steps.filter((s) => s.category === "search").length;
  const totalDuration = steps.reduce((acc, s) => acc + (s.durationMs || 0), 0);

  const summaryBits: string[] = [];
  if (readCount > 0) summaryBits.push(`读取 ${readCount} 个文件`);
  if (searchCount > 0) summaryBits.push(`搜索 ${searchCount} 次`);
  const summaryLabel = summaryBits.join("、") || `探索 ${steps.length} 项`;

  const selected = steps.find((s) => s.id === selectedId) ?? null;
  const selectedText = selected ? selected.output?.trim() || "" : "";

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group flex w-full items-center gap-2 rounded-[7px] px-1.5 py-0.5 text-left text-[12px] text-muted-foreground hover:bg-accent/60 hover:text-foreground cursor-pointer transition-colors"
      >
        <span className={cn("truncate flex-1", hasRunning && "vibe-shimmer")}>
          <strong className="font-medium text-foreground/85">
            {hasRunning ? "正在检索代码库" : "已检索代码库"}
          </strong>
          {" · "}
          {summaryLabel}
        </span>
        {totalDuration > 0 && (
          <span className="text-[10.5px] font-mono text-muted-foreground/75 tabular-nums shrink-0">
            {formatDuration(totalDuration)}
          </span>
        )}
        <ChevronRight
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground/70 transition-transform duration-150",
            open && "rotate-90"
          )}
        />
      </button>

      {open && (
        <div className="ml-1 border-l-[1.5px] border-border/80 pl-2.5 py-0.5 space-y-0.5">
          {steps.map((step) => {
            const inputObj =
              typeof step.input === "object" && step.input !== null
                ? (step.input as Record<string, unknown>)
                : {};
            const isSearch = step.category === "search";
            const rawTarget = String(
              inputObj.path ?? inputObj.query ?? inputObj.pattern ?? step.summary
            );
            const display = rawTarget.replace(/^(读取|搜索)\s+/, "");
            const isActive = selectedId === step.id;
            const hasOutput = Boolean(step.output?.trim());

            return (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  if (!isSearch && onOpenFile && display) {
                    onOpenFile(display, "preview");
                  } else if (hasOutput) {
                    setSelectedId(isActive ? null : step.id);
                  }
                }}
                onContextMenu={(e) => {
                  if (isSearch || !display) return;
                  e.preventDefault();
                  setCtxMenu({ x: e.clientX, y: e.clientY, filePath: display });
                }}
                title={
                  isSearch
                    ? display
                    : `${display}\n左键：应用内打开预览 · 右键：选择其他方式打开`
                }
                className={cn(
                  "flex w-full items-center gap-2 rounded-[6px] px-2 py-1 text-left text-[11.5px] transition-colors cursor-pointer",
                  isActive
                    ? "bg-[var(--selected)] text-foreground"
                    : "text-foreground/85 hover:bg-accent/70"
                )}
              >
                {step.status === "running" ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                ) : isSearch ? (
                  <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <FileTypeIcon path={display} size={14} />
                )}
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                  {display}
                </span>
                <span className="shrink-0 text-[10.5px] text-muted-foreground tabular-nums">
                  {step.status === "running"
                    ? "进行中"
                    : step.durationMs > 0
                      ? formatDuration(step.durationMs)
                      : isSearch
                        ? "检索"
                        : "读取"}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {selected && selectedText && (
        <pre className="ml-3 rounded-lg border border-border bg-[var(--sidebar)] text-foreground/90 p-2.5 text-[11px] font-mono max-h-56 overflow-auto whitespace-pre-wrap break-all">
          {selectedText}
        </pre>
      )}

      <FileContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onOpenInApp={onOpenFile}
      />
    </div>
  );
}

function explainExitCode(code: number | null | undefined): string | null {
  if (code === null || code === undefined || code === 0) return null;
  switch (code) {
    case 1:
      return "命令返回退出码 1（常见于环境探测未命中如 command -v / rg 无匹配，或脚本断言未通过；且无标准输出）";
    case 2:
      return "命令返回退出码 2（命令行参数语法错误或目标文件不存在）";
    case 126:
      return "命令返回退出码 126（目标程序无可执行权限）";
    case 127:
      return "命令返回退出码 127（未找到可执行命令：该工具未安装或不在当前子进程 PATH 中）";
    case 128:
      return "命令返回退出码 128（常见于非 Git 仓库目录执行 git 命令）";
    default:
      return `命令以非零退出码 ${code} 结束（标准输出为空，错误流可能已被重定向到日志文件）`;
  }
}

/**
 * 终端命令执行卡片（Trae / Dimo 极简单行 + 按需展开）：
 * - 头部仅展示第一行命令，多行脚本显示 `+N 行` 徽标，彻底避免多行 heredoc 撑爆标题；
 * - 默认收起（仅用户点击展开），展开后展示完整多行命令与解码净化后的清晰终端输出。
 */
export function CommandToolCard({ step }: { step: ToolCallStep }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const inputObj =
    typeof step.input === "object" && step.input !== null
      ? (step.input as Record<string, unknown>)
      : {};
  const cmdText = String(inputObj.command ?? inputObj.cmd ?? step.summary).trim();
  const cmdLines = cmdText.split("\n");
  const firstLine = cmdLines[0]?.trim() || cmdText;
  const extraLineCount = Math.max(0, cmdLines.length - 1);

  const exitOk = step.exitCode === 0;
  const outputText = step.output?.trim() ?? "";
  const exitHint = !outputText ? explainExitCode(step.exitCode) : null;
  const hasDetails = Boolean(outputText || extraLineCount > 0 || exitHint);

  const copyCmd = async () => {
    await navigator.clipboard?.writeText(cmdText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        if (hasDetails) setOpen(next);
      }}
      className="rounded-lg border border-border bg-background-subtle/50 overflow-hidden text-xs"
    >
      <div className="flex items-center gap-2 px-2.5 py-1.5 min-w-0">
        {step.status === "running" ? (
          <Loader2 className="h-3.5 w-3.5 text-[#2f74ff] animate-spin shrink-0" />
        ) : step.status === "failed" ? (
          <XCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
        ) : (
          <Terminal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        )}
        <CollapsibleTrigger
          disabled={!hasDetails}
          className={cn(
            "flex flex-1 min-w-0 items-center gap-1.5 text-left font-mono text-[11.5px] text-foreground",
            hasDetails ? "cursor-pointer" : "cursor-default"
          )}
          title={firstLine}
        >
          <span className="text-muted-foreground shrink-0">$</span>
          <span className="truncate">{firstLine}</span>
          {extraLineCount > 0 && (
            <span className="shrink-0 rounded bg-accent px-1.5 py-0.2 text-[10px] font-sans text-muted-foreground">
              +{extraLineCount} 行
            </span>
          )}
        </CollapsibleTrigger>
        {step.exitCode !== undefined && step.exitCode !== null && (
          <span
            className={cn(
              "shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px]",
              exitOk
                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                : "bg-rose-500/12 text-rose-600 dark:text-rose-400"
            )}
          >
            exit {step.exitCode}
          </span>
        )}
        {step.durationMs > 0 && (
          <span className="shrink-0 text-[10.5px] text-muted-foreground font-mono tabular-nums">
            {formatDuration(step.durationMs)}
          </span>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void copyCmd();
          }}
          title="复制完整命令"
          className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
        </button>
        {hasDetails && (
          <CollapsibleTrigger
            aria-label={open ? "收起命令详情" : "展开命令详情"}
            className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
          >
            {open ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </CollapsibleTrigger>
        )}
      </div>

      {hasDetails && (
        <CollapsibleContent className="border-t border-border bg-code-bg text-code-fg">
          {extraLineCount > 0 && (
            <div className="border-b border-border/60 px-2.5 py-2">
              <div className="mb-1 text-[10px] font-sans text-muted-foreground">完整命令</div>
              <pre className="max-h-40 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
                {cmdText}
              </pre>
            </div>
          )}
          {outputText ? (
            <div className="px-2.5 py-2">
              {extraLineCount > 0 && (
                <div className="mb-1 text-[10px] font-sans text-muted-foreground">终端输出</div>
              )}
              <pre className="max-h-56 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words">
                {outputText}
              </pre>
            </div>
          ) : exitHint ? (
            <div className="px-2.5 py-2 text-[11px] text-muted-foreground font-sans">
              {exitHint}
            </div>
          ) : null}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

/** 通用工具调用条目（Dimo / Trae 极简 Timeline Row：无冗余重复标签，按需展开输入/输出） */
export function GenericToolCard({ step }: { step: ToolCallStep }) {
  const [open, setOpen] = useState(false);

  const Icon =
    step.category === "search"
      ? FolderSearch
      : step.category === "edit"
        ? FilePenLine
        : step.category === "mcp"
          ? Plug
          : Wrench;

  const inputPreview = formatInputPreview(step.input);
  const outputPreview = step.output?.trim() ?? "";
  const hasDetails = Boolean(inputPreview || outputPreview);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="text-xs">
      <CollapsibleTrigger
        disabled={!hasDetails}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
          hasDetails ? "hover:bg-accent/70 cursor-pointer" : "cursor-default"
        )}
      >
        {step.status === "running" ? (
          <Loader2 className="h-3.5 w-3.5 text-[#2f74ff] animate-spin shrink-0" />
        ) : step.status === "failed" ? (
          <XCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
        )}
        <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="text-foreground/90 truncate flex-1">{step.summary}</span>
        {step.durationMs > 0 && (
          <span className="text-[10.5px] text-muted-foreground font-mono tabular-nums shrink-0">
            {formatDuration(step.durationMs)}
          </span>
        )}
        {hasDetails && (
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 text-muted-foreground/75 transition-transform shrink-0",
              open && "rotate-90"
            )}
          />
        )}
      </CollapsibleTrigger>

      {hasDetails && (
        <CollapsibleContent className="ml-6 mt-1 mb-1.5 space-y-1.5 rounded-lg border border-border bg-code-bg p-2.5 text-[11px] font-mono text-code-fg">
          {inputPreview && (
            <div>
              <div className="mb-1 text-[10px] font-sans uppercase tracking-wider text-muted-foreground">
                输入参数
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all">
                {inputPreview}
              </pre>
            </div>
          )}
          {outputPreview && (
            <div className={inputPreview ? "border-t border-border pt-1.5" : ""}>
              <div className="mb-1 text-[10px] font-sans uppercase tracking-wider text-muted-foreground">
                执行结果
              </div>
              <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words">
                {outputPreview}
              </pre>
            </div>
          )}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

/** 文件变更交互卡（1:1 复刻批准稿：彩色图标 + 统计 + 折叠内嵌 Diff + 一键联动右栏 Diff） */
export function FileDiffCard({
  step,
  onOpenDiff,
}: {
  step: FileDiffStep;
  onOpenDiff?: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-[9px] border border-border bg-surface text-xs overflow-hidden"
    >
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-primary cursor-pointer transition-colors">
          <FileTypeIcon path={step.path} size={14} />
          <span className="truncate font-mono text-[11.5px] text-foreground">
            {step.path}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums">
            <span style={{ color: "var(--diff-green)" }}>+{step.additions}</span>
            <span style={{ color: "var(--diff-red)" }}>−{step.deletions}</span>
          </span>
          <ChevronRight
            className={cn(
              "h-3 w-3 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90"
            )}
          />
        </CollapsibleTrigger>

        {onOpenDiff && (
          <button
            type="button"
            onClick={() => onOpenDiff(step.path)}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-[5px] border border-border px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer transition-colors"
            title="在右侧 Git Diff 面板中定位审阅"
          >
            右栏 Diff
            <ArrowUpRight className="h-3 w-3" />
          </button>
        )}
      </div>

      <CollapsibleContent className="border-t border-border max-h-64 overflow-auto">
        <PierrePatchView
          patch={step.diff}
          path={step.path}
          diffStyle="unified"
          disableFileHeader
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 执行计划 / 系统提示卡片（自动识别 ACP `plan` 清单与常规提示） */
export function NoticeStepCard({ step }: { step: NoticeStep }) {
  const trimmed = step.message.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("执行计划：")) {
    const items = trimmed
      .replace(/^执行计划：\s*/, "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    return (
      <div className="rounded-xl border border-border bg-background-subtle/60 px-3 py-2 text-xs">
        <div className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground/90">
          <ListChecks className="h-3.5 w-3.5 text-muted-foreground" />
          <span>执行计划</span>
          <span className="ml-auto text-[10.5px] font-mono text-muted-foreground tabular-nums">
            {items.filter((i) => i.startsWith("✓")).length}/{items.length}
          </span>
        </div>
        <ul className="space-y-1">
          {items.map((raw, idx) => {
            const done = raw.startsWith("✓");
            const active = raw.startsWith("●");
            const label = raw.replace(/^[✓●○]\s*/, "");
            return (
              <li key={idx} className="flex items-start gap-2 text-[12px] leading-snug">
                {done ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : active ? (
                  <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[#2f74ff]" />
                ) : (
                  <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
                )}
                <span
                  className={cn(
                    done
                      ? "text-muted-foreground line-through decoration-muted-foreground/40"
                      : active
                        ? "text-foreground font-medium"
                        : "text-foreground/80"
                  )}
                >
                  {label}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  const isWarn = step.level === "warn" || step.level === "warning";
  const isErr = step.level === "error";

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs whitespace-pre-wrap",
        isErr
          ? "border-destructive/35 bg-destructive/10 text-destructive"
          : isWarn
            ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
            : "border-border bg-background-subtle/50 text-muted-foreground"
      )}
    >
      {isErr || isWarn ? (
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : (
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" />
      )}
      <span className="min-w-0 flex-1">{trimmed}</span>
    </div>
  );
}
