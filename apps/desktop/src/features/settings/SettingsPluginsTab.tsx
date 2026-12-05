import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FolderGit2,
  FolderOpen,
  Search,
  ShieldAlert,
  TerminalSquare,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { DaemonClient } from "@/lib/daemon";
import { chooseWorkspaceFolder } from "@/lib/native";
import type {
  PluginCapability,
  PluginInfo,
  PluginInspectResult,
} from "@/lib/types";

const CAPABILITY_LABELS: Record<PluginCapability, string> = {
  agent_loop: "Agent 引擎",
  agent_acp: "ACP 协议",
  agent_detector: "Agent 检测",
  model_provider: "模型提供者",
  tool_provider: "工具集",
  ui_panel: "界面扩展",
};

export function SettingsPluginsTab({
  client,
  plugins,
}: {
  client: DaemonClient;
  plugins: PluginInfo[];
}) {
  const [filterCap, setFilterCap] = useState<PluginCapability | "all">("all");
  const [installMode, setInstallMode] = useState<"local" | "git">("local");
  const [localPath, setLocalPath] = useState("");
  const [gitUrl, setGitUrl] = useState("");
  const [preview, setPreview] = useState<PluginInspectResult | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftConfig, setDraftConfig] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const filtered = useMemo(() => {
    if (filterCap === "all") return plugins;
    return plugins.filter((p) => p.manifest.capabilities.includes(filterCap));
  }, [plugins, filterCap]);

  const handleInspectLocal = async () => {
    const p = localPath.trim();
    if (!p) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await client.inspectPlugin(p);
      setPreview(res);
    } catch (err) {
      setFeedback({ kind: "err", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const confirmLocalInstall = async () => {
    if (!preview) return;
    setBusy(true);
    setFeedback(null);
    try {
      await client.installLocalPlugin(preview.path);
      setPreview(null);
      setLocalPath("");
      setFeedback({ kind: "ok", text: "本地插件已安装并生效。" });
    } catch (err) {
      setFeedback({ kind: "err", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleGitInstall = async () => {
    if (!gitUrl.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await client.installGitPlugin(gitUrl.trim());
      setGitUrl("");
      setFeedback({ kind: "ok", text: "Git 仓库插件已拉取并加载。" });
    } catch (err) {
      setFeedback({ kind: "err", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const renderSchemaForm = (plugin: PluginInfo) => {
    const schema = plugin.manifest.configSchema as
      | { properties?: Record<string, Record<string, unknown>> }
      | null
      | undefined;
    const props = schema?.properties;
    if (!props || Object.keys(props).length === 0) {
      return (
        <div className="text-[11px] text-muted-foreground">
          该插件未声明可配置项。
        </div>
      );
    }

    return (
      <div className="mt-3 space-y-3 border-t border-border pt-3">
        <div className="text-xs font-semibold">插件配置（根据 Schema 自动生成）</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(props).map(([key, prop]) => {
            const val =
              draftConfig[key] ?? plugin.configValues?.[key] ?? prop.default ?? "";
            const title = String(prop.title ?? key);
            const desc = prop.description ? String(prop.description) : "";
            const typ = String(prop.type ?? "string");

            if (typ === "boolean") {
              return (
                <label
                  key={key}
                  className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-xs sm:col-span-2 cursor-pointer"
                >
                  <div>
                    <div className="font-medium">{title}</div>
                    {desc && <div className="text-[11px] text-muted-foreground">{desc}</div>}
                  </div>
                  <Switch
                    checked={Boolean(val)}
                    onCheckedChange={(checked) =>
                      setDraftConfig((prev) => ({ ...prev, [key]: checked }))
                    }
                  />
                </label>
              );
            }

            return (
              <div key={key} className="space-y-1">
                <label className="text-[11px] font-medium">{title}</label>
                <Input
                  type={typ === "integer" || typ === "number" ? "number" : "text"}
                  value={String(val)}
                  onChange={(e) => {
                    const nextVal =
                      typ === "integer" || typ === "number"
                        ? Number(e.target.value)
                        : e.target.value;
                    setDraftConfig((prev) => ({ ...prev, [key]: nextVal }));
                  }}
                  className="h-8 text-xs font-mono"
                />
                {desc && <div className="text-[10px] text-muted-foreground">{desc}</div>}
              </div>
            );
          })}
        </div>
        <div className="flex justify-end">
          <Button
            size="sm"
            onClick={async () => {
              await client.updatePluginConfig(plugin.manifest.id, {
                ...plugin.configValues,
                ...draftConfig,
              });
              setFeedback({ kind: "ok", text: `已保存 ${plugin.manifest.name} 配置` });
            }}
          >
            保存插件配置
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* 安装区：本地目录预检安装 & 远端 Git 拉取 */}
      <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">安装外部插件</span>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant={installMode === "local" ? "secondary" : "ghost"}
              onClick={() => setInstallMode("local")}
            >
              本地目录
            </Button>
            <Button
              size="sm"
              variant={installMode === "git" ? "secondary" : "ghost"}
              onClick={() => setInstallMode("git")}
            >
              Git 仓库
            </Button>
          </div>
        </div>

        {installMode === "local" ? (
          <div className="flex gap-2">
            <Input
              value={localPath}
              onChange={(e) => setLocalPath(e.target.value)}
              placeholder="输入包含 plugin.json 的本地目录路径…"
              className="h-8 text-xs font-mono"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                const chosen = await chooseWorkspaceFolder();
                if (chosen) setLocalPath(chosen);
              }}
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" disabled={busy || !localPath.trim()} onClick={() => void handleInspectLocal()}>
              <Search className="h-3.5 w-3.5" />
              预检清单
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Input
              value={gitUrl}
              onChange={(e) => setGitUrl(e.target.value)}
              placeholder="例如：https://github.com/qymlxin/VibeOnePlugin.git"
              className="h-8 text-xs font-mono"
            />
            <Button size="sm" disabled={busy || !gitUrl.trim()} onClick={() => void handleGitInstall()}>
              <Download className="h-3.5 w-3.5" />
              拉取并加载
            </Button>
          </div>
        )}

        {preview && (
          <div className="rounded-lg border border-primary/40 bg-accent/20 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">
                预检通过：{preview.manifest.name} (v{preview.manifest.version})
              </span>
              <Badge variant="outline" className="font-mono">
                {preview.manifest.id}
              </Badge>
            </div>
            <p className="text-muted-foreground">{preview.manifest.description}</p>
            {preview.manifest.permissions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] text-muted-foreground">申请权限：</span>
                {preview.manifest.permissions.map((perm) => (
                  <Badge key={perm} variant="secondary" className="font-mono text-[10px]">
                    {perm}
                  </Badge>
                ))}
              </div>
            )}
            {preview.warnings.map((w) => (
              <div key={w} className="flex items-center gap-1.5 text-amber-500">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setPreview(null)}>
                取消
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void confirmLocalInstall()}>
                确认挂载此插件
              </Button>
            </div>
          </div>
        )}

        {feedback && (
          <div className={`text-xs ${feedback.kind === "ok" ? "text-emerald-500" : "text-destructive"}`}>
            {feedback.text}
          </div>
        )}
      </div>

      {/* 能力筛选 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(["all", "agent_loop", "agent_acp", "model_provider", "tool_provider", "ui_panel"] as const).map(
          (cap) => (
            <Button
              key={cap}
              size="sm"
              variant={filterCap === cap ? "default" : "outline"}
              onClick={() => setFilterCap(cap)}
            >
              {cap === "all" ? "全部" : CAPABILITY_LABELS[cap]}
            </Button>
          )
        )}
      </div>

      {/* 插件卡片列表 */}
      <div className="space-y-3">
        {filtered.map((item) => {
          const isExpanded = expandedId === item.manifest.id;
          return (
            <div
              key={item.manifest.id}
              className="rounded-xl border border-border bg-surface p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{item.manifest.name}</span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      v{item.manifest.version}
                    </Badge>
                    <Badge variant={item.manifest.kind === "builtin" ? "default" : "secondary"}>
                      {item.manifest.kind === "builtin" ? (
                        <>
                          <FolderGit2 className="h-3 w-3" />
                          内置 Rust
                        </>
                      ) : (
                        <>
                          <TerminalSquare className="h-3 w-3" />
                          外部插件
                        </>
                      )}
                    </Badge>
                    {item.manifest.capabilities.map((cap) => (
                      <Badge key={cap} variant="secondary">
                        {CAPABILITY_LABELS[cap] ?? cap}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{item.manifest.description}</p>
                  <div className="font-mono text-[11px] text-muted-foreground/80">
                    ID: {item.manifest.id} · 来源: {item.source}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedId(isExpanded ? null : item.manifest.id);
                      setDraftConfig(item.configValues ?? {});
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    配置
                  </button>
                  <Switch
                    checked={item.manifest.enabled}
                    onCheckedChange={(checked) => void client.togglePlugin(item.manifest.id, checked)}
                    aria-label={`启用或禁用 ${item.manifest.name}`}
                  />
                </div>
              </div>

              {item.error && <div className="text-xs text-destructive">{item.error}</div>}
              {isExpanded && renderSchemaForm(item)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
