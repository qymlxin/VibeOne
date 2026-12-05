import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChatView } from "@/features/chat/ChatView";
import {
  CreateSessionDialog,
  type CreateSessionKind,
} from "@/features/chat/CreateSessionDialog";
import { NewSessionView } from "@/features/chat/NewSessionView";
import { PhoneGate } from "@/features/remote/PhoneGate";
import { SettingsCenter } from "@/features/settings/SettingsCenter";
import { CreateProjectDialog } from "@/features/sidebar/CreateProjectDialog";
import { Sidebar, type SidebarSpaceScope } from "@/features/sidebar/Sidebar";
import { GroupChatView } from "@/features/spaces/GroupChatView";
import { PromoteToAgentDialog } from "@/features/spaces/PromoteToAgentDialog";
import { SpaceOverview } from "@/features/spaces/SpaceOverview";
import { WindowBar } from "@/features/workbench/WindowBar";
import { ContextWorkbench } from "@/features/workspace-panel/ContextWorkbench";
import { SplitHandle } from "@/features/workspace-panel/SplitHandle";
import { useThemeSync } from "@/lib/appearance";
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
  AppSnapshot,
  ApprovalDecision,
  AttachmentMeta,
  SessionDetail,
  WorkspaceGitDiffEntry,
} from "@/lib/types";

type ActiveView =
  | { kind: "home" }
  | { kind: "new_session" }
  | { kind: "session"; sessionId: string }
  | { kind: "group"; groupId: string }
  | { kind: "settings"; page: string };

