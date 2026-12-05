import { useEffect, useState } from "react";
import {
  Activity,
  ArchiveRestore,
  ArrowLeft,
  Bell,
  Check,
  Copy,
  Database,
  Folder,
  Globe,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sun,
  Terminal,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  PRESET_ACCENTS,
  useTrajectoryDisplayMode,
} from "@/lib/appearance";
import {
  APPROVAL_POLICY_OPTIONS,
  ApprovalPolicyIcon,
  resolveApprovalPolicy,
} from "@/lib/approval-policy";
import type { DaemonClient } from "@/lib/daemon";
import {
  checkNotificationPermission,
  chooseWorkspaceFolder,
  restartDaemon,
  sendDesktopNotification,
} from "@/lib/native";
import type {
  AgentProfile,
  AppSnapshot,
  DiagnosticsReport,
  ProbeResult,
} from "@/lib/types";
import { SettingsPluginsTab } from "./SettingsPluginsTab";
import { SettingsRemoteTab } from "./SettingsRemoteTab";

const NAV_GROUPS = [
  {
    title: "应用",
    items: [
      { id: "general", label: "常规", icon: Settings2, kw: "daemon cli 审批" },
      { id: "appearance", label: "外观", icon: Sun, kw: "主题 颜色 亮色 暗色" },
      { id: "notifications", label: "通知", icon: Bell, kw: "提醒 权限" },
    ],
  },
  {
    title: "工作方式",
    items: [
      { id: "agents", label: "Agent 与档案", icon: Terminal, kw: "模型 openai acp probe" },
      { id: "workspaces", label: "项目与目录", icon: Folder, kw: "工程 工作区" },
      { id: "archived", label: "已归档对话", icon: ArchiveRestore, kw: "恢复 历史" },
      { id: "plugins", label: "插件中心", icon: Plug, kw: "安装 配置 权限" },
    ],
  },
  {
    title: "主机与设备",
    items: [
      { id: "remote", label: "远程连接", icon: Globe, kw: "手机 二维码 配对" },
      { id: "data", label: "数据与诊断", icon: Database, kw: "sqlite 日志 重启" },
    ],
  },
] as const;

