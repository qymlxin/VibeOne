import { useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileDiff as FileDiffIcon,
  FilePenLine,
  FolderSearch,
  Loader2,
  Plug,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { PierrePatchView } from "@/components/ui/pierre-code";
import { cn, formatDuration } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";

export type ToolCallStep = Extract<TrajectoryStep, { kind: "tool_call" }>;
export type FileDiffStep = Extract<TrajectoryStep, { kind: "file_diff" }>;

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
 * 连续文件读取聚合条（Trae / Dimo 极简胶囊行）：
 * 仅在有实际内容或参数时允许展开查看，避免空壳 “(暂无读取内容)” 刷屏。
 */
export function FileReadCluster({ steps }: { steps: ToolCallStep[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = steps.find((s) => s.id === selectedId) ?? null;
  const selectedText = selected
    ? selected.output?.trim() || formatInputPreview(selected.input)
    : "";

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5 py-0.5">
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <FileCode2 className="h-3.5 w-3.5 text-muted-foreground" />
          已读取 {steps.length} 个文件
        </span>
        {steps.map((step) => {
          const inputObj =
            typeof step.input === "object" && step.input !== null
              ? (step.input as Record<string, unknown>)
              : {};
          const rawPath = String(inputObj.path ?? step.summary);
          const display = rawPath.replace(/^读取\s+/, "");
          const isActive = selectedId === step.id;
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => setSelectedId(isActive ? null : step.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-mono transition-colors cursor-pointer",
                isActive
                  ? "border-foreground/25 bg-accent text-foreground"
                  : "border-border bg-background-subtle/70 hover:bg-accent text-foreground/85"
              )}
            >
              {step.status === "running" && (
                <Loader2 className="h-3 w-3 animate-spin text-[#2f74ff]" />
              )}
              <span className="max-w-[240px] truncate">{display}</span>
              {step.status === "completed" && step.durationMs > 0 && (
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {formatDuration(step.durationMs)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {selected && selectedText && (
        <pre className="rounded-lg border border-border bg-code-bg text-code-fg p-2.5 text-[11px] font-mono max-h-56 overflow-auto whitespace-pre-wrap">
          {selectedText}
        </pre>
      )}
    </div>
  );
}

/** 终端命令执行卡片（Trae / Dimo 极简双主题自适应样式） */
export function CommandToolCard({ step }: { step: ToolCallStep }) {
  const [open, setOpen] = useState(Boolean(step.output));
  const [copied, setCopied] = useState(false);

  const inputObj =
    typeof step.input === "object" && step.input !== null
      ? (step.input as Record<string, unknown>)
      : {};
  const cmdText = String(inputObj.command ?? inputObj.cmd ?? step.summary);
  const exitOk = step.exitCode === 0;
  const details = step.output?.trim() || formatInputPreview(step.input);

  const copyCmd = async () => {
    await navigator.clipboard?.writeText(cmdText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-lg border border-border bg-background-subtle/50 overflow-hidden text-xs"
    >
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        {step.status === "running" ? (
          <Loader2 className="h-3.5 w-3.5 text-[#2f74ff] animate-spin shrink-0" />
        ) : step.status === "failed" ? (
          <XCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
        ) : (
          <Terminal className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        )}
        <CollapsibleTrigger className="flex-1 min-w-0 text-left font-mono text-[11.5px] text-foreground truncate cursor-pointer">
          <span className="text-muted-foreground mr-1.5">$</span>
          {cmdText}
        </CollapsibleTrigger>
        {step.exitCode !== undefined && step.exitCode !== null && (
          <span
            className={cn(
              "rounded px-1.5 py-0.5 font-mono text-[10px]",
              exitOk
                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                : "bg-rose-500/12 text-rose-600 dark:text-rose-400"
            )}
          >
            exit {step.exitCode}
          </span>
        )}
        {step.durationMs > 0 && (
          <span className="text-[10.5px] text-muted-foreground font-mono tabular-nums">
            {formatDuration(step.durationMs)}
          </span>
        )}
        <button
          type="button"
          onClick={copyCmd}
          title="复制命令"
          className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
        </button>
        {details && (
          <CollapsibleTrigger className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer">
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </CollapsibleTrigger>
        )}
      </div>
      {details && (
        <CollapsibleContent>
          <pre className="border-t border-border bg-code-bg text-code-fg p-2.5 text-[11px] leading-relaxed font-mono max-h-56 overflow-auto whitespace-pre-wrap">
            {details}
          </pre>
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
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap">{inputPreview}</pre>
            </div>
          )}
          {outputPreview && (
            <div className={inputPreview ? "border-t border-border pt-1.5" : ""}>
              <div className="mb-1 text-[10px] font-sans uppercase tracking-wider text-muted-foreground">
                执行结果
              </div>
              <pre className="max-h-52 overflow-auto whitespace-pre-wrap">{outputPreview}</pre>
            </div>
          )}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

/** 文件 Diff 展示卡片（接入 @pierre/diffs Shiki 语法高亮） */
export function FileDiffCard({ step }: { step: FileDiffStep }) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-lg border border-border bg-surface text-xs overflow-hidden"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-accent/60 cursor-pointer">
        <FileDiffIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="font-mono text-foreground truncate">{step.path}</span>
        <div className="ml-auto flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
          <span className="text-emerald-600 dark:text-emerald-400">+{step.additions}</span>
          <span className="text-rose-600 dark:text-rose-400">-{step.deletions}</span>
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 text-muted-foreground transition-transform",
              open && "rotate-90"
            )}
          />
        </div>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border max-h-64 overflow-auto">
        <PierrePatchView patch={step.diff} path={step.path} diffStyle="unified" />
      </CollapsibleContent>
    </Collapsible>
  );
}
