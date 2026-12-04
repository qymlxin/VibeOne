import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileDiff as FileDiffIcon,
  FolderSearch,
  Loader2,
  Plug,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn, formatDuration } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";

export type ToolCallStep = Extract<TrajectoryStep, { kind: "tool_call" }>;
export type FileDiffStep = Extract<TrajectoryStep, { kind: "file_diff" }>;

/** 将连续的文件读取步骤聚合为紧凑 Chip 行，避免读取多个文件时纵向刷屏。 */
export function FileReadCluster({ steps }: { steps: ToolCallStep[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = steps.find((s) => s.id === selectedId) ?? null;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground mr-1">
          <FileCode2 className="h-3.5 w-3.5 text-primary" />
          已读取 {steps.length} 个文件
        </span>
        {steps.map((step) => {
          const inputObj =
            typeof step.input === "object" && step.input !== null
              ? (step.input as Record<string, unknown>)
              : {};
          const filePath = String(inputObj.path ?? step.summary);
          const isActive = selectedId === step.id;
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => setSelectedId(isActive ? null : step.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-mono transition-colors cursor-pointer",
                isActive
                  ? "border-primary bg-accent text-accent-foreground"
                  : "border-border bg-surface hover:bg-surface-elevated text-foreground/85"
              )}
            >
              {step.status === "running" && (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              )}
              <span className="max-w-[200px] truncate">{filePath}</span>
              {step.status === "completed" && (
                <span className="text-[10px] text-muted-foreground">
                  {formatDuration(step.durationMs)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="rounded-lg border border-border bg-code-bg text-code-fg p-2.5 text-[11px] font-mono max-h-56 overflow-auto whitespace-pre-wrap">
          {selected.output ?? "（暂无读取内容）"}
        </div>
      )}
    </div>
  );
}

/** 终端命令执行卡片（对齐 Codex CLI 终端输出样式）。 */
export function CommandToolCard({ step }: { step: ToolCallStep }) {
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);

  const inputObj =
    typeof step.input === "object" && step.input !== null
      ? (step.input as Record<string, unknown>)
      : {};
  const cmdText = String(inputObj.command ?? step.summary);
  const exitOk = step.exitCode === 0;

  const copyCmd = async () => {
    await navigator.clipboard?.writeText(cmdText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-xl border border-border bg-code-bg text-code-fg overflow-hidden"
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
        <Terminal className="h-3.5 w-3.5 text-sky-400 shrink-0" />
        <CollapsibleTrigger className="flex-1 min-w-0 text-left font-mono text-xs truncate hover:text-white cursor-pointer">
          <span className="text-slate-400 mr-1.5">$</span>
          {cmdText}
        </CollapsibleTrigger>
        {step.status === "running" ? (
          <Badge variant="default" className="text-[10px] bg-sky-500/20 text-sky-300 border-sky-500/30">
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
            运行中
          </Badge>
        ) : step.exitCode !== undefined && step.exitCode !== null ? (
          <Badge variant={exitOk ? "success" : "destructive"} className="text-[10px]">
            exit {step.exitCode}
          </Badge>
        ) : null}
        <span className="text-[10px] text-slate-400 font-mono">
          {formatDuration(step.durationMs)}
        </span>
        <button
          type="button"
          onClick={copyCmd}
          title="复制命令"
          className="rounded p-1 text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
        </button>
        <CollapsibleTrigger className="rounded p-1 text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <pre className="p-3 text-[11px] leading-relaxed font-mono max-h-60 overflow-auto whitespace-pre-wrap text-slate-200">
          {step.output || "（等待输出…）"}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 通用工具调用卡片（搜索、目录树、Git、MCP 与外部插件工具）。 */
export function GenericToolCard({ step }: { step: ToolCallStep }) {
  const [open, setOpen] = useState(false);

  const Icon =
    step.category === "search"
      ? FolderSearch
      : step.category === "mcp"
        ? Plug
        : Wrench;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-lg border border-border bg-surface text-xs"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-elevated/60 cursor-pointer">
        {step.status === "running" ? (
          <Loader2 className="h-3.5 w-3.5 text-primary animate-spin shrink-0" />
        ) : step.status === "failed" ? (
          <XCircle className="h-3.5 w-3.5 text-destructive shrink-0" />
        ) : (
          <Icon className="h-3.5 w-3.5 text-primary shrink-0" />
        )}
        <span className="font-medium text-foreground truncate">{step.summary}</span>
        <Badge variant="secondary" className="font-mono text-[10px]">
          {step.toolName}
        </Badge>
        <span className="ml-auto text-[11px] text-muted-foreground font-mono">
          {formatDuration(step.durationMs)}
        </span>
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border/70 p-2.5 space-y-2 bg-background-subtle/40">
        {step.output && (
          <pre className="rounded-md bg-code-bg text-code-fg p-2.5 text-[11px] font-mono max-h-52 overflow-auto whitespace-pre-wrap">
            {step.output}
          </pre>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 文件 Diff 展示卡片（支持展开逐行着色 Unified Diff）。 */
export function FileDiffCard({ step }: { step: FileDiffStep }) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-lg border border-border bg-surface text-xs overflow-hidden"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-elevated/60 cursor-pointer">
        <FileDiffIcon className="h-3.5 w-3.5 text-primary shrink-0" />
        <span className="font-mono text-foreground truncate">{step.path}</span>
        <div className="ml-auto flex items-center gap-1.5 font-mono text-[11px]">
          <span className="text-emerald-500">+{step.additions}</span>
          <span className="text-rose-500">-{step.deletions}</span>
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 text-muted-foreground transition-transform",
              open && "rotate-90"
            )}
          />
        </div>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border bg-code-bg text-code-fg max-h-64 overflow-auto font-mono text-[11px] leading-5">
        {step.diff.split("\n").map((line, i) => {
          const isAdd = line.startsWith("+") && !line.startsWith("+++");
          const isDel = line.startsWith("-") && !line.startsWith("---");
          const isHunk = line.startsWith("@@");
          return (
            <div
              key={i}
              className={cn(
                "px-3 whitespace-pre",
                isAdd && "bg-emerald-500/15 text-emerald-300",
                isDel && "bg-rose-500/15 text-rose-300",
                isHunk && "bg-sky-500/15 text-sky-300"
              )}
            >
              {line || " "}
            </div>
          );
        })}
      </CollapsibleContent>
    </Collapsible>
  );
}