export function App() {
  const [client, setClient] = useState<DaemonClient | null>(null);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [needsPhonePairing, setNeedsPhonePairing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>({ kind: "home" });
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);

  const [sidebarWidth, setSidebarWidth] = useState(228);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const hoverCloseTimer = useRef<number | null>(null);

  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [panelWidth, setPanelWidth] = useState(460);
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [requestedTab, setRequestedTab] = useState<{
    kind: string;
    key: string;
    runId?: string;
    changes?: WorkspaceGitDiffEntry[];
    filePath?: string;
    viewMode?: "preview" | "source";
  } | null>(null);

  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [sidebarSpace, setSidebarSpace] = useState<SidebarSpaceScope>(null);
  const [createDialog, setCreateDialog] = useState<{
    open: boolean;
    kind: CreateSessionKind;
    projectId?: string | null;
    joinTeamId?: string | null;
  }>({ open: false, kind: "direct" });
  const [promoteTarget, setPromoteTarget] = useState<{
    id: string;
    title: string;
    projectId?: string | null;
    profileId?: string | null;
  } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  const effectiveTheme = useThemeSync(
    snapshot?.config.theme ?? "dark",
    snapshot?.config.accentColor ?? "#2563eb"
  );

  const bootstrap = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    setNeedsPhonePairing(false);
    try {
      const conn = await getDaemonConnection();
      const daemonClient = new DaemonClient(conn);
      const snap = await daemonClient.snapshot();
      setClient(daemonClient);
      setSnapshot(snap);
      if (snap.projects.length > 0) {
        setActiveProjectId((prev) => prev ?? snap.projects[0].id);
      }
      const firstOpenSession = snap.sessions.find((s) => !s.archived);
      if (firstOpenSession) {
        const detail = await daemonClient.getSession(firstOpenSession.id);
        setActiveSession(detail);
        setActiveView({ kind: "session", sessionId: detail.id });
      } else {
        setActiveView({ kind: "home" });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "REMOTE_PAIRING_REQUIRED") {
        setNeedsPhonePairing(true);
      } else {
        setBootError(msg);
      }
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // ⌘B 收起/固定左侧边栏，⌘N 快速新建任务（对齐 Trae CN Agent 快捷键）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((prev) => {
          const next = !prev;
          if (!next) setSidebarHovered(false);
          return next;
        });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCreateDialog({ open: true, kind: "direct" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openHoverDrawer = () => {
    if (hoverCloseTimer.current !== null) {
      window.clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
    setSidebarHovered(true);
  };

  const scheduleCloseHoverDrawer = () => {
    if (hoverCloseTimer.current !== null) {
      window.clearTimeout(hoverCloseTimer.current);
    }
    hoverCloseTimer.current = window.setTimeout(() => {
      setSidebarHovered(false);
      hoverCloseTimer.current = null;
    }, 180);
  };

  useEffect(() => {
    if (!client) return;
    return client.subscribeEvents(
      (event) => {
        const p = event.payload;
        setSnapshot((prev) => {
          if (!prev) return prev;
          const next = { ...prev };
          if (p.event === "workspace_added") {
            if (!next.workspaces.some((w) => w.id === p.workspace.id)) {
              next.workspaces = [...next.workspaces, p.workspace];
            }
          } else if (p.event === "project_saved") {
            const exists = next.projects.some((pr) => pr.id === p.project.id);
            next.projects = exists
              ? next.projects.map((pr) => (pr.id === p.project.id ? p.project : pr))
              : [...next.projects, p.project];
          } else if (p.event === "project_deleted") {
            next.projects = next.projects.filter((pr) => pr.id !== p.projectId);
          } else if (p.event === "space_updated") {
            next.spaceAgents = p.agents;
            next.spaceGroups = p.groups;
          } else if (p.event === "group_message_added") {
            next.spaceGroups = next.spaceGroups.map((g) =>
              g.id === p.groupId
                ? { ...g, messages: [...g.messages, p.message] }
                : g
            );
          } else if (p.event === "profiles_updated") {
            next.profiles = p.profiles;
          } else if (p.event === "plugin_changed") {
            const exists = next.plugins.some(
              (pl) => pl.manifest.id === p.plugin.manifest.id
            );
            next.plugins = exists
              ? next.plugins.map((pl) =>
                  pl.manifest.id === p.plugin.manifest.id ? p.plugin : pl
                )
              : [...next.plugins, p.plugin];
          } else if (p.event === "config_changed") {
            next.config = p.config;
          } else if (p.event === "remote_changed") {
            next.remote = p.remote;
          } else if (p.event === "approval_requested") {
            void sendDesktopNotification("VibeOne 需要审批确认", "请查看执行轨迹并确认操作");
          } else if (p.event === "input_requested") {
            void sendDesktopNotification("VibeOne 等待补充信息", "请填写表单参数以便继续执行");
          }

          next.sessions = applyEventToSessionList(next.sessions, event);
          return next;
        });

        setActiveSession((prev) => applyEventToSessionDetail(prev, event));
      },
      setWsConnected
    );
  }, [client]);

  const activeProject =
    snapshot?.projects.find((p) => p.id === activeProjectId) ??
    snapshot?.projects[0] ??
    null;

  const openSession = async (id: string) => {
    if (!client) return;
    const detail = await client.getSession(id);
    setActiveSession(detail);
    setActiveView({ kind: "session", sessionId: id });
  };

  if (needsPhonePairing) {
    return <PhoneGate onPaired={() => void bootstrap()} />;
  }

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

  if (bootError || !client || !snapshot) {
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

  const activeGroup =
    activeView.kind === "group"
      ? snapshot.spaceGroups.find((g) => g.id === activeView.groupId) ?? null
      : null;

  const sidebarProps = {
    projects: snapshot.projects,
    activeProject,
    sessions: snapshot.sessions,
    spaceAgents: snapshot.spaceAgents,
    groups: snapshot.spaceGroups,
    profiles: snapshot.profiles,
    sidebarSpace,
    activeView,
    wsConnected,
    remote: snapshot.remote,
    pluginCount: snapshot.plugins.filter((p) => p.manifest.enabled).length,
    themeMode: snapshot.config.theme,
    effectiveTheme,
    width: sidebarWidth,
    onSelectProject: (pid: string) => {
      setActiveProjectId(pid);
      setActiveView({ kind: "home" });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onEnterSpace: (scope: SidebarSpaceScope) => {
      setSidebarSpace(scope);
    },
    onOpenNewProject: () => setNewProjectOpen(true),
    onOpenHome: () => {
      setSidebarSpace(null);
      setActiveView({ kind: "home" });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onOpenNewSession: (opts?: {
      projectId?: string;
      kind?: CreateSessionKind;
      joinTeamId?: string;
    }) => {
      setCreateDialog({
        open: true,
        kind: opts?.kind ?? "direct",
        projectId: opts?.projectId ?? activeProject?.id ?? null,
        joinTeamId: opts?.joinTeamId ?? null,
      });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onOpenArtifacts: () => {
      setRightPanelOpen(true);
      setRequestedTab({ kind: "artifacts", key: `artifacts-${Date.now()}` });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onOpenCode: () => {
      setRightPanelOpen(true);
      setRequestedTab({ kind: "files", key: `files-${Date.now()}` });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onSelectSession: (id: string) => {
      void openSession(id);
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onSelectGroup: (gid: string) => {
      setActiveView({ kind: "group", groupId: gid });
      setSidebarSpace({ kind: "team", groupId: gid });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onAddAgentToTeam: async (groupId: string, agentId: string) => {
      const target = snapshot.spaceGroups.find((g) => g.id === groupId);
      if (!target) return;
      const next = Array.from(
        new Set([
          ...target.memberAgentIds.filter((id) => id !== target.masterAgentId),
          agentId,
        ])
      );
      await client.updateTeamMembers(groupId, next);
      showToast(`已将 Agent 加入「${target.name}」`);
    },
    onPromoteSession: (s: {
      id: string;
      title: string;
      projectId?: string | null;
      profileId?: string | null;
    }) => {
      setPromoteTarget(s);
    },
    onRenameSession: async (id: string, title: string) => {
      await client.patchSessionMeta(id, { title });
    },
    onTogglePinSession: async (id: string, pinned: boolean) => {
      await client.patchSessionMeta(id, { pinned });
    },
    onArchiveSession: async (id: string) => {
      await client.patchSessionMeta(id, { archived: true });
      if (activeView.kind === "session" && activeView.sessionId === id) {
        setActiveView({ kind: "home" });
      }
    },
    onDeleteSession: async (id: string) => {
      try {
        await client.deleteSession(id);
        if (activeView.kind === "session" && activeView.sessionId === id) {
          setActiveSession(null);
          setActiveView({ kind: "home" });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "删除会话失败");
      }
    },
    onOpenSettings: (page = "general") => {
      setActiveView({ kind: "settings", page });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onChangeTheme: (theme: string) => {
      void client.updateConfig({ theme });
    },
  };

  const windowTitle =
    activeView.kind === "settings"
      ? "设置"
      : activeView.kind === "new_session"
        ? "新建对话"
        : activeView.kind === "group" && activeGroup
          ? activeGroup.name
          : activeView.kind === "session" && activeSession
            ? activeSession.title
            : activeProject?.name ?? "所有项目";

  return (
    <TooltipProvider>
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
        {/* 重构前经典顶部通栏窗口栏（Editorial Cobalt 紧凑 38px） */}
        <WindowBar
          title={windowTitle}
          projects={snapshot.projects}
          activeProject={activeProject}
          sidebarOpen={!sidebarCollapsed}
          rightPanelOpen={rightPanelOpen}
          wsConnected={wsConnected}
          settingsOpen={activeView.kind === "settings"}
          onToggleSidebar={() => {
            setSidebarCollapsed((prev) => !prev);
            setSidebarHovered(false);
          }}
          onToggleRightPanel={() => {
            if (activeView.kind === "settings") {
              setActiveView(
                activeSession
                  ? { kind: "session", sessionId: activeSession.id }
                  : { kind: "home" }
              );
              setRightPanelOpen(true);
            } else {
              setRightPanelOpen((v) => !v);
            }
          }}
          onSelectProject={(pid) => {
            setActiveProjectId(pid);
            setActiveView({ kind: "home" });
          }}
          onOpenNewProject={() => setNewProjectOpen(true)}
        />

        {/* 下方无缝三栏工作台（零冗余灰边，最大内容密度） */}
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* 常驻左侧边栏 + 零重渲染双向拖收分隔条 */}
          {!sidebarCollapsed && activeView.kind !== "settings" && (
            <>
              <Sidebar {...sidebarProps} />
              <SplitHandle
                side="left"
                width={sidebarWidth}
                min={196}
                max={340}
                onResize={setSidebarWidth}
                onCollapse={() => setSidebarCollapsed(true)}
                onExpand={() => setSidebarCollapsed(false)}
              />
            </>
          )}

          {/* 收起态左边缘悬停抽屉（兼顾经典顶栏切换与贴边快速滑出） */}
          {sidebarCollapsed && activeView.kind !== "settings" && (
            <>
              <div
                onMouseEnter={openHoverDrawer}
                className="fixed left-0 top-[38px] bottom-0 z-30 w-2.5 cursor-pointer"
                aria-label="移至左边缘展开会话栏"
              />
              <div
                onMouseEnter={openHoverDrawer}
                onMouseLeave={scheduleCloseHoverDrawer}
                className={`fixed left-0 top-[38px] bottom-0 z-40 transition-transform duration-150 ease-out ${
                  sidebarHovered
                    ? "translate-x-0 pointer-events-auto"
                    : "-translate-x-full pointer-events-none"
                }`}
              >
                <Sidebar {...sidebarProps} floating />
              </div>
            </>
          )}

          {/* 中央主视图路由 */}
          {activeView.kind === "settings" ? (
            <SettingsCenter
              client={client}
              snapshot={snapshot}
              initialPage={activeView.page}
              onBack={() =>
                activeSession
                  ? setActiveView({ kind: "session", sessionId: activeSession.id })
                  : setActiveView({ kind: "home" })
              }
              onOpenSession={(id) => void openSession(id)}
              onNewProject={() => setNewProjectOpen(true)}
            />
          ) : activeView.kind === "home" ? (
            <SpaceOverview
              projects={snapshot.projects}
              scopedProject={
                sidebarSpace?.kind === "project"
                  ? snapshot.projects.find((p) => p.id === sidebarSpace.projectId) ??
                    null
                  : null
              }
              sessions={snapshot.sessions}
              agents={snapshot.spaceAgents}
              groups={snapshot.spaceGroups}
              profiles={snapshot.profiles}
              onEnterProject={(proj) => {
                setActiveProjectId(proj.id);
                setSidebarSpace({ kind: "project", projectId: proj.id });
                setActiveView({ kind: "home" });
              }}
              onOpenSession={(sid) => void openSession(sid)}
              onOpenGroup={(gid) => {
                setActiveView({ kind: "group", groupId: gid });
                setSidebarSpace({ kind: "team", groupId: gid });
              }}
              onOpenCode={() => {
                setRightPanelOpen(true);
                setRequestedTab({ kind: "files", key: `files-${Date.now()}` });
              }}
              onApplyPreset={async (pid, presetId) => {
                const g = await client.applySpacePreset(pid, presetId);
                setActiveView({ kind: "group", groupId: g.id });
                setSidebarSpace({ kind: "team", groupId: g.id });
              }}
              onNewSession={(kind) =>
                setCreateDialog({
                  open: true,
                  kind: kind ?? "direct",
                  projectId:
                    (sidebarSpace?.kind === "project"
                      ? sidebarSpace.projectId
                      : activeProject?.id) ?? null,
                })
              }
              onNewProject={() => setNewProjectOpen(true)}
            />
          ) : activeView.kind === "new_session" ? (
            <NewSessionView
              projects={snapshot.projects}
              activeProject={activeProject}
              profiles={snapshot.profiles}
              defaultProfileId={snapshot.config.defaultProfileId}
              onAddWorkspace={async () => {
                const chosen = await chooseWorkspaceFolder();
                if (chosen) {
                  await client.addWorkspace(chosen);
                }
              }}
              onCreate={async (opts) => {
                const detail = await client.createSession({
                  workspacePath: opts.workspacePath,
                  projectId: opts.projectId,
                  profileId: opts.profileId,
                  title: opts.title,
                  avatarColor: opts.avatarColor,
                  avatarShape: opts.avatarShape,
                });
                setActiveSession(detail);
                setActiveView({ kind: "session", sessionId: detail.id });
                if (opts.initialPrompt) {
                  await client.sendMessage(detail.id, opts.initialPrompt, []);
                }
              }}
            />
          ) : activeView.kind === "group" && activeGroup ? (
            <GroupChatView
              group={activeGroup}
              agents={snapshot.spaceAgents}
              sessions={snapshot.sessions}
              profiles={snapshot.profiles}
              onSendMessage={async (gid, content) => {
                await client.sendGroupMessage(gid, content);
              }}
              onUpdateMembers={async (gid, memberIds) => {
                await client.updateTeamMembers(gid, memberIds);
                showToast("已更新 Agent Team 成员");
              }}
              onOpenAgentSession={(sid) => void openSession(sid)}
              onCreateTeamAgent={(teamId, pid) =>
                setCreateDialog({
                  open: true,
                  kind: "agent",
                  projectId: pid,
                  joinTeamId: teamId,
                })
              }
              onEnterTeamSpaceSidebar={(teamId) =>
                setSidebarSpace({ kind: "team", groupId: teamId })
              }
              onDeleteGroup={async (gid) => {
                await client.deleteSpaceGroup(gid);
                if (sidebarSpace?.kind === "team" && sidebarSpace.groupId === gid) {
                  setSidebarSpace(null);
                }
                setActiveView({ kind: "home" });
              }}
            />
          ) : activeSession ? (
            (() => {
              const boundAgent =
                snapshot.spaceAgents.find((a) => a.sessionId === activeSession.id) ??
                null;
              const parentTeam = boundAgent
                ? (boundAgent.teamId
                    ? snapshot.spaceGroups.find((g) => g.id === boundAgent.teamId)
                    : sidebarSpace?.kind === "team"
                      ? snapshot.spaceGroups.find(
                          (g) =>
                            g.id === sidebarSpace.groupId &&
                            g.memberAgentIds.includes(boundAgent.id)
                        )
                      : snapshot.spaceGroups.find((g) =>
                          g.memberAgentIds.includes(boundAgent.id)
                        )) ?? null
                : null;
              return (
            <ChatView
              client={client}
              session={activeSession}
              config={snapshot.config}
              profiles={snapshot.profiles}
              spaceAgents={snapshot.spaceAgents.filter(
                (a) => !activeProject || a.projectId === activeProject.id
              )}
              boundAgent={boundAgent}
              parentTeam={
                parentTeam ? { id: parentTeam.id, name: parentTeam.name } : null
              }
              onBackToTeam={(gid) => setActiveView({ kind: "group", groupId: gid })}
              onPromoteToAgent={() =>
                setPromoteTarget({
                  id: activeSession.id,
                  title: activeSession.title,
                  projectId: activeSession.projectId,
                  profileId: activeSession.profileId,
                })
              }
              externalDraftText={draftText}
              onConsumeExternalDraft={() => setDraftText("")}
              onSend={async (text: string, attachments: AttachmentMeta[]) => {
                await client.sendMessage(activeSession.id, text, attachments);
              }}
              onCancel={async () => {
                await client.cancelTurn(activeSession.id);
              }}
              onResume={async () => {
                await client.resumeSession(activeSession.id);
              }}
              onQueueAction={async (action, messageId) => {
                await client.manageQueue(activeSession.id, action, messageId);
              }}
              onResolveApproval={async (approvalId: string, decision: ApprovalDecision) => {
                await client.resolveApproval(activeSession.id, approvalId, decision);
              }}
              onResolveInput={async (inputId, cancelled, values) => {
                await client.resolveInput(activeSession.id, inputId, cancelled, values);
              }}
              onOpenPanelTab={(kind, extra) => {
                setRightPanelOpen(true);
                setRequestedTab({
                  kind,
                  key: `${kind}-${Date.now()}`,
                  ...extra,
                });
              }}
              onSaveArtifact={async (title, content, turnId) => {
                await client.saveArtifact(activeSession.id, {
                  turnId,
                  title,
                  content,
                });
                showToast("已保存为会话产物快照");
              }}
            />
              );
            })()
          ) : (
            <SpaceOverview
              projects={snapshot.projects}
              scopedProject={
                sidebarSpace?.kind === "project"
                  ? snapshot.projects.find((p) => p.id === sidebarSpace.projectId) ??
                    null
                  : null
              }
              sessions={snapshot.sessions}
              agents={snapshot.spaceAgents}
              groups={snapshot.spaceGroups}
              profiles={snapshot.profiles}
              onEnterProject={(proj) => {
                setActiveProjectId(proj.id);
                setSidebarSpace({ kind: "project", projectId: proj.id });
                setActiveView({ kind: "home" });
              }}
              onOpenSession={(sid) => void openSession(sid)}
              onOpenGroup={(gid) => {
                setActiveView({ kind: "group", groupId: gid });
                setSidebarSpace({ kind: "team", groupId: gid });
              }}
              onOpenCode={() => {
                setRightPanelOpen(true);
                setRequestedTab({ kind: "files", key: `files-${Date.now()}` });
              }}
              onApplyPreset={async (pid, presetId) => {
                const g = await client.applySpacePreset(pid, presetId);
                setActiveView({ kind: "group", groupId: g.id });
                setSidebarSpace({ kind: "team", groupId: g.id });
              }}
              onNewSession={(kind) =>
                setCreateDialog({
                  open: true,
                  kind: kind ?? "direct",
                  projectId:
                    (sidebarSpace?.kind === "project"
                      ? sidebarSpace.projectId
                      : activeProject?.id) ?? null,
                })
              }
              onNewProject={() => setNewProjectOpen(true)}
            />
          )}

          {/* 右侧可拖拽无缝工作区面板（设置页面时视觉隐藏但保留终端/网页标签状态） */}
          {rightPanelOpen && (
            <div className={activeView.kind === "settings" ? "hidden" : "contents"}>
              <SplitHandle
                width={panelWidth}
                min={300}
                max={820}
                onResize={setPanelWidth}
                onCollapse={() => setRightPanelOpen(false)}
                onExpand={() => setRightPanelOpen(true)}
              />
              <ContextWorkbench
                client={client}
                snapshot={snapshot}
                session={activeSession}
                activeWorkspacePath={
                  activeGroup
                    ? snapshot.projects.find((p) => p.id === activeGroup.projectId)
                        ?.paths[0] ?? activeProject?.paths[0]
                    : activeProject?.paths[0]
                }
                plugins={snapshot.plugins}
                requestedTab={requestedTab}
                onConsumeRequestedTab={() => setRequestedTab(null)}
                width={panelWidth}
                expanded={panelExpanded}
                panelVisible={
                  activeView.kind !== "settings" &&
                  !newProjectOpen &&
                  !createDialog.open &&
                  !promoteTarget
                }
                onToggleExpand={() => setPanelExpanded((v) => !v)}
                onClosePanel={() => setRightPanelOpen(false)}
                onInsertDraft={(txt) => setDraftText(txt)}
                onNotify={showToast}
              />
            </div>
          )}
        </div>

        <CreateSessionDialog
          open={createDialog.open}
          initialKind={createDialog.kind}
          initialProjectId={createDialog.projectId ?? activeProject?.id}
          initialJoinTeamId={createDialog.joinTeamId}
          projects={snapshot.projects}
          workspaces={snapshot.workspaces}
          profiles={snapshot.profiles}
          defaultProfileId={snapshot.config.defaultProfileId}
          spaceAgents={snapshot.spaceAgents}
          spaceGroups={snapshot.spaceGroups}
          onClose={() => setCreateDialog((prev) => ({ ...prev, open: false }))}
          onChooseFolder={chooseWorkspaceFolder}
          onProbeProfile={(prof) =>
            client.probeProfile({
              loopPlugin: prof.loopPlugin,
              baseUrl: prof.baseUrl,
              apiKey: prof.apiKey,
              modelName: prof.modelName,
              acpCommand: prof.acpCommand,
              acpArgs: prof.acpArgs,
            })
          }
          onCreateDirect={async (body) => {
            const created = await client.createSession({
              workspacePath: body.workspacePath,
              projectId: body.projectId,
              profileId: body.profileId,
              model: body.model,
              title: body.title,
            });
            setActiveSession(created);
            setActiveView({ kind: "session", sessionId: created.id });
            showToast(
              body.model
                ? `已创建单聊（模型：${body.model}）`
                : "已创建单聊会话"
            );
          }}
          onCreateAgent={async (body) => {
            const agent = await client.saveSpaceAgent(body);
            if (body.joinTeamId) {
              setActiveView({ kind: "group", groupId: body.joinTeamId });
              showToast(`已创建群专属 Agent @${agent.name} 并加入团队`);
            } else if (agent.sessionId) {
              await openSession(agent.sessionId);
              showToast(`已创建预设 Agent @${agent.name}`);
            }
          }}
          onCreateTeam={async (body) => {
            const team = await client.createSpaceGroup(body);
            setActiveView({ kind: "group", groupId: team.id });
            setSidebarSpace({ kind: "team", groupId: team.id });
            showToast(`已创建 Agent Team「${team.name}」并配备默认 Master 指挥官`);
          }}
        />

        <CreateProjectDialog
          open={newProjectOpen}
          onOpenChange={setNewProjectOpen}
          onCreate={async (data) => {
            const proj = await client.saveProject(data);
            setActiveProjectId(proj.id);
            setActiveView({ kind: "home" });
          }}
        />

        <PromoteToAgentDialog
          open={Boolean(promoteTarget)}
          onOpenChange={(open) => {
            if (!open) setPromoteTarget(null);
          }}
          session={promoteTarget}
          projects={snapshot.projects}
          profiles={snapshot.profiles}
          defaultProjectId={activeProject?.id}
          onPromote={async (sid, body) => {
            const agent = await client.promoteSessionToAgent(sid, body);
            showToast(`已将单聊转为 Agent @${agent.name}，现在可加入任意 Agent Team`);
          }}
        />

        {toast && (
          <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border bg-surface-elevated px-4 py-1.5 text-xs text-foreground shadow-lg">
            {toast}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
