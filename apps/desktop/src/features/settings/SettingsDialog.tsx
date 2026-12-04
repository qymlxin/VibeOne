import { useEffect, useState } from "react";
import { Check, Copy, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DaemonConnection, PluginInfo, RuntimeConfig } from "@/lib/types";

export function SettingsDialog({
  open,
  onOpenChange,
  config,
  plugins,
  connection,
  theme,
  onSetTheme,
  onSaveConfig,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: RuntimeConfig;
  plugins: PluginInfo[];
  connection: DaemonConnection | null;
  theme: "light" | "dark";
  onSetTheme: (theme: "light" | "dark") => void;
  onSaveConfig: (patch: Partial<RuntimeConfig>) => Promise<void>;
}) {
  const [form, setForm] = useState(config);
  const [saving, setSaving] = useState(false);
  const [savedTip, setSavedTip] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    setForm(config);
  }, [config]);

  const loopPlugins = plugins.filter((p) =>
    p.manifest.capabilities.includes("agent_loop")
  );

  const handleSave = async () => {
    setSaving(true);
    setSavedTip(false);
    try {
      await onSaveConfig({
        activeLoopPlugin: form.activeLoopPlugin,
        modelBaseUrl: form.modelBaseUrl,
        modelApiKey: form.modelApiKey,
        modelName: form.modelName,
        acpCommand: form.acpCommand,
        autoApproveRead: form.autoApproveRead,
      });
      setSavedTip(true);
      setTimeout(() => setSavedTip(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const copyCli = async () => {
    await navigator.clipboard?.writeText("cargo run -p vibeone-cli -- list").catch(() => {});
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1500);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-primary" />
            系统设置
          </DialogTitle>
          <DialogDescription>
            配置默认 AgentLoop 插件、模型接入点、ACP 命令行工具以及共享 Daemon 终端互通信息。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="agent" className="p-6">
          <TabsList className="mb-4">
            <TabsTrigger value="agent">Agent 与模型</TabsTrigger>
            <TabsTrigger value="appearance">外观主题</TabsTrigger>
            <TabsTrigger value="interop">CLI 终端互通</TabsTrigger>
          </TabsList>

          <TabsContent value="agent" className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                默认 AgentLoop 执行引擎插件
              </label>
              <select
                value={form.activeLoopPlugin}
                onChange={(e) =>
                  setForm({ ...form, activeLoopPlugin: e.target.value })
                }
                className="flex h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground"
              >
                {loopPlugins.map((p) => (
                  <option key={p.manifest.id} value={p.manifest.id}>
                    {p.manifest.name} ({p.manifest.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  OpenAI / DeepSeek / Ollama Base URL
                </label>
                <Input
                  value={form.modelBaseUrl}
                  onChange={(e) =>
                    setForm({ ...form, modelBaseUrl: e.target.value })
                  }
                  placeholder="https://api.openai.com/v1"
                  className="text-xs font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  模型名称
                </label>
                <Input
                  value={form.modelName}
                  onChange={(e) =>
                    setForm({ ...form, modelName: e.target.value })
                  }
                  placeholder="gpt-4o-mini / deepseek-chat"
                  className="text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                API Key（留空时自动启用内置本地工作区多步演示模式）
              </label>
              <Input
                type="password"
                value={form.modelApiKey}
                onChange={(e) =>
                  setForm({ ...form, modelApiKey: e.target.value })
                }
                placeholder="sk-..."
                className="text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                ACP Agent 可执行命令（当选择 `builtin.loop.acp` 时生效）
              </label>
              <Input
                value={form.acpCommand}
                onChange={(e) =>
                  setForm({ ...form, acpCommand: e.target.value })
                }
                placeholder="例如：claude-agent-acp 或 codex-acp"
                className="text-xs font-mono"
              />
            </div>

            <div className="flex items-center justify-between rounded-xl border border-border bg-background-subtle/50 px-3.5 py-2.5">
              <div>
                <div className="text-xs font-medium">自动放行低风险只读操作</div>
                <div className="text-[11px] text-muted-foreground">
                  Shell 命令等高/中风险操作仍会弹出内联审批门控
                </div>
              </div>
              <Switch
                checked={form.autoApproveRead}
                onCheckedChange={(checked) =>
                  setForm({ ...form, autoApproveRead: checked })
                }
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              {savedTip && (
                <span className="text-xs text-emerald-500">配置已持久化保存</span>
              )}
              <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
                保存设置
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="appearance" className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onSetTheme("light")}
                className={`rounded-xl border p-4 text-left cursor-pointer transition-all ${
                  theme === "light"
                    ? "border-primary bg-accent/50"
                    : "border-border hover:bg-surface-elevated"
                }`}
              >
                <div className="text-sm font-semibold">亮色纸白（Editorial Cobalt）</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  高对比度日间阅读界面，适合明亮办公环境
                </div>
              </button>
              <button
                type="button"
                onClick={() => onSetTheme("dark")}
                className={`rounded-xl border p-4 text-left cursor-pointer transition-all ${
                  theme === "dark"
                    ? "border-primary bg-accent/50"
                    : "border-border hover:bg-surface-elevated"
                }`}
              >
                <div className="text-sm font-semibold">深色石墨（Obsidian Slate）</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  护眼低眩光代码工作台配色，默认推荐主题
                </div>
              </button>
            </div>
          </TabsContent>

          <TabsContent value="interop" className="space-y-3 text-xs">
            <div className="rounded-xl border border-border bg-background-subtle/50 p-3.5 space-y-1.5 font-mono text-[11px]">
              <div>Daemon URL: {connection?.url ?? "-"}</div>
              <div>WebSocket : {connection?.wsUrl ?? "-"}</div>
              <div>数据目录  : {connection?.dataDir ?? "~/.vibeone"}</div>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              桌面端与命令行客户端自动通过 <code>~/.vibeone/daemon.json</code> 发现并连接到同一个{" "}
              <code>vibeone-daemon</code>。任意一端发起会话或点击审批，另一端均会毫秒级同步。
            </p>
            <div className="flex items-center justify-between rounded-lg border border-border bg-code-bg px-3 py-2 text-code-fg font-mono text-[11px]">
              <span>vibeone list &amp;&amp; vibeone attach &lt;SESSION_ID&gt;</span>
              <Button size="sm" variant="ghost" onClick={copyCli} className="text-slate-300">
                {copiedCmd ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
