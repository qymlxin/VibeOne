import { useMemo, useState } from "react";
import { Blocks, FolderGit2, Plus, TerminalSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import type { PluginCapability, PluginInfo } from "@/lib/types";

const CAPABILITY_LABELS: Record<PluginCapability, string> = {
  agent_loop: "Agent 引擎",
  agent_acp: "ACP 协议",
  model_provider: "模型提供者",
  tool_provider: "工具集",
  ui_panel: "界面扩展",
};

export function PluginCenterDialog({
  open,
  onOpenChange,
  plugins,
  onTogglePlugin,
  onInstallLocal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plugins: PluginInfo[];
  onTogglePlugin: (id: string, enabled: boolean) => Promise<void>;
  onInstallLocal: (path: string) => Promise<void>;
}) {
  const [filterCap, setFilterCap] = useState<PluginCapability | "all">("all");
  const [installPath, setInstallPath] = useState("");
  const [installing, setInstalling] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const filtered = useMemo(() => {
    if (filterCap === "all") return plugins;
    return plugins.filter((p) => p.manifest.capabilities.includes(filterCap));
  }, [plugins, filterCap]);

  const handleInstall = async () => {
    const trimmed = installPath.trim();
    if (!trimmed) return;
    setInstalling(true);
    setFeedback(null);
    try {
      await onInstallLocal(trimmed);
      setInstallPath("");
      setFeedback({ kind: "ok", text: "外部插件已加载并持久化注册。" });
    } catch (err) {
      setFeedback({ kind: "err", text: String(err) });
    } finally {
      setInstalling(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Blocks className="h-4 w-4 text-primary" />
            插件中心（全插件化微内核）
          </DialogTitle>
          <DialogDescription>
            AgentLoop、ACP 对接、模型提供者与工作区工具均以插件形态运行；内置纯 Rust 插件开箱即用，支持挂接外部 stdio JSON-RPC 插件。
          </DialogDescription>
        </DialogHeader>

        <div className="border-b border-border px-6 py-3 space-y-2.5 bg-background-subtle/50">
          <div className="flex flex-wrap items-center gap-1.5">
            {(["all", "agent_loop", "agent_acp", "model_provider", "tool_provider"] as const).map(
              (cap) => (
                <Button
                  key={cap}
                  size="sm"
                  variant={filterCap === cap ? "default" : "outline"}
                  onClick={() => setFilterCap(cap)}
                >
                  {cap === "all" ? "全部插件" : CAPABILITY_LABELS[cap]}
                </Button>
              )
            )}
          </div>

          <div className="flex items-center gap-2">
            <Input
              value={installPath}
              onChange={(e) => setInstallPath(e.target.value)}
              placeholder="输入外部插件目录路径（包含 plugin.json），支持 Rust / TS / Python stdio JSON-RPC 插件…"
              className="h-8 text-xs bg-surface"
            />
            <Button
              size="sm"
              disabled={!installPath.trim() || installing}
              onClick={() => void handleInstall()}
            >
              <Plus className="h-3.5 w-3.5" />
              挂载本地插件
            </Button>
          </div>

          {feedback && (
            <div
              className={`text-xs ${
                feedback.kind === "ok" ? "text-emerald-500" : "text-destructive"
              }`}
            >
              {feedback.text}
            </div>
          )}
        </div>

        <ScrollArea className="max-h-[55vh] px-6 py-4">
          <div className="space-y-3">
            {filtered.map((item) => (
              <div
                key={item.manifest.id}
                className="flex items-start justify-between gap-4 rounded-xl border border-border bg-background-subtle/40 p-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {item.manifest.name}
                    </span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      v{item.manifest.version}
                    </Badge>
                    <Badge
                      variant={
                        item.manifest.kind === "builtin" ? "default" : "secondary"
                      }
                    >
                      {item.manifest.kind === "builtin" ? (
                        <>
                          <FolderGit2 className="h-3 w-3" />
                          内置 Rust
                        </>
                      ) : (
                        <>
                          <TerminalSquare className="h-3 w-3" />
                          Stdio RPC
                        </>
                      )}
                    </Badge>
                    {item.manifest.capabilities.map((cap) => (
                      <Badge key={cap} variant="secondary">
                        {CAPABILITY_LABELS[cap] ?? cap}
                      </Badge>
                    ))}
                  </div>

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {item.manifest.description}
                  </p>

                  <div className="font-mono text-[11px] text-muted-foreground/80">
                    ID: {item.manifest.id} · 来源: {item.source}
                  </div>

                  {item.error && (
                    <div className="text-xs text-destructive">{item.error}</div>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Switch
                    checked={item.manifest.enabled}
                    onCheckedChange={(checked) =>
                      void onTogglePlugin(item.manifest.id, checked)
                    }
                    aria-label={`启用或禁用 ${item.manifest.name}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
