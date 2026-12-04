import { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChatView } from "@/features/chat/ChatView";
import { PluginCenterDialog } from "@/features/plugins/PluginCenterDialog";
import { SettingsDialog } from "@/features/settings/SettingsDialog";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { WorkspacePanel } from "@/features/workspace-panel/WorkspacePanel";
import {
  DaemonClient,
  applyEventToSessionDetail,
  applyEventToSessionList,
} from "@/lib/daemon";
import {
  chooseWorkspaceFolder,
  getDaemonConnection,
  sendDesktopNotification,
} from "@/lib/native";
import type {
  ApprovalDecision,
  PluginInfo,
  RuntimeConfig,
  SessionDetail,
  SessionSummary,
  Workspace,
} from "@/lib/types";

const DEFAULT_CONFIG: RuntimeConfig = {
  activeLoopPlugin: "builtin.loop.react",
  activeModelPlugin: "builtin.model.openai",
  modelBaseUrl: "https://api.openai.com/v1",
  modelApiKey: "",
  modelName: "gpt-4o-mini",
  acpCommand: "",
  acpArgs: [],
  autoApproveRead: true,
  theme: "dark",
};

export function App() {
  const [client, setClient] = useState<DaemonClient | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [config, setConfig] = useState<RuntimeConfig>(DEFAULT_CONFIG);

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("vibeone.theme");
    return saved === "light" ? "light" : "dark";
  });
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    localStorage.setItem("vibeone.theme", theme);
  }, [theme]);

  const bootstrap = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    try {
      const conn = await getDaemonConnection();
      const daemonClient = new DaemonClient(conn);
      const snap = await daemonClient.snapshot();
      setClient(daemonClient);
      setWorkspaces(snap.workspaces);
      setSessions(snap.sessions);
      setPlugins(snap.plugins);
      setConfig(snap.config);
      if (snap.sessions.length > 0) {
        const detail = await daemonClient.getSession(snap.sessions[0].id);
        setActiveSession(detail);
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!client) return;
    return client.subscribeEvents(
      (event) => {
        const p = event.payload;
        if (p.event === "workspace_added") {
          setWorkspaces((prev) =>
            prev.some((w) => w.id === p.workspace.id) ? prev : [...prev, p.workspace]
          );
        } else if (p.event === "plugin_changed") {
          setPlugins((prev) =>
            prev.some((i) => i.manifest.id === p.plugin.manifest.id)
              ? prev.map((item) =>
                  item.manifest.id === p.plugin.manifest.id ? p.plugin : item
                )
              : [...prev, p.plugin]
          );
        } else if (p.event === "config_changed") {
          setConfig(p.config);
        } else if (p.event === "approval_requested") {
          void sendDesktopNotification("VibeOne 需要审批确认", "请查看执行轨迹并确认操作");
        }

        setSessions((prev) => applyEventToSessionList(prev, event));
        setActiveSession((prev) => applyEventToSessionDetail(prev, event));
      },
      setWsConnected
    );
  }, [client]);

  const handleSelectSession = async (id: string) => {
    if (!client) return;
    const detail = await client.getSession(id);
    setActiveSession(detail);
  };

  const handleNewSession = async (wsPath?: string) => {
    if (!client) return;
    let targetWs = wsPath ?? workspaces[0]?.path;
    if (!targetWs) {
      const picked = await chooseWorkspaceFolder();
      if (!picked) return;
      targetWs = picked;
    }
    const created = await client.createSession(targetWs);
    setActiveSession(created);
  };

  const handleDeleteSession = async (id: string) => {
    if (!client) return;
    await client.deleteSession(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSession?.id === id) {
      setActiveSession(null);
    }
  };

  const handleAddWorkspace = async () => {
    if (!client) return;
    const picked = await chooseWorkspaceFolder();
    if (!picked) return;
    await client.addWorkspace(picked);
  };

  const handleSend = async (text: string) => {
    if (!client || !activeSession) return;
    await client.sendMessage(activeSession.id, text);
  };

  const handleCancel = async () => {
    if (!client || !activeSession) return;
    await client.cancelTurn(activeSession.id);
  };

  const handleResolveApproval = async (
    approvalId: string,
    decision: ApprovalDecision
  ) => {
    if (!client || !activeSession) return;
    await client.resolveApproval(activeSession.id, approvalId, decision);
  };

  if (booting) {
    return (
      <div className="flex h-full w-full bg-background p-6 gap-6">
        <Skeleton className="h-full w-64 shrink-0" />
        <div className="flex-1 space-y-4">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-32 w-3/4 mx-auto" />
          <Skeleton className="h-24 w-2/3 mx-auto" />
        </div>
      </div>
    );
  }

  if (bootError || !client) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-background p-6">
        <div className="max-w-md rounded-2xl border border-border bg-surface p-6 text-center space-y-4 shadow-lg">
          <AlertCircle className="mx-auto h-8 w-8 text-destructive" />
          <h2 className="text-base font-semibold">无法连接到 VibeOne Daemon</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {bootError ?? "请确认本地核心服务已运行"}
          </p>
          <Button onClick={() => void bootstrap()}>
            <RefreshCw className="h-4 w-4" />
            重新连接
          </Button>
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
        <Sidebar
          workspaces={workspaces}
          sessions={sessions}
          activeSessionId={activeSession?.id ?? null}
          wsConnected={wsConnected}
          pluginCount={plugins.filter((p) => p.manifest.enabled).length}
          theme={theme}
          onSelectSession={(id) => void handleSelectSession(id)}
          onNewSession={(ws) => void handleNewSession(ws)}
          onDeleteSession={(id) => void handleDeleteSession(id)}
          onAddWorkspace={() => void handleAddWorkspace()}
          onOpenPlugins={() => setPluginsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        />

        <ChatView
          session={activeSession}
          config={config}
          rightPanelOpen={rightPanelOpen}
          onToggleRightPanel={() => setRightPanelOpen((v) => !v)}
          onSend={handleSend}
          onCancel={handleCancel}
          onResolveApproval={handleResolveApproval}
          onCreateDefaultSession={() => handleNewSession()}
        />

        {rightPanelOpen && (
          <WorkspacePanel
            client={client}
            workspacePath={
              activeSession?.workspacePath ?? workspaces[0]?.path ?? null
            }
            sessionId={activeSession?.id ?? null}
          />
        )}

        <PluginCenterDialog
          open={pluginsOpen}
          onOpenChange={setPluginsOpen}
          plugins={plugins}
          onTogglePlugin={async (id, enabled) => {
            await client.togglePlugin(id, enabled);
          }}
          onInstallLocal={async (path) => {
            await client.installLocalPlugin(path);
          }}
        />

        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          config={config}
          plugins={plugins}
          connection={client.connection}
          theme={theme}
          onSetTheme={setTheme}
          onSaveConfig={async (patch) => {
            const next = await client.updateConfig(patch);
            setConfig(next);
          }}
        />
      </div>
    </TooltipProvider>
  );
}
