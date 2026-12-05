import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  FolderOpen,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
} from "lucide-react";
import { EngineMarkIcon } from "@/components/ui/modern-icons";
import { Switch } from "@/components/ui/switch";
import {
  APPROVAL_POLICY_OPTIONS,
  ApprovalPolicyIcon,
  resolveApprovalPolicy,
} from "@/lib/approval-policy";
import type { DaemonClient } from "@/lib/daemon";
import { chooseWorkspaceFolder } from "@/lib/native";
import type {
  AgentAdapterCatalogItem,
  AgentProfile,
  ApprovalPolicy,
  DetectedAgentInfo,
  Project,
  RuntimeConfig,
} from "@/lib/types";

type OnboardingPage = "agents" | "plugins" | "policy" | "project";

interface OnboardingModalProps {
  open: boolean;
  client: DaemonClient;
  config: RuntimeConfig;
  profiles: AgentProfile[];
  projects: Project[];
  onCompleted: (opts?: { createdProjectId?: string; toast?: string }) => void;
  onSkip: () => void;
}

/**
 * 首启引导配置向导（与 v3 极简独立圆角卡片原型 1:1 对齐）：
 * - 4 个干净独立卡片页（无顶部进度条），统一克制中性色系；
 * - 插件化本机 Agent 检测：安装一个适配器插件即自动多检测一个本机 Agent；
 * - 三档审批策略（请求批准 / 帮我批准 / 完全访问权限）与主界面完全一致。
 */