export function SettingsCenter({
  client,
  snapshot,
  initialPage,
  onBack,
  onOpenSession,
  onNewProject,
  onOpenOnboarding,
}: {
  client: DaemonClient;
  snapshot: AppSnapshot;
  initialPage: string;
  onBack: () => void;
  onOpenSession: (id: string) => void;
  onNewProject: () => void;
  onOpenOnboarding?: () => void;
}) {
  const [page, setPage] = useState(initialPage || "general");
  const [query, setQuery] = useState("");
  const [permStatus, setPermStatus] = useState<{ status: string; source: string } | null>(null);
  const [trajectoryMode, setTrajectoryMode] = useTrajectoryDisplayMode();
  const [diag, setDiag] = useState<DiagnosticsReport | null>(null);

  // Agent Profile 编辑与 Probe
  const [selectedProfileId, setSelectedProfileId] = useState(
    snapshot.profiles[0]?.id ?? "builtin-react"
  );
  const activeProf = snapshot.profiles.find((p) => p.id === selectedProfileId);
  const [profDraft, setProfDraft] = useState<AgentProfile>(
    activeProf ?? {
      id: "",
      name: "",
      loopPlugin: "builtin.loop.react",
      modelPlugin: "builtin.model.openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      modelName: "gpt-4o-mini",
      acpCommand: "",
      acpArgs: [],
      systemPrompt: "",
      isBuiltin: false,
    }
  );
  const [probeRes, setProbeRes] = useState<ProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  // 项目绑定目录 & 归档搜索
  const [wsInput, setWsInput] = useState("");
  const [archiveQuery, setArchiveQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setPage(initialPage || "general");
  }, [initialPage]);

  useEffect(() => {
    if (page === "notifications") {
      void checkNotificationPermission().then(setPermStatus);
    }
    if (page === "data") {
      void client.diagnostics().then(setDiag).catch(() => {});
    }
  }, [page, client]);

  const selectProfile = (p: AgentProfile | null) => {
    setProbeRes(null);
    if (p) {
      setSelectedProfileId(p.id);
      setProfDraft(p);
    } else {
      setSelectedProfileId("new");
      setProfDraft({
        id: "",
        name: "新自定义档案",
        loopPlugin: "builtin.loop.react",
        modelPlugin: "builtin.model.openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        modelName: "gpt-4o-mini",
        acpCommand: "",
        acpArgs: [],
        systemPrompt: "",
        isBuiltin: false,
      });
    }
  };

  const archivedSessions = snapshot.sessions.filter(
    (s) =>
      s.archived &&
      (!archiveQuery.trim() ||
        s.title.toLowerCase().includes(archiveQuery.trim().toLowerCase()))
  );

  return (
    <main className="flex min-w-0 flex-1 bg-background">
      {/* 左侧分类导航 */}
      <aside className="flex w-[224px] shrink-0 flex-col border-r border-border bg-background-subtle/70 p-3 space-y-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回工作台
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索设置项…"
            className="h-8 pl-8 text-xs bg-surface"
          />
        </div>

        <ScrollArea className="flex-1">
          <div className="space-y-4">
            {NAV_GROUPS.map((group) => {
              const items = group.items.filter(
                (i) =>
                  !query.trim() ||
                  `${i.label} ${i.kw}`.toLowerCase().includes(query.trim().toLowerCase())
              );
              if (items.length === 0) return null;
              return (
                <div key={group.title} className="space-y-1">
                  <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.title}
                  </div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = page === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setPage(item.id)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                          active
                            ? "bg-surface text-foreground shadow-xs border border-border"
                            : "text-muted-foreground hover:bg-surface/60 hover:text-foreground border border-transparent"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </aside>

      {/* 右侧详细内容 */}
      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-3xl p-7 space-y-6">
          {page === "general" && (
            <div className="space-y-5">
              <h1 className="text-lg font-semibold">常规与共享 Daemon</h1>
              {onOpenOnboarding && (
                <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4 text-xs">
                  <div>
                    <div className="font-semibold">初始化引导与本机 Agent 检测</div>
                    <div className="mt-0.5 text-muted-foreground">
                      自动扫描本机已安装的 CLI Agent，或安装插件扩展更多检测支持
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 rounded-full"
                    onClick={onOpenOnboarding}
                  >
                    打开引导
                  </Button>
                </div>
              )}
              <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5 text-xs">
                <div className="font-semibold">应如何批准操作？</div>
                <div className="divide-y divide-border/70 rounded-xl border border-border overflow-hidden">
                  {APPROVAL_POLICY_OPTIONS.map((opt) => {
                    const active = resolveApprovalPolicy(snapshot.config) === opt.id;
                    const danger = Boolean(opt.danger);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          void client.updateConfig({
                            approvalPolicy: opt.id,
                            autoApproveRead: opt.id !== "request_approval",
                          })
                        }
                        className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                          active ? "bg-accent/70" : "hover:bg-accent/40"
                        }`}
                      >
                        <ApprovalPolicyIcon
                          policy={opt.id}
                          className={`h-4 w-4 shrink-0 ${
                            danger
                              ? "text-orange-500 dark:text-orange-400"
                              : "text-muted-foreground"
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[12.5px] font-medium ${
                              danger
                                ? "text-orange-500 dark:text-orange-400"
                                : "text-foreground"
                            }`}
                          >
                            {opt.label}
                          </div>
                          <div
                            className={`text-[11px] ${
                              danger
                                ? "text-orange-500/80 dark:text-orange-400/80"
                                : "text-muted-foreground"
                            }`}
                          >
                            {opt.description}
                          </div>
                        </div>
                        {active && (
                          <Check
                            className={`h-4 w-4 shrink-0 ${
                              danger
                                ? "text-orange-500 dark:text-orange-400"
                                : "text-foreground"
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5 text-xs">
                <div className="font-semibold">命令行实时互通</div>
                <p className="text-muted-foreground">
                  桌面端与 `vibeone` CLI 共用 `~/.vibeone/daemon.json` 中的同一个内核实例，任意一端新建会话或点击审批，另一端实时同步。
                </p>
                <div className="rounded-lg bg-code-bg p-3 font-mono text-[11px] text-code-fg space-y-1">
                  <div>Daemon HTTP: {client.connection.url}</div>
                  <div>CLI 命令   : cargo run -p vibeone-cli -- list</div>
                </div>
              </div>
            </div>
          )}

          {page === "appearance" && (
            <div className="space-y-5">
              <h1 className="text-lg font-semibold">外观与主题定制</h1>
              <div className="grid grid-cols-3 gap-3">
                {[
                  { id: "system", title: "跟随系统", desc: "自动匹配系统深浅" },
                  { id: "light", title: "亮色纸白", desc: "Editorial Cobalt 日间风格" },
                  { id: "dark", title: "深色石墨", desc: "Obsidian 夜间护眼风格" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void client.updateConfig({ theme: opt.id })}
                    className={`rounded-xl border p-4 text-left cursor-pointer ${
                      snapshot.config.theme === opt.id
                        ? "border-primary bg-accent/35"
                        : "border-border bg-surface hover:bg-surface-elevated"
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.title}</div>
                    <div className="mt-1 text-[11px] text-muted-foreground">{opt.desc}</div>
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">主题强调色</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void client.updateConfig({ accentColor: "#2563eb" })}
                  >
                    重置默认钴蓝
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {PRESET_ACCENTS.map((item) => (
                    <button
                      key={item.color}
                      type="button"
                      onClick={() => void client.updateConfig({ accentColor: item.color })}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                        snapshot.config.accentColor === item.color
                          ? "border-primary bg-accent/40"
                          : "border-border bg-background"
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span>{item.name}</span>
                    </button>
                  ))}
                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                    <span>自定义：</span>
                    <input
                      type="color"
                      value={snapshot.config.accentColor || "#2563eb"}
                      onChange={(e) =>
                        void client.updateConfig({ accentColor: e.target.value })
                      }
                      className="h-7 w-9 rounded border border-border bg-transparent cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
                <div>
                  <div className="text-xs font-semibold">对话执行轨迹默认展示</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    控制一轮对话完成后，命令、文件读取、图片查看与思考过程默认收起还是展开。
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      id: "collapsed" as const,
                      title: "完成后自动收起（推荐）",
                      desc: "运行中实时展示步骤；完成后收拢为一行「用时 Xm Xs >」，仅露出最终结论与产物。",
                    },
                    {
                      id: "expanded" as const,
                      title: "完成后保持展开",
                      desc: "保留同类命令分组、图片缩略图与单行思考，默认展开呈现完整执行时间线。",
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTrajectoryMode(opt.id)}
                      className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                        trajectoryMode === opt.id
                          ? "border-foreground/40 bg-accent/60"
                          : "border-border bg-background hover:bg-accent/35"
                      }`}
                    >
                      <div className="text-xs font-semibold text-foreground">
                        {opt.title}
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {page === "notifications" && (
            <div className="space-y-5">
              <h1 className="text-lg font-semibold">系统通知与审批提醒</h1>
              <div className="rounded-xl border border-border bg-surface p-4 space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold">启用桌面审批与完成通知</div>
                    <div className="text-muted-foreground">
                      系统权限状态：{permStatus ? `${permStatus.status} (${permStatus.source})` : "检测中…"}
                    </div>
                  </div>
                  <Switch
                    checked={snapshot.config.notificationsEnabled}
                    onCheckedChange={(checked) =>
                      void client.updateConfig({ notificationsEnabled: checked })
                    }
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void sendDesktopNotification(
                      "VibeOne 测试通知",
                      "当智能体需要审批或完成长任务时将在此提醒你。"
                    )
                  }
                >
                  发送一条测试通知
                </Button>
              </div>
            </div>
          )}

          {page === "agents" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-lg font-semibold">Agent 运行档案与连通性探测</h1>
                <Button size="sm" variant="outline" onClick={() => selectProfile(null)}>
                  <Plus className="h-3.5 w-3.5" />
                  新建自定义档案
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                {snapshot.profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectProfile(p)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      selectedProfileId === p.id
                        ? "border-primary bg-accent text-accent-foreground"
                        : "border-border bg-surface hover:bg-surface-elevated"
                    }`}
                  >
                    {p.name}
                    {snapshot.config.defaultProfileId === p.id && " · 默认"}
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">档案名称</label>
                    <Input
                      value={profDraft.name}
                      onChange={(e) => setProfDraft({ ...profDraft, name: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">执行引擎插件 (AgentLoop)</label>
                    <select
                      value={profDraft.loopPlugin}
                      onChange={(e) =>
                        setProfDraft({ ...profDraft, loopPlugin: e.target.value })
                      }
                      className="flex h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                    >
                      <option value="builtin.loop.react">ReAct 内置引擎 (builtin.loop.react)</option>
                      <option value="builtin.loop.acp">ACP 外部 Agent (builtin.loop.acp)</option>
                    </select>
                  </div>
                </div>

                {profDraft.loopPlugin === "builtin.loop.acp" ? (
                  <div className="space-y-1">
                    <label className="text-xs font-medium">ACP 可执行命令</label>
                    <Input
                      value={profDraft.acpCommand}
                      onChange={(e) =>
                        setProfDraft({ ...profDraft, acpCommand: e.target.value })
                      }
                      placeholder="例如：claude-agent-acp 或 codex-acp"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium">API Base URL</label>
                      <Input
                        value={profDraft.baseUrl}
                        onChange={(e) =>
                          setProfDraft({ ...profDraft, baseUrl: e.target.value })
                        }
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium">模型名</label>
                      <Input
                        value={profDraft.modelName}
                        onChange={(e) =>
                          setProfDraft({ ...profDraft, modelName: e.target.value })
                        }
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium">API Key（留空为本地演示）</label>
                      <Input
                        type="password"
                        value={profDraft.apiKey}
                        onChange={(e) =>
                          setProfDraft({ ...profDraft, apiKey: e.target.value })
                        }
                        placeholder="sk-..."
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-medium">自定义系统提示词（可选）</label>
                  <Textarea
                    rows={2}
                    value={profDraft.systemPrompt}
                    onChange={(e) =>
                      setProfDraft({ ...profDraft, systemPrompt: e.target.value })
                    }
                    className="text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={probing}
                      onClick={async () => {
                        setProbing(true);
                        try {
                          const res = await client.probeProfile({
                            loopPlugin: profDraft.loopPlugin,
                            baseUrl: profDraft.baseUrl,
                            apiKey: profDraft.apiKey,
                            modelName: profDraft.modelName,
                            acpCommand: profDraft.acpCommand,
                            acpArgs: profDraft.acpArgs,
                          });
                          setProbeRes(res);
                        } finally {
                          setProbing(false);
                        }
                      }}
                    >
                      <Activity className="h-3.5 w-3.5" />
                      {probing ? "正在探测…" : "连通性探测 (Probe)"}
                    </Button>
                    {profDraft.id && !profDraft.isBuiltin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        onClick={async () => {
                          await client.deleteProfile(profDraft.id);
                          selectProfile(snapshot.profiles[0] ?? null);
                        }}
                      >
                        删除档案
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {profDraft.id && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void client.updateConfig({
                            defaultProfileId: profDraft.id,
                            activeLoopPlugin: profDraft.loopPlugin,
                          })
                        }
                      >
                        设为全局默认
                      </Button>
                    )}
                    <Button
                      size="sm"
                      onClick={async () => {
                        const saved = await client.saveProfile(profDraft);
                        setSelectedProfileId(saved.id);
                        setProfDraft(saved);
                      }}
                    >
                      保存档案
                    </Button>
                  </div>
                </div>

                {probeRes && (
                  <div
                    className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                      probeRes.ok
                        ? "border-emerald-500/40 bg-emerald-500/10"
                        : "border-destructive/40 bg-destructive/10"
                    }`}
                  >
                    <div className="font-semibold">
                      {probeRes.ok ? "✓ 探测成功" : "✗ 探测失败"} ({probeRes.latencyMs}ms)：
                      {probeRes.summary}
                    </div>
                    {probeRes.models.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {probeRes.models.slice(0, 10).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setProfDraft({ ...profDraft, modelName: m })}
                            className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] hover:border-primary cursor-pointer"
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {page === "workspaces" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-lg font-semibold">项目与工作区目录</h1>
                <Button size="sm" onClick={onNewProject}>
                  <Plus className="h-3.5 w-3.5" />
                  新建项目
                </Button>
              </div>

              <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
                <div className="text-xs font-semibold">快速导入工作区目录</div>
                <div className="flex gap-2">
                  <Input
                    value={wsInput}
                    onChange={(e) => setWsInput(e.target.value)}
                    placeholder="输入本地工程绝对路径…"
                    className="h-8 text-xs font-mono"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const chosen = await chooseWorkspaceFolder();
                      if (chosen) setWsInput(chosen);
                    }}
                  >
                    选择
                  </Button>
                  <Button
                    size="sm"
                    disabled={!wsInput.trim()}
                    onClick={async () => {
                      await client.addWorkspace(wsInput.trim());
                      setWsInput("");
                    }}
                  >
                    导入
                  </Button>
                </div>
              </div>

              <div className="space-y-3">
                {snapshot.projects.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-border bg-surface p-4 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: p.color || "#2563eb" }}
                        />
                        <span className="text-sm font-semibold">{p.name}</span>
                      </div>
                      <div className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
                        {p.paths.map((path) => (
                          <div key={path} className="truncate">
                            {path}
                          </div>
                        ))}
                      </div>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => void client.deleteProject(p.id)}
                      aria-label={`删除项目 ${p.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {page === "archived" && (
            <div className="space-y-5">
              <h1 className="text-lg font-semibold">已归档对话</h1>
              <Input
                value={archiveQuery}
                onChange={(e) => setArchiveQuery(e.target.value)}
                placeholder="搜索已归档对话标题…"
                className="h-8 text-xs bg-surface"
              />
              {archivedSessions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                  暂无已归档会话
                </div>
              ) : (
                <div className="space-y-2.5">
                  {archivedSessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{s.title}</div>
                        <div className="font-mono text-[11px] text-muted-foreground truncate">
                          {s.workspacePath}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await client.patchSessionMeta(s.id, { archived: false });
                            onOpenSession(s.id);
                          }}
                        >
                          <ArchiveRestore className="h-3.5 w-3.5" />
                          恢复并打开
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          onClick={() => void client.deleteSession(s.id)}
                        >
                          删除
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {page === "plugins" && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold">插件中心（全插件化微内核）</h1>
              <SettingsPluginsTab client={client} plugins={snapshot.plugins} />
            </div>
          )}

          {page === "remote" && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold">远程连接与移动设备配对</h1>
              <SettingsRemoteTab client={client} remote={snapshot.remote} />
            </div>
          )}

          {page === "data" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-lg font-semibold">数据与诊断</h1>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const d = await client.diagnostics();
                      setDiag(d);
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    刷新诊断
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (!diag) return;
                      await navigator.clipboard?.writeText(JSON.stringify(diag, null, 2));
                      setCopiedKey("diag");
                      setTimeout(() => setCopiedKey(null), 1500);
                    }}
                  >
                    {copiedKey === "diag" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    复制诊断报告
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface p-4 space-y-2 text-xs font-mono">
                <div>数据目录 : {diag?.dataDir ?? snapshot.dataDir}</div>
                <div>数据库体积: {diag ? `${(diag.dbSizeBytes / 1024).toFixed(1)} KB` : "-"}</div>
                <div>
                  实体统计 : {diag?.projectCount ?? 0} 项目 · {diag?.sessionCount ?? 0} 会话 ·{" "}
                  {diag?.pluginCount ?? 0} 插件
                </div>
                <div className="pt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void restartDaemon()}
                  >
                    重启共享 Daemon
                  </Button>
                </div>
              </div>

              {diag?.recentEvents && diag.recentEvents.length > 0 && (
                <div className="rounded-xl border border-border bg-surface p-4 space-y-2">
                  <div className="text-xs font-semibold">
                    最近事件流水 ({diag.recentEvents.length})
                  </div>
                  <pre className="max-h-60 overflow-auto rounded-lg bg-code-bg p-3 font-mono text-[10px] text-code-fg">
                    {diag.recentEvents
                      .slice(-20)
                      .map((e) => `#${e.seq} ${e.payload.event}`)
                      .join("\n")}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </ScrollArea>
    </main>
  );
}
