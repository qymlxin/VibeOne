import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Crown,
  LayoutGrid,
  MessageSquare,
  Plus,
  RefreshCw,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChatView } from "@/features/chat/ChatView";
import {
  CreateSessionDialog,
  type CreateSessionKind,
} from "@/features/chat/CreateSessionDialog";
import { NewSessionView } from "@/features/chat/NewSessionView";
import { OnboardingModal } from "@/features/onboarding/OnboardingModal";
import { PhoneGate } from "@/features/remote/PhoneGate";
import { GlobalSearchPalette } from "@/features/search/GlobalSearchPalette";
import { SettingsCenter } from "@/features/settings/SettingsCenter";
import {
  ActivityRail,
  type RailSection,
} from "@/features/sidebar/ActivityRail";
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
  SpaceAgent,
  WebAnnotationItem,
  WorkspaceGitDiffEntry,
} from "@/lib/types";

type ActiveView =
  | { kind: "home" }
  | { kind: "project_overview"; projectId: string }
  | { kind: "new_session" }
  | { kind: "session"; sessionId: string }
  | { kind: "group"; groupId: string }
  | { kind: "settings"; page: string };

interface CenterTab {
  id: string;
  kind: "project_overview" | "session" | "group";
  targetId: string;
}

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
  // 每项目独立标签栈：切换项目空间时整窗标签完全隔离，互不串台
  const [tabsByProject, setTabsByProject] = useState<Record<string, CenterTab[]>>({});

  const [sidebarWidth, setSidebarWidth] = useState(246);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [hoverPreviewScope, setHoverPreviewScope] = useState<SidebarSpaceScope>(null);
  const hoverCloseTimer = useRef<number | null>(null);

  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [panelWidth, setPanelWidth] = useState(440);
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440
  );
  const [requestedTab, setRequestedTab] = useState<{
    kind: string;
    key: string;
    runId?: string;
    changes?: WorkspaceGitDiffEntry[];
    filePath?: string;
    viewMode?: "preview" | "source";
  } | null>(null);

  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(() =>
    new URLSearchParams(window.location.search).get("onboarding") === "1"
  );
  const autoOnboardingCheckedRef = useRef(false);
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
  const [webAnnotations, setWebAnnotations] = useState<WebAnnotationItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setRightPanelOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, []);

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

  // 向指定项目空间（默认当前项目）的独立标签栈压入标签页
  const pushCenterTab = useCallback(
    (tab: CenterTab, projectId?: string | null) => {
      const scopeKey = projectId || activeProjectId || "__global__";
      setTabsByProject((prev) => {
        const list = prev[scopeKey] ?? [];
        if (list.some((t) => t.id === tab.id)) return prev;
        return { ...prev, [scopeKey]: [...list, tab] };
      });
    },
    [activeProjectId]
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
        const firstProj = snap.projects[0];
        setActiveProjectId((prev) => prev ?? firstProj.id);
        setTabsByProject((prev) =>
          prev[firstProj.id]?.length
            ? prev
            : {
                ...prev,
                [firstProj.id]: [
                  {
                    id: `overview:${firstProj.id}`,
                    kind: "project_overview",
                    targetId: firstProj.id,
                  },
                ],
              }
        );
      }
      // 默认进入全新设计的全局首页总览，左侧即刻展示参考图风格的状态优先动态流
      setSidebarSpace(null);
      setActiveView({ kind: "home" });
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

  // 监听窗口宽度变化，动态限制右侧面板最大宽度以保证中央对话区始终有充足可读空间；Esc 退出右侧全屏
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!snapshot || autoOnboardingCheckedRef.current) return;
    autoOnboardingCheckedRef.current = true;
    if (!snapshot.config.onboardingCompleted && snapshot.projects.length === 0) {
      setOnboardingOpen(true);
    }
  }, [snapshot]);

  // ⌘B 收起/固定左侧边栏，⌘N 快速新建任务，Esc 退出右侧工作台全屏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && panelExpanded) {
        setPanelExpanded(false);
        return;
      }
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
  }, [panelExpanded]);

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
              ? next.projects.map((pr) =>
                  pr.id === p.project.id ? p.project : pr
                )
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
            void sendDesktopNotification(
              "VibeOne 需要审批确认",
              "请查看执行轨迹并确认操作"
            );
          } else if (p.event === "input_requested") {
            void sendDesktopNotification(
              "VibeOne 等待补充信息",
              "请填写表单参数以便继续执行"
            );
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

  const openProjectOverview = useCallback(
    (projectId: string) => {
      setActiveProjectId(projectId);
      setSidebarSpace({ kind: "project", projectId });
      pushCenterTab(
        {
          id: `overview:${projectId}`,
          kind: "project_overview",
          targetId: projectId,
        },
        projectId
      );
      setActiveView({ kind: "project_overview", projectId });
    },
    [pushCenterTab]
  );

  const openSession = useCallback(
    async (id: string) => {
      if (!client) return;
      try {
        const detail = await client.getSession(id);
        setActiveSession(detail);
        const targetProjId = detail.projectId ?? activeProjectId;
        if (detail.projectId) {
          setActiveProjectId(detail.projectId);
          setSidebarSpace({ kind: "project", projectId: detail.projectId });
        }
        pushCenterTab(
          { id: `session:${id}`, kind: "session", targetId: id },
          targetProjId
        );
        setActiveView({ kind: "session", sessionId: id });
      } catch (err) {
        showToast(
          err instanceof Error ? `无法打开会话：${err.message}` : "无法打开会话"
        );
      }
    },
    [client, activeProjectId, pushCenterTab, showToast]
  );

  const openGroup = useCallback(
    (groupId: string) => {
      const grp = snapshot?.spaceGroups.find((g) => g.id === groupId);
      const targetProjId = grp?.projectId ?? activeProjectId;
      if (grp) {
        setActiveProjectId(grp.projectId);
        // 统一 IM 协作空间：切到所属项目空间（显示全部群组 + 唯一 Leader + 单 Agent）
        setSidebarSpace({ kind: "project", projectId: grp.projectId });
      }
      pushCenterTab(
        {
          id: `group:${groupId}`,
          kind: "group",
          targetId: groupId,
        },
        targetProjId
      );
      setActiveView({ kind: "group", groupId });
    },
    [snapshot?.spaceGroups, activeProjectId, pushCenterTab]
  );

  const currentTabScopeKey = activeProject?.id ?? "__global__";
  const openTabs = tabsByProject[currentTabScopeKey] ?? [];

  const closeCenterTab = (tabId: string) => {
    setTabsByProject((prevMap) => {
      const prev = prevMap[currentTabScopeKey] ?? [];
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx < 0) return prevMap;
      const next = prev.filter((t) => t.id !== tabId);
      const isClosingActive =
        (activeView.kind === "project_overview" &&
          tabId === `overview:${activeView.projectId}`) ||
        (activeView.kind === "session" &&
          tabId === `session:${activeView.sessionId}`) ||
        (activeView.kind === "group" && tabId === `group:${activeView.groupId}`);

      if (isClosingActive) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        if (!fallback) {
          if (activeProject) {
            setActiveView({ kind: "project_overview", projectId: activeProject.id });
          } else {
            setSidebarSpace(null);
            setActiveView({ kind: "home" });
          }
        } else if (fallback.kind === "project_overview") {
          setActiveView({
            kind: "project_overview",
            projectId: fallback.targetId,
          });
        } else if (fallback.kind === "group") {
          setActiveView({ kind: "group", groupId: fallback.targetId });
        } else {
          void openSession(fallback.targetId);
        }
      }
      return { ...prevMap, [currentTabScopeKey]: next };
    });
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

  const pendingApprovalCount = snapshot.sessions.filter(
    (s) => !s.archived && s.status === "waiting_approval"
  ).length;

  const railSection: RailSection =
    activeView.kind === "home"
      ? "global_home"
      : activeView.kind === "project_overview"
        ? "project_overview"
        : "project_im";

  const agentById = new Map<string, SpaceAgent>();
  const agentBySessionId = new Map<string, SpaceAgent>();
  for (const a of snapshot.spaceAgents) {
    agentById.set(a.id, a);
    if (a.sessionId) agentBySessionId.set(a.sessionId, a);
  }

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
    width: sidebarWidth,
    onSelectProject: (pid: string) => {
      openProjectOverview(pid);
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onEnterSpace: (scope: SidebarSpaceScope) => {
      setSidebarSpace(scope);
    },
    onOpenNewProject: () => setNewProjectOpen(true),
    onOpenGlobalSearch: () => setSearchOpen(true),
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
    onSelectSession: (id: string) => {
      void openSession(id);
      if (sidebarCollapsed) setSidebarHovered(false);
    },
    onSelectGroup: (gid: string) => {
      openGroup(gid);
      if (sidebarCollapsed) setSidebarHovered(false);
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
      closeCenterTab(`session:${id}`);
    },
    onDeleteSession: async (id: string) => {
      try {
        await client.deleteSession(id);
        closeCenterTab(`session:${id}`);
        if (activeSession?.id === id) setActiveSession(null);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "删除会话失败");
      }
    },
    onOpenSettings: (page = "general") => {
      setActiveView({ kind: "settings", page });
      if (sidebarCollapsed) setSidebarHovered(false);
    },
  };

  const windowTitle =
    activeView.kind === "settings"
      ? "系统设置"
      : activeView.kind === "home"
        ? "全局首页"
        : activeView.kind === "project_overview"
          ? `${snapshot.projects.find((p) => p.id === activeView.projectId)?.name ?? "项目"} · 项目总览`
          : activeView.kind === "new_session"
            ? "新建对话"
            : activeView.kind === "group" && activeGroup
              ? activeGroup.name
              : activeView.kind === "session" && activeSession
                ? activeSession.title
                : activeProject?.name ?? "VibeOne";

  const showCenterTabs =
    activeView.kind !== "home" &&
    activeView.kind !== "settings" &&
    activeView.kind !== "new_session" &&
    openTabs.length > 0;

  // 处理来自右侧内置浏览器的「圈选批注 -> 发送到对话」
  const handleReceiveWebAnnotations = (items: WebAnnotationItem[]) => {
    if (items.length === 0) return;
    setWebAnnotations((prev) => [...prev, ...items]);
    showToast(`已附加 ${items.length} 条网页批注到对话输入框`);
    if (activeView.kind !== "session") {
      // 自动切到当前活动会话或项目唯一 Leader 会话
      if (activeSession) {
        setActiveView({ kind: "session", sessionId: activeSession.id });
      } else if (activeProject) {
        const leader = snapshot.spaceAgents.find(
          (a) => a.projectId === activeProject.id && a.isMaster && a.sessionId
        );
        if (leader?.sessionId) {
          void openSession(leader.sessionId);
        }
      }
    }
  };

  // 动态计算右侧工作台最大可拖拽宽度：确保中央对话区始终至少保留 460px 舒适宽度，彻底防止挤压错乱
  const MIN_CENTER_WIDTH = 460;
  const leftOccupiedWidth = 48 + (sidebarCollapsed ? 0 : sidebarWidth);
  const maxRightPanelWidth = Math.max(
    300,
    Math.min(720, viewportWidth - leftOccupiedWidth - MIN_CENTER_WIDTH)
  );
  const clampedPanelWidth = Math.max(300, Math.min(panelWidth, maxRightPanelWidth));
  const isRightFullscreen =
    rightPanelOpen && panelExpanded && activeView.kind !== "settings";

  return (
    <TooltipProvider>
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
        {/* 顶部通栏窗口栏 */}
        <WindowBar
          title={windowTitle}
          projects={snapshot.projects}
          activeProject={activeProject}
          isHomeView={activeView.kind === "home"}
          sidebarOpen={!sidebarCollapsed}
          rightPanelOpen={rightPanelOpen}
          wsConnected={wsConnected}
          settingsOpen={activeView.kind === "settings"}
          onToggleSidebar={() => {
            if (panelExpanded) setPanelExpanded(false);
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
              if (rightPanelOpen && panelExpanded) setPanelExpanded(false);
              setRightPanelOpen((v) => !v);
            }
          }}
          onSelectProject={(pid) => openProjectOverview(pid)}
          onOpenNewProject={() => setNewProjectOpen(true)}
          onOpenHome={() => {
            setSidebarSpace(null);
            setActiveView({ kind: "home" });
          }}
          onOpenSearch={() => setSearchOpen(true)}
        />

        {/* 下方主体：48px 极简空间导航条 + 双模式侧边栏 + 中央多标签舞台 + 右侧 Codex 工作台 */}
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* 最左侧 48px 极简空间与会话导航栏（右侧全屏时临时隐藏） */}
          <div className={isRightFullscreen ? "hidden" : "contents"}>
          <ActivityRail
            projects={snapshot.projects}
            activeProject={activeProject}
            section={railSection}
            pendingCount={pendingApprovalCount}
            pluginCount={snapshot.plugins.filter((p) => p.manifest.enabled).length}
            effectiveTheme={effectiveTheme}
            onOpenGlobalHome={() => {
              setSidebarSpace(null);
              setActiveView({ kind: "home" });
            }}
            onSelectProject={(pid) => openProjectOverview(pid)}
            onOpenProjectOverview={() => {
              if (activeProject) openProjectOverview(activeProject.id);
            }}
            onOpenProjectIm={() => {
              if (!activeProject) return;
              setSidebarSpace({ kind: "project", projectId: activeProject.id });
              setSidebarCollapsed(false);
              if (
                activeView.kind === "home" ||
                activeView.kind === "project_overview" ||
                activeView.kind === "settings"
              ) {
                const projGroup = snapshot.spaceGroups.find(
                  (g) => g.projectId === activeProject.id
                );
                const projLeader = snapshot.spaceAgents.find(
                  (a) =>
                    a.projectId === activeProject.id &&
                    a.isMaster &&
                    a.sessionId
                );
                if (projGroup) {
                  openGroup(projGroup.id);
                } else if (projLeader?.sessionId) {
                  void openSession(projLeader.sessionId);
                } else {
                  openProjectOverview(activeProject.id);
                }
              }
            }}
            onOpenNewProject={() => setNewProjectOpen(true)}
            onToggleTheme={() => {
              void client.updateConfig({
                theme: effectiveTheme === "dark" ? "light" : "dark",
              });
            }}
            onOpenSettings={(page = "engines") =>
              setActiveView({ kind: "settings", page })
            }
            onHoverScope={(sc) => {
              if (!sidebarCollapsed) return;
              setHoverPreviewScope(
                sc.kind === "global"
                  ? null
                  : { kind: "project", projectId: sc.projectId }
              );
              openHoverDrawer();
            }}
            onLeaveRail={() => {
              if (!sidebarCollapsed) return;
              scheduleCloseHoverDrawer();
            }}
          />

          {/* 常驻左侧边栏 + 顺滑拖收分隔条 */}
          {!sidebarCollapsed && activeView.kind !== "settings" && (
            <>
              <Sidebar {...sidebarProps} />
              <SplitHandle
                side="left"
                width={sidebarWidth}
                min={208}
                max={340}
                onResize={setSidebarWidth}
                onCollapse={() => setSidebarCollapsed(true)}
                onExpand={() => setSidebarCollapsed(false)}
              />
            </>
          )}

          {/* 收起态 Codex 风格悬停浮出圆角卡片侧边栏（彻底不挡住最左侧 48px 图标栏！） */}
          {sidebarCollapsed && activeView.kind !== "settings" && (
            <div
              onMouseEnter={openHoverDrawer}
              onMouseLeave={scheduleCloseHoverDrawer}
              className={`fixed left-[56px] top-[46px] bottom-3 z-40 overflow-hidden rounded-2xl border border-border-strong shadow-[var(--popover-shadow)] transition-all duration-150 ease-out ${
                sidebarHovered
                  ? "opacity-100 visible translate-x-0 pointer-events-auto"
                  : "opacity-0 invisible -translate-x-2 pointer-events-none"
              }`}
            >
              <Sidebar
                {...sidebarProps}
                sidebarSpace={hoverPreviewScope}
                floating
              />
            </div>
          )}

          {/* 中央容器查询舞台（含 VS Code 胶囊多标签栏，右侧全屏时临时隐藏） */}
          <div className={isRightFullscreen ? "hidden" : "center-stage-container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"}>
            {showCenterTabs && (
              <div className="flex h-[40px] shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-[var(--bar)] px-2.5 select-none">
                {openTabs.map((tab) => {
                  const isActive =
                    (tab.kind === "project_overview" &&
                      activeView.kind === "project_overview" &&
                      activeView.projectId === tab.targetId) ||
                    (tab.kind === "group" &&
                      activeView.kind === "group" &&
                      activeView.groupId === tab.targetId) ||
                    (tab.kind === "session" &&
                      activeView.kind === "session" &&
                      activeView.sessionId === tab.targetId);

                  let label = "标签页";
                  let iconNode: React.ReactNode = (
                    <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                  );

                  if (tab.kind === "project_overview") {
                    const p = snapshot.projects.find((x) => x.id === tab.targetId);
                    label = p ? `${p.name} · 总览` : "项目总览";
                    iconNode = (
                      <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    );
                  } else if (tab.kind === "group") {
                    const g = snapshot.spaceGroups.find((x) => x.id === tab.targetId);
                    label = g?.name ?? "协作群组";
                    const gMembers = (g?.memberAgentIds ?? [])
                      .map((id) => agentById.get(id))
                      .filter((a): a is SpaceAgent => Boolean(a));
                    iconNode =
                      gMembers.length > 0 ? (
                        <TeamCollageAvatar
                          members={gMembers}
                          ownerAgentId={g?.ownerAgentId}
                          size="xs"
                        />
                      ) : (
                        <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      );
                  } else {
                    const s = snapshot.sessions.find((x) => x.id === tab.targetId);
                    const bound = agentBySessionId.get(tab.targetId);
                    label = bound
                      ? bound.isMaster
                        ? "Leader"
                        : bound.name
                      : s?.title ?? "对话";
                    iconNode = bound ? (
                      <SessionAvatar
                        label={bound.name}
                        color={bound.avatarColor}
                        shape={bound.avatarShape}
                        size="xs"
                        isMaster={bound.isMaster}
                        animated={false}
                        className="!h-4 !w-4"
                      />
                    ) : (
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    );
                  }

                  return (
                    <div
                      key={tab.id}
                      className={`group inline-flex h-[28px] max-w-[190px] shrink-0 items-center gap-1.5 rounded-lg pl-2.5 pr-1.5 text-[11.5px] font-medium transition-colors ${
                        isActive
                          ? "bg-surface text-foreground shadow-2xs ring-1 ring-border/80"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (tab.kind === "project_overview") {
                            openProjectOverview(tab.targetId);
                          } else if (tab.kind === "group") {
                            openGroup(tab.targetId);
                          } else {
                            void openSession(tab.targetId);
                          }
                        }}
                        className="flex min-w-0 items-center gap-1.5 cursor-pointer"
                      >
                        {iconNode}
                        <span className="truncate">{label}</span>
                      </button>
                      {/* 固定 16px 关闭槽位，悬停淡入 0px 挤压偏移 */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeCenterTab(tab.id);
                        }}
                        aria-label={`关闭标签 ${label}`}
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded transition-opacity hover:bg-accent cursor-pointer ${
                          isActive
                            ? "opacity-65 hover:opacity-100"
                            : "opacity-0 group-hover:opacity-65 hover:!opacity-100"
                        }`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() =>
                    setCreateDialog({
                      open: true,
                      kind: "direct",
                      projectId: activeProject?.id ?? null,
                    })
                  }
                  title="新建对话 / 单 Agent / Agent 群组"
                  aria-label="新建协作标签"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* 主视图路由 */}
            {activeView.kind === "settings" ? (
              <SettingsCenter
                client={client}
                snapshot={snapshot}
                initialPage={activeView.page}
                onBack={() =>
                  activeSession
                    ? setActiveView({
                        kind: "session",
                        sessionId: activeSession.id,
                      })
                    : setActiveView({ kind: "home" })
                }
                onOpenSession={(id) => void openSession(id)}
                onNewProject={() => setNewProjectOpen(true)}
                onOpenOnboarding={() => setOnboardingOpen(true)}
              />
            ) : activeView.kind === "home" ||
              activeView.kind === "project_overview" ? (
              <SpaceOverview
                projects={snapshot.projects}
                scopedProject={
                  activeView.kind === "project_overview"
                    ? snapshot.projects.find(
                        (p) => p.id === activeView.projectId
                      ) ?? null
                    : null
                }
                sessions={snapshot.sessions}
                agents={snapshot.spaceAgents}
                groups={snapshot.spaceGroups}
                profiles={snapshot.profiles}
                onEnterProject={(proj) => openProjectOverview(proj.id)}
                onEnterProjectIm={(proj) => {
                  setActiveProjectId(proj.id);
                  setSidebarSpace({ kind: "project", projectId: proj.id });
                  const g = snapshot.spaceGroups.find(
                    (x) => x.projectId === proj.id
                  );
                  const leader = snapshot.spaceAgents.find(
                    (a) =>
                      a.projectId === proj.id && a.isMaster && a.sessionId
                  );
                  if (g) openGroup(g.id);
                  else if (leader?.sessionId) void openSession(leader.sessionId);
                }}
                onOpenSession={(sid) => void openSession(sid)}
                onOpenGroup={(gid) => openGroup(gid)}
                onOpenCode={() => {
                  setRightPanelOpen(true);
                  setRequestedTab({
                    kind: "launcher",
                    key: `launcher-${Date.now()}`,
                  });
                }}
                onApplyPreset={async (pid, presetId) => {
                  const g = await client.applySpacePreset(pid, presetId);
                  openGroup(g.id);
                  showToast(`已一键组建「${g.name}」并指定默认群负责人`);
                }}
                onNewSession={(kind) =>
                  setCreateDialog({
                    open: true,
                    kind: kind ?? "direct",
                    projectId:
                      activeView.kind === "project_overview"
                        ? activeView.projectId
                        : activeProject?.id ?? null,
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
                  await openSession(detail.id);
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
                  showToast("已更新 Agent 群组成员");
                }}
                onUpdateOwner={async (gid, ownerAgentId) => {
                  await client.updateTeamOwner(gid, ownerAgentId);
                  const target = snapshot.spaceAgents.find(
                    (a) => a.id === ownerAgentId
                  );
                  showToast(
                    target
                      ? `已将 @${target.name} 设为群负责人`
                      : "已更新群负责人"
                  );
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
                onDeleteGroup={async (gid) => {
                  await client.deleteSpaceGroup(gid);
                  closeCenterTab(`group:${gid}`);
                  showToast("已解散 Agent 群组");
                }}
              />
            ) : activeSession ? (
              (() => {
                const boundAgent =
                  snapshot.spaceAgents.find(
                    (a) => a.sessionId === activeSession.id
                  ) ?? null;
                const parentTeam = boundAgent
                  ? snapshot.spaceGroups.find((g) =>
                      g.memberAgentIds.includes(boundAgent.id)
                    ) ?? null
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
                      parentTeam
                        ? { id: parentTeam.id, name: parentTeam.name }
                        : null
                    }
                    rightPanelOpen={rightPanelOpen}
                    onBackToTeam={(gid) => openGroup(gid)}
                    onOpenPluginsSettings={() =>
                      setActiveView({ kind: "settings", page: "plugins" })
                    }
                    onSelectSession={(sid) => void openSession(sid)}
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
                    webAnnotations={webAnnotations}
                    onRemoveWebAnnotation={(id) =>
                      setWebAnnotations((prev) =>
                        prev.filter((item) => item.id !== id)
                      )
                    }
                    onClearWebAnnotations={() => setWebAnnotations([])}
                    onSend={async (
                      text: string,
                      attachments: AttachmentMeta[]
                    ) => {
                      await client.sendMessage(
                        activeSession.id,
                        text,
                        attachments
                      );
                    }}
                    onCancel={async () => {
                      await client.cancelTurn(activeSession.id);
                    }}
                    onResume={async () => {
                      await client.resumeSession(activeSession.id);
                    }}
                    onQueueAction={async (action, messageId) => {
                      await client.manageQueue(
                        activeSession.id,
                        action,
                        messageId
                      );
                    }}
                    onResolveApproval={async (
                      approvalId: string,
                      decision: ApprovalDecision
                    ) => {
                      await client.resolveApproval(
                        activeSession.id,
                        approvalId,
                        decision
                      );
                    }}
                    onResolveInput={async (inputId, cancelled, values) => {
                      await client.resolveInput(
                        activeSession.id,
                        inputId,
                        cancelled,
                        values
                      );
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
                scopedProject={null}
                sessions={snapshot.sessions}
                agents={snapshot.spaceAgents}
                groups={snapshot.spaceGroups}
                profiles={snapshot.profiles}
                onEnterProject={(proj) => openProjectOverview(proj.id)}
                onOpenSession={(sid) => void openSession(sid)}
                onOpenGroup={(gid) => openGroup(gid)}
                onOpenCode={() => {
                  setRightPanelOpen(true);
                  setRequestedTab({
                    kind: "launcher",
                    key: `launcher-${Date.now()}`,
                  });
                }}
                onApplyPreset={async (pid, presetId) => {
                  const g = await client.applySpacePreset(pid, presetId);
                  openGroup(g.id);
                }}
                onNewSession={(kind) =>
                  setCreateDialog({
                    open: true,
                    kind: kind ?? "direct",
                    projectId: activeProject?.id ?? null,
                  })
                }
                onNewProject={() => setNewProjectOpen(true)}
              />
            )}
          </div>
          </div>

          {/* 右侧 Codex 风格无缝工作台抽屉：保持挂载保留已开标签与终端，关空最后一个标签时自动收起并在重开时默认进入「新标签页」 */}
          <div
            className={
              !rightPanelOpen || activeView.kind === "settings" ? "hidden" : "contents"
            }
          >
            {!panelExpanded && (
              <SplitHandle
                width={clampedPanelWidth}
                min={300}
                max={maxRightPanelWidth}
                onResize={(w) => setPanelWidth(Math.min(w, maxRightPanelWidth))}
                onCollapse={() => setRightPanelOpen(false)}
                onExpand={() => setRightPanelOpen(true)}
              />
            )}
            {/* 按当前项目空间独立挂载右侧工作台：切换项目时文件树、变更、网页与终端工作目录全部独立切换 */}
            <ContextWorkbench
              key={activeProject?.id ?? "__global__"}
              client={client}
              snapshot={snapshot}
              session={
                activeSession &&
                (!activeProject || activeSession.projectId === activeProject.id)
                  ? activeSession
                  : null
              }
              activeWorkspacePath={
                activeProject?.paths[0] ??
                (activeGroup
                  ? snapshot.projects.find(
                      (p) => p.id === activeGroup.projectId
                    )?.paths[0]
                  : null)
              }
              plugins={snapshot.plugins}
              requestedTab={requestedTab}
              onConsumeRequestedTab={() => setRequestedTab(null)}
              width={clampedPanelWidth}
              expanded={panelExpanded}
              panelVisible={
                rightPanelOpen &&
                activeView.kind !== "settings" &&
                !newProjectOpen &&
                !createDialog.open &&
                !promoteTarget &&
                !onboardingOpen
              }
              onToggleExpand={() => setPanelExpanded((v) => !v)}
              onClosePanel={() => {
                setPanelExpanded(false);
                setRightPanelOpen(false);
              }}
              onInsertDraft={(txt) => setDraftText(txt)}
              onSendWebAnnotations={handleReceiveWebAnnotations}
              onNotify={showToast}
            />
          </div>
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
            await openSession(created.id);
            showToast(
              body.model
                ? `已创建单聊（模型：${body.model}）`
                : "已创建单聊会话"
            );
          }}
          onCreateAgent={async (body) => {
            const agent = await client.saveSpaceAgent(body);
            if (body.joinTeamId) {
              openGroup(body.joinTeamId);
              showToast(`已创建单 Agent @${agent.name} 并加入群组`);
            } else if (agent.sessionId) {
              await openSession(agent.sessionId);
              showToast(`已创建单 Agent @${agent.name}`);
            }
          }}
          onCreateTeam={async (body) => {
            const team = await client.createSpaceGroup(body);
            openGroup(team.id);
            showToast(`已组建 Agent 群组「${team.name}」`);
          }}
        />

        <CreateProjectDialog
          open={newProjectOpen}
          onOpenChange={setNewProjectOpen}
          onCreate={async (data) => {
            const proj = await client.saveProject(data);
            openProjectOverview(proj.id);
            showToast(`已创建项目空间「${proj.name}」并自动配备唯一 Leader`);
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
            showToast(`已将单聊转为单 Agent @${agent.name}，现在可加入任意群组`);
          }}
        />

        <OnboardingModal
          open={onboardingOpen}
          client={client}
          config={snapshot.config}
          profiles={snapshot.profiles}
          projects={snapshot.projects}
          onCompleted={({ createdProjectId, toast: msg } = {}) => {
            setOnboardingOpen(false);
            if (createdProjectId) {
              openProjectOverview(createdProjectId);
            }
            if (msg) showToast(msg);
          }}
          onSkip={() => setOnboardingOpen(false)}
        />

        <GlobalSearchPalette
          open={searchOpen}
          client={client}
          snapshot={snapshot}
          activeProject={activeProject}
          activeSession={activeSession}
          activeWorkspacePath={
            activeSession?.workspacePath ??
            activeProject?.paths[0] ??
            snapshot.workspaces[0]?.path ??
            null
          }
          onClose={() => setSearchOpen(false)}
          onNewChat={() =>
            setCreateDialog({
              open: true,
              kind: "direct",
              projectId: activeProject?.id ?? null,
            })
          }
          onNewGroup={() =>
            setCreateDialog({
              open: true,
              kind: "team",
              projectId: activeProject?.id ?? null,
            })
          }
          onNewProject={() => setNewProjectOpen(true)}
          onToggleRightPanel={() => setRightPanelOpen((v) => !v)}
          onOpenPanelTab={(kind, filePath) => {
            setRightPanelOpen(true);
            setRequestedTab({
              kind,
              key: `${kind}-${Date.now()}`,
              filePath,
              viewMode: filePath ? "source" : undefined,
            });
          }}
          onToggleTheme={() => {
            const nextTheme = effectiveTheme === "dark" ? "light" : "dark";
            void client.updateConfig({ theme: nextTheme });
          }}
          onOpenSettings={() =>
            setActiveView({ kind: "settings", page: "general" })
          }
          onOpenSession={(sid) => void openSession(sid)}
          onOpenGroup={(gid) => openGroup(gid)}
          onSelectProject={(proj) => openProjectOverview(proj.id)}
        />

        {toast && (
          <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border-strong bg-popover px-4 py-1.5 text-xs text-foreground shadow-[var(--popover-shadow)]">
            {toast}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