export function OnboardingModal({
  open,
  client,
  config,
  profiles,
  projects,
  onCompleted,
  onSkip,
}: OnboardingModalProps) {
  const [page, setPage] = useState<OnboardingPage>("agents");
  const [scanning, setScanning] = useState(false);
  const [detected, setDetected] = useState<DetectedAgentInfo[]>([]);
  const [catalog, setCatalog] = useState<AgentAdapterCatalogItem[]>([]);
  const [enabledAdapters, setEnabledAdapters] = useState<Record<string, boolean>>({});
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});
  const [primaryEngineId, setPrimaryEngineId] = useState<string>("builtin-react");
  const [policy, setPolicy] = useState<ApprovalPolicy>(() =>
    resolveApprovalPolicy(config)
  );
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(
    config.notificationsEnabled
  );

  // 自定义 API 折叠配置
  const [customApiOpen, setCustomApiOpen] = useState(false);
  const [customBaseUrl, setCustomBaseUrl] = useState(
    config.modelBaseUrl || "https://api.openai.com/v1"
  );
  const [customApiKey, setCustomApiKey] = useState(config.modelApiKey || "");
  const [customModelName, setCustomModelName] = useState(
    config.modelName || "gpt-4o-mini"
  );

  // 插件安装状态
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [customRepoUrl, setCustomRepoUrl] = useState("");
  const [pluginMessage, setPluginMessage] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  // 首个项目空间表单
  const [projectPath, setProjectPath] = useState(
    projects[0]?.paths[0] ?? ""
  );
  const [projectName, setProjectName] = useState(
    projects[0]?.name ?? ""
  );
  const [createStarterTeam, setCreateStarterTeam] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadDetection = useCallback(async () => {
    setScanning(true);
    try {
      const [agentsList, catalogList] = await Promise.all([
        client.detectLocalAgents(),
        client.onboardingCatalog(),
      ]);
      setDetected(agentsList);
      setCatalog(catalogList);
      setEnabledAdapters((prev) => {
        const next = { ...prev };
        for (const a of agentsList) {
          if (next[a.adapterId] === undefined) {
            next[a.adapterId] = a.installed;
          }
        }
        return next;
      });
      setSelectedModels((prev) => {
        const next = { ...prev };
        for (const a of agentsList) {
          if (!next[a.adapterId] && a.models[0]) {
            next[a.adapterId] = a.models[0];
          }
        }
        return next;
      });
      const firstReady = agentsList.find((a) => a.installed);
      if (firstReady) {
        setPrimaryEngineId((cur) =>
          cur === "builtin-react" ? firstReady.adapterId : cur
        );
      }
    } catch {
      // 忽略暂态探测异常，保持界面可交互
    } finally {
      setScanning(false);
    }
  }, [client]);

  useEffect(() => {
    if (!open) return;
    setPage("agents");
    setPolicy(resolveApprovalPolicy(config));
    setNotificationsEnabled(config.notificationsEnabled);
    setPluginMessage(null);
    setSubmitError(null);
    void loadDetection();
  }, [open, loadDetection, config]);

  const readyCount = useMemo(
    () => detected.filter((a) => a.installed).length,
    [detected]
  );

  const activeAdapters = useMemo(
    () => detected.filter((a) => a.installed && enabledAdapters[a.adapterId]),
    [detected, enabledAdapters]
  );

  if (!open) return null;

  const handleInstallCatalogPlugin = async (item: AgentAdapterCatalogItem) => {
    setInstallingId(item.pluginId);
    setPluginMessage(null);
    try {
      const res = await client.installAgentAdapter({ pluginId: item.pluginId });
      setDetected(res.detectedAgents);
      setCatalog(res.catalog);
      const newly = res.detectedAgents.find(
        (a) => a.pluginId === item.pluginId
      );
      if (newly) {
        setEnabledAdapters((prev) => ({
          ...prev,
          [newly.adapterId]: newly.installed,
        }));
        if (newly.models[0]) {
          setSelectedModels((prev) => ({
            ...prev,
            [newly.adapterId]: prev[newly.adapterId] || newly.models[0],
          }));
        }
      }
      setPluginMessage({
        kind: "ok",
        text: newly?.installed
          ? `已安装 ${item.name}，并自动检测到本机 ${newly.displayName}`
          : `已安装 ${item.name}（本机暂未检测到对应 CLI，可随时安装后重扫）`,
      });
    } catch (err) {
      setPluginMessage({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInstallingId(null);
    }
  };

  const handleInstallCustomRepo = async () => {
    const trimmed = customRepoUrl.trim();
    if (!trimmed) return;
    setInstallingId("custom-git");
    setPluginMessage(null);
    try {
      const res = await client.installAgentAdapter(
        trimmed.startsWith("/") || trimmed.startsWith("~")
          ? { localPath: trimmed }
          : { repoUrl: trimmed }
      );
      setDetected(res.detectedAgents);
      setCatalog(res.catalog);
      setCustomRepoUrl("");
      setPluginMessage({
        kind: "ok",
        text: `已安装插件 ${res.plugin.manifest.name} 并完成本机重扫`,
      });
    } catch (err) {
      setPluginMessage({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInstallingId(null);
    }
  };

  const handlePickLocalPluginDir = async () => {
    const chosen = await chooseWorkspaceFolder();
    if (!chosen) return;
    setCustomRepoUrl(chosen);
  };

  const handlePickProjectDir = async () => {
    const chosen = await chooseWorkspaceFolder();
    if (!chosen) return;
    setProjectPath(chosen);
    if (!projectName.trim()) {
      const base = chosen.split("/").filter(Boolean).pop() || "我的项目";
      setProjectName(base);
    }
  };

  const handleSkipOnboarding = async () => {
    try {
      await client.updateConfig({ onboardingCompleted: true });
    } catch {
      // 忽略网络错误，允许用户立即进入工作台
    }
    onSkip();
  };

  const handleFinish = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      let resolvedDefaultProfileId = config.defaultProfileId || "builtin-react";

      // 1. 为每个已启用的本机检测 Agent 同步创建/更新 ACP Profile
      for (const adapter of activeAdapters) {
        const profileId = `acp-${adapter.adapterId}`;
        const existing = profiles.find((p) => p.id === profileId);
        const chosenModel =
          selectedModels[adapter.adapterId] ||
          adapter.models[0] ||
          existing?.modelName ||
          "";
        await client.saveProfile({
          id: profileId,
          name: adapter.displayName,
          loopPlugin: "builtin.loop.acp",
          modelPlugin: "builtin.model.openai",
          baseUrl: "",
          apiKey: "",
          modelName: chosenModel,
          acpCommand: adapter.acpCommand || adapter.binaryPath || adapter.adapterId,
          acpArgs: adapter.acpArgs,
          systemPrompt: existing?.systemPrompt ?? "",
          isBuiltin: false,
        });
        if (primaryEngineId === adapter.adapterId) {
          resolvedDefaultProfileId = profileId;
        }
      }

      if (primaryEngineId === "builtin-react") {
        resolvedDefaultProfileId = "builtin-react";
      }

      // 2. 更新全局运行时配置（审批策略、主力引擎、可选自定义 API 与首启完成标记）
      await client.updateConfig({
        defaultProfileId: resolvedDefaultProfileId,
        approvalPolicy: policy,
        autoApproveRead: policy !== "request_approval",
        notificationsEnabled,
        onboardingCompleted: true,
        ...(customApiOpen && customBaseUrl.trim()
          ? {
              modelBaseUrl: customBaseUrl.trim(),
              modelApiKey: customApiKey.trim(),
              modelName: customModelName.trim() || config.modelName,
            }
          : {}),
      });

      // 3. 如用户选择了首个项目目录且尚未创建该项目，自动创建项目空间（并可选组建全栈群组）
      let createdProjectId: string | undefined;
      const cleanPath = projectPath.trim();
      if (cleanPath) {
        const existingProj = projects.find((p) => p.paths.includes(cleanPath));
        if (existingProj) {
          createdProjectId = existingProj.id;
        } else {
          const fallbackName =
            cleanPath.split("/").filter(Boolean).pop() || "我的项目";
          const proj = await client.saveProject({
            name: projectName.trim() || fallbackName,
            paths: [cleanPath],
            color: "#3f3f46",
          });
          createdProjectId = proj.id;
          if (createStarterTeam) {
            await client
              .applySpacePreset(proj.id, "fullstack-squad")
              .catch(() => {});
          }
        }
      }

      onCompleted({
        createdProjectId,
        toast: "初始化配置已完成，欢迎使用 VibeOne",
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="VibeOne 初始化配置"
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/85 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-[540px] overflow-hidden rounded-[20px] border border-border bg-surface text-foreground shadow-2xl">
        {/* ==================== 独立页 1：连接本地 Agent ==================== */}
        {page === "agents" && (
          <div className="flex flex-col">
            <header className="flex items-center justify-between border-b border-border/70 px-6 py-4">
              <h1 className="text-[16px] font-semibold tracking-tight text-foreground">
                连接本地 Agent
              </h1>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void loadDetection()}
                  disabled={scanning}
                  className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
                  />
                  {scanning ? "扫描中…" : "重新扫描"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSkipOnboarding()}
                  className="text-[12px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  跳过
                </button>
              </div>
            </header>

            <div className="max-h-[65vh] overflow-y-auto px-6 py-5 space-y-3.5">
              <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                <span>
                  本机检测结果 · {readyCount} / {detected.length} 已安装
                </span>
                <span>已加载 {detected.length} 个检测插件</span>
              </div>

              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/60">
                {scanning && detected.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在自动检测本机已安装的 Agent…
                  </div>
                ) : (
                  detected.map((agent) => {
                    const isChecked = Boolean(enabledAdapters[agent.adapterId]);
                    const isAuthed = agent.authStatus === "authenticated";
                    const isInstalled = agent.installed;
                    return (
                      <div
                        key={agent.pluginId}
                        className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-accent/35"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground">
                          <EngineMarkIcon
                            name={agent.brandIcon || agent.adapterId}
                            className="h-4 w-4"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-medium text-foreground">
                              {agent.displayName}
                            </span>
                            {agent.source !== "builtin" && (
                              <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                插件扩展
                              </span>
                            )}
                          </div>
                          <div
                            className="mt-0.5 truncate text-[11px] text-muted-foreground font-mono"
                            title={agent.binaryPath || agent.installHint}
                          >
                            {isInstalled
                              ? [
                                  agent.version || agent.binaryPath,
                                  agent.skillsCount > 0
                                    ? `${agent.skillsCount} Skills`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : agent.installHint || "本机未检测到可执行文件"}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5">
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                !isInstalled
                                  ? "bg-muted-foreground/40"
                                  : isAuthed
                                    ? "bg-emerald-500"
                                    : "bg-amber-500"
                              }`}
                            />
                            {!isInstalled
                              ? "未安装"
                              : isAuthed
                                ? "已就绪"
                                : "待登录"}
                          </span>

                          <Switch
                            checked={isChecked}
                            disabled={!isInstalled}
                            className="data-[state=checked]:bg-foreground"
                            onCheckedChange={(checked) =>
                              setEnabledAdapters((prev) => ({
                                ...prev,
                                [agent.adapterId]: checked,
                              }))
                            }
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setPluginMessage(null);
                  setPage("plugins");
                }}
                className="flex w-full items-center justify-between rounded-xl border border-dashed border-border px-3.5 py-2.5 text-[12px] text-muted-foreground hover:border-foreground/30 hover:bg-accent/40 hover:text-foreground transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Plus className="h-3.5 w-3.5" />
                  添加更多 Agent 检测插件
                </span>
                <span className="text-[11px] opacity-75">
                  VibeOnePlugin · 装完自动多检测
                </span>
              </button>
            </div>

            <footer className="flex items-center justify-between border-t border-border/70 px-6 py-3.5">
              <span className="text-[11.5px] text-muted-foreground">
                已启用 {activeAdapters.length} 个本地引擎
              </span>
              <button
                type="button"
                onClick={() => setPage("policy")}
                className="inline-flex h-8 items-center justify-center rounded-full bg-foreground px-4 text-[12.5px] font-medium text-background transition-opacity hover:opacity-90 cursor-pointer"
              >
                继续
              </button>
            </footer>
          </div>
        )}

        {/* ==================== 独立页 1B：添加检测插件 ==================== */}
        {page === "plugins" && (
          <div className="flex flex-col">
            <header className="flex items-center justify-between border-b border-border/70 px-6 py-4">
              <h1 className="text-[16px] font-semibold tracking-tight text-foreground">
                扩展本机 Agent 检测
              </h1>
              <button
                type="button"
                onClick={() => setPage("agents")}
                className="text-[12px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                返回
              </button>
            </header>

            <div className="max-h-[65vh] overflow-y-auto px-6 py-5 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                  <span>官方适配器插件</span>
                  <span className="font-mono text-[10.5px]">
                    qymlxin/VibeOnePlugin
                  </span>
                </div>

                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/60">
                  {catalog.map((item) => {
                    const busy = installingId === item.pluginId;
                    return (
                      <div
                        key={item.pluginId}
                        className="flex items-center gap-3 px-3.5 py-2.5"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground">
                          <EngineMarkIcon
                            name={item.adapter.brandIcon || item.adapter.adapterId}
                            className="h-4 w-4"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-foreground">
                            {item.name}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {item.description}
                          </div>
                        </div>
                        {item.installed ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-[11px] text-muted-foreground">
                            <Check className="h-3 w-3" />
                            已安装
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(installingId)}
                            onClick={() => void handleInstallCatalogPlugin(item)}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-3 text-[11.5px] font-medium text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {busy ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" />
                                安装中
                              </>
                            ) : (
                              "安装"
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 自定义 GitHub / 本地目录插件安装 */}
              <div className="space-y-2">
                <div className="text-[11.5px] text-muted-foreground">
                  从自定义仓库或本地目录安装
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <GitBranch className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={customRepoUrl}
                      onChange={(e) => setCustomRepoUrl(e.target.value)}
                      placeholder="https://github.com/user/repo#subdir 或本地路径"
                      className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2.5 text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:border-foreground/40 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePickLocalPluginDir()}
                    title="选择本地插件目录"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!customRepoUrl.trim() || Boolean(installingId)}
                    onClick={() => void handleInstallCustomRepo()}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-foreground px-3 text-[12px] font-medium text-background hover:opacity-90 cursor-pointer disabled:opacity-40"
                  >
                    {installingId === "custom-git" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      "添加"
                    )}
                  </button>
                </div>
              </div>

              {pluginMessage && (
                <div
                  className={`rounded-xl border px-3 py-2 text-[11.5px] ${
                    pluginMessage.kind === "ok"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-destructive/30 bg-destructive/10 text-destructive"
                  }`}
                >
                  {pluginMessage.text}
                </div>
              )}
            </div>

            <footer className="flex items-center justify-between border-t border-border/70 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setPage("agents")}
                className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回检测列表
              </button>
              <button
                type="button"
                onClick={() => setPage("agents")}
                className="inline-flex h-8 items-center justify-center rounded-full bg-foreground px-4 text-[12.5px] font-medium text-background hover:opacity-90 cursor-pointer"
              >
                完成
              </button>
            </footer>
          </div>
        )}

        {/* ==================== 独立页 2：主力引擎与安全边界 ==================== */}
        {page === "policy" && (
          <div className="flex flex-col">
            <header className="flex items-center justify-between border-b border-border/70 px-6 py-4">
              <h1 className="text-[16px] font-semibold tracking-tight text-foreground">
                主力引擎与安全边界
              </h1>
              <button
                type="button"
                onClick={() => void handleSkipOnboarding()}
                className="text-[12px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                跳过
              </button>
            </header>

            <div className="max-h-[65vh] overflow-y-auto px-6 py-5 space-y-4">
              {/* 默认引擎与模型 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                  <span>默认引擎与模型</span>
                  <span>ACP 协议直连</span>
                </div>

                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/60">
                  {activeAdapters.map((agent) => {
                    const selected = primaryEngineId === agent.adapterId;
                    const chosenModel =
                      selectedModels[agent.adapterId] || agent.models[0] || "";
                    return (
                      <div
                        key={agent.adapterId}
                        onClick={() => setPrimaryEngineId(agent.adapterId)}
                        className={`relative flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                          selected ? "bg-accent/70" : "hover:bg-accent/35"
                        }`}
                      >
                        {selected && (
                          <span className="absolute inset-y-2 left-0 w-[2.5px] rounded-r bg-foreground" />
                        )}
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? "border-foreground bg-foreground"
                              : "border-muted-foreground/40"
                          }`}
                        >
                          {selected && (
                            <span className="h-1.5 w-1.5 rounded-full bg-background" />
                          )}
                        </span>
                        <EngineMarkIcon
                          name={agent.brandIcon || agent.adapterId}
                          className="h-4 w-4 shrink-0 text-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                          {agent.displayName}
                        </span>
                        {agent.models.length > 0 && (
                          <select
                            value={chosenModel}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setSelectedModels((prev) => ({
                                ...prev,
                                [agent.adapterId]: e.target.value,
                              }))
                            }
                            className="h-7 max-w-[165px] rounded-lg border border-border bg-surface px-2 text-[11.5px] font-mono text-foreground focus:outline-none cursor-pointer"
                          >
                            {agent.models.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}

                  {/* 内置 ReAct 引擎 */}
                  <div
                    onClick={() => setPrimaryEngineId("builtin-react")}
                    className={`relative flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                      primaryEngineId === "builtin-react"
                        ? "bg-accent/70"
                        : "hover:bg-accent/35"
                    }`}
                  >
                    {primaryEngineId === "builtin-react" && (
                      <span className="absolute inset-y-2 left-0 w-[2.5px] rounded-r bg-foreground" />
                    )}
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                        primaryEngineId === "builtin-react"
                          ? "border-foreground bg-foreground"
                          : "border-muted-foreground/40"
                      }`}
                    >
                      {primaryEngineId === "builtin-react" && (
                        <span className="h-1.5 w-1.5 rounded-full bg-background" />
                      )}
                    </span>
                    <EngineMarkIcon
                      name="vibeone"
                      className="h-4 w-4 shrink-0 text-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                      内置 ReAct 引擎
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {customModelName || config.modelName || "gpt-4o-mini"}
                    </span>
                  </div>

                  {/* 可折叠自定义 API 配置 */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setCustomApiOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3.5 py-2.5 text-[12px] text-muted-foreground hover:bg-accent/35 hover:text-foreground transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Plus className="h-3.5 w-3.5" />
                        自定义 API（OpenAI / DeepSeek / Ollama）
                      </span>
                      <span className="text-[11px]">
                        {customApiOpen ? "收起" : "配置 ›"}
                      </span>
                    </button>
                    {customApiOpen && (
                      <div className="space-y-2 border-t border-border/60 bg-surface/60 px-3.5 py-3">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={customBaseUrl}
                            onChange={(e) => setCustomBaseUrl(e.target.value)}
                            placeholder="API Base URL"
                            className="h-8 rounded-lg border border-border bg-background px-2.5 text-[11.5px] font-mono text-foreground focus:outline-none"
                          />
                          <input
                            type="text"
                            value={customModelName}
                            onChange={(e) => setCustomModelName(e.target.value)}
                            placeholder="模型名称"
                            className="h-8 rounded-lg border border-border bg-background px-2.5 text-[11.5px] font-mono text-foreground focus:outline-none"
                          />
                        </div>
                        <input
                          type="password"
                          value={customApiKey}
                          onChange={(e) => setCustomApiKey(e.target.value)}
                          placeholder="API Key（选填，留空则使用本机或演示模式）"
                          className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-[11.5px] font-mono text-foreground focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 应如何批准操作？（三档统一） */}
              <div className="space-y-2">
                <div className="text-[11.5px] text-muted-foreground">
                  应如何批准操作？
                </div>
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/60">
                  {APPROVAL_POLICY_OPTIONS.map((opt) => {
                    const selected = policy === opt.id;
                    const danger = Boolean(opt.danger);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPolicy(opt.id)}
                        className={`relative flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                          selected ? "bg-accent/70" : "hover:bg-accent/35"
                        }`}
                      >
                        {selected && (
                          <span
                            className={`absolute inset-y-2 left-0 w-[2.5px] rounded-r ${
                              danger ? "bg-orange-500" : "bg-foreground"
                            }`}
                          />
                        )}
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
                            className={`text-[13px] font-medium ${
                              danger
                                ? "text-orange-500 dark:text-orange-400"
                                : "text-foreground"
                            }`}
                          >
                            {opt.label}
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] ${
                              danger
                                ? "text-orange-500/85 dark:text-orange-400/85"
                                : "text-muted-foreground"
                            }`}
                          >
                            {opt.description}
                          </div>
                        </div>
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? danger
                                ? "border-orange-500 bg-orange-500"
                                : "border-foreground bg-foreground"
                              : danger
                                ? "border-orange-500/60"
                                : "border-muted-foreground/40"
                          }`}
                        >
                          {selected && (
                            <span className="h-1.5 w-1.5 rounded-full bg-background" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between px-0.5 pt-1 text-[12px] text-muted-foreground">
                <span>需要确认时发送桌面通知</span>
                <Switch
                  checked={notificationsEnabled}
                  className="data-[state=checked]:bg-foreground"
                  onCheckedChange={setNotificationsEnabled}
                />
              </div>
            </div>

            <footer className="flex items-center justify-between border-t border-border/70 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setPage("agents")}
                className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回
              </button>
              <button
                type="button"
                onClick={() => setPage("project")}
                className="inline-flex h-8 items-center justify-center rounded-full bg-foreground px-4 text-[12.5px] font-medium text-background hover:opacity-90 cursor-pointer"
              >
                继续
              </button>
            </footer>
          </div>
        )}

        {/* ==================== 独立页 3：绑定首个项目空间 ==================== */}
        {page === "project" && (
          <div className="flex flex-col">
            <header className="flex items-center justify-between border-b border-border/70 px-6 py-4">
              <h1 className="text-[16px] font-semibold tracking-tight text-foreground">
                绑定首个项目空间
              </h1>
              <button
                type="button"
                onClick={() => void handleSkipOnboarding()}
                className="text-[12px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                跳过
              </button>
            </header>

            <div className="max-h-[65vh] overflow-y-auto px-6 py-5 space-y-4">
              <div className="space-y-2">
                <div className="text-[11.5px] text-muted-foreground">
                  项目目录（选填，也可进入后再添加）
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={projectPath}
                    onChange={(e) => {
                      setProjectPath(e.target.value);
                      if (!projectName.trim()) {
                        const base =
                          e.target.value.split("/").filter(Boolean).pop() || "";
                        setProjectName(base);
                      }
                    }}
                    placeholder="/Users/you/projects/my-app"
                    className="h-9 flex-1 rounded-xl border border-border bg-background px-3 text-[12px] font-mono text-foreground placeholder:text-muted-foreground/60 focus:border-foreground/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickProjectDir()}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-[12px] font-medium text-foreground hover:bg-accent transition-colors cursor-pointer"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    选择目录
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11.5px] text-muted-foreground">
                  项目名称
                </div>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="例如：VibeOne Web"
                  className="h-9 w-full rounded-xl border border-border bg-background px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground/60 focus:border-foreground/40 focus:outline-none"
                />
              </div>

              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/60">
                <div className="flex items-center justify-between px-3.5 py-2.5 text-[12.5px]">
                  <div>
                    <div className="font-medium text-foreground">
                      自动配备项目 Leader
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      统筹当前项目的需求拆解与多成员协同
                    </div>
                  </div>
                  <span className="rounded-full bg-accent px-2 py-0.5 text-[10.5px] text-muted-foreground">
                    默认开启
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5 text-[12.5px]">
                  <div>
                    <div className="font-medium text-foreground">
                      同时组建默认协作群组
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      自动配备架构师、全栈开发与代码审查成员
                    </div>
                  </div>
                  <Switch
                    checked={createStarterTeam}
                    className="data-[state=checked]:bg-foreground"
                    onCheckedChange={setCreateStarterTeam}
                  />
                </div>
              </div>

              {submitError && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11.5px] text-destructive">
                  {submitError}
                </div>
              )}
            </div>

            <footer className="flex items-center justify-between border-t border-border/70 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setPage("policy")}
                className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinish()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-4 text-[12.5px] font-medium text-background hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                进入 VibeOne
              </button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}
