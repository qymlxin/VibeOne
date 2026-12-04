import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Cpu, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { RuntimeConfig, SessionStatus } from "@/lib/types";

interface ComposerProps {
  status: SessionStatus;
  config: RuntimeConfig;
  disabled?: boolean;
  onSend: (text: string) => Promise<void>;
  onCancel: () => Promise<void>;
}

export function Composer({
  status,
  config,
  disabled,
  onSend,
  onCancel,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isBusy = status === "running" || status === "waiting_approval";

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed || sending || isBusy || disabled) return;
    setSending(true);
    try {
      setText("");
      await onSend(trimmed);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const modelLabel = config.modelApiKey.trim()
    ? config.modelName || "自定义模型"
    : "内置本地演示模式";

  return (
    <div className="border-t border-border bg-background px-4 py-3">
      <div className="mx-auto max-w-3xl">
        <div className="rounded-2xl border border-border bg-surface p-2.5 shadow-sm focus-within:border-primary/60 transition-colors">
          <Textarea
            ref={textareaRef}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            placeholder={
              isBusy
                ? "Agent 正在执行当前轮次，完成后可继续追问…"
                : "输入问题或指令…（Enter 发送，Shift+Enter 换行；试试 `run: echo Hello` 体验审批门控）"
            }
            className="min-h-[52px] max-h-40 border-0 bg-transparent px-1.5 py-1 text-sm shadow-none focus-visible:shadow-none"
          />

          <div className="mt-2 flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1 rounded-md bg-background-subtle px-2 py-0.5 border border-border">
                <Cpu className="h-3 w-3 text-primary" />
                {modelLabel}
              </span>
              <span className="hidden sm:inline">
                引擎：<code className="font-mono">{config.activeLoopPlugin}</code>
              </span>
            </div>

            {isBusy ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => void onCancel()}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                停止执行
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!text.trim() || sending || disabled}
                onClick={() => void handleSubmit()}
              >
                <ArrowUp className="h-3.5 w-3.5" />
                发送
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
