import { useEffect, useMemo, useState, type DragEvent, type MouseEvent } from "react";
import {
  ArrowUpRight,
  Bell,
  ChevronDown,
  ChevronRight,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Folder,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Smartphone,
  Trash2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CodexHoverCard,
  type CodexHoverCardContent,
} from "@/components/ui/codex-hover-card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EngineMarkIcon } from "@/components/ui/modern-icons";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
import { parseRoutedUserMessage } from "@/lib/routed-message";
import { cn } from "@/lib/utils";
import type {
  AgentProfile,
  Project,
  RemoteStatus,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
} from "@/lib/types";
import type { CreateSessionKind } from "@/features/chat/CreateSessionDialog";

export type SidebarSpaceScope =
  | { kind: "project"; projectId: string }
  | { kind: "team"; groupId: string }
  | null;

interface SidebarProps {
  projects: Project[];
  activeProject: Project | null;
  sessions: SessionSummary[];
  spaceAgents: SpaceAgent[];
  groups: SpaceGroup[];
  profiles?: AgentProfile[];
  sidebarSpace?: SidebarSpaceScope;
  activeView:
    | { kind: "home" }
    | { kind: "project_overview"; projectId: string }
    | { kind: "new_session" }
    | { kind: "session"; sessionId: string }
    | { kind: "group"; groupId: string }
    | { kind: "settings"; page: string };
  wsConnected: boolean;
  remote: RemoteStatus;
  width?: number;
  floating?: boolean;
  onSelectProject: (projectId: string) => void;
  onEnterSpace?: (scope: SidebarSpaceScope) => void;
  onOpenNewProject: () => void;
  onOpenHome: () => void;
  onOpenNewSession: (opts?: {
    projectId?: string;
    kind?: CreateSessionKind;
    joinTeamId?: string;
  }) => void;
  onSelectSession: (id: string) => void;
  onSelectGroup: (id: string) => void;
  onPromoteSession?: (session: SessionSummary) => void;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onTogglePinSession: (id: string, pinned: boolean) => Promise<void>;
  onArchiveSession: (id: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onAddAgentToGroup?: (groupId: string, agentId: string) => Promise<void>;
  onDeleteGroup?: (groupId: string) => Promise<void>;
  onOpenSettings: (page?: string) => void;
  onOpenGlobalSearch?: () => void;
  onNotify?: (msg: string) => void;
}

/** 项目内同级平铺条目（群聊 / Agent / 单聊一视同仁，支持排序、置顶、隐藏、未读、拖 Agent 进群） */
interface FlatSidebarItem {
  key: string; // "group:<id>" | "agent:<id>" | "session:<id>"
  kind: "group" | "agent" | "direct";
  id: string;
  title: string;
  subtitle: string;
  updatedAt: number;
  pinned: boolean;
  isLeader?: boolean;
  group?: SpaceGroup;
  agent?: SpaceAgent;
  session?: SessionSummary;
  memberCount?: number;
}

interface SidebarPrefs {
  hiddenKeys: string[];
  unreadKeys: string[];
  pinnedKeys: string[];
  orderByProject: Record<string, string[]>;
}

const PREFS_KEY = "vibeone.sidebar.prefs.v2";

function loadPrefs(): SidebarPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return { hiddenKeys: [], unreadKeys: [], pinnedKeys: [], orderByProject: {} };
    }
    const parsed = JSON.parse(raw) as Partial<SidebarPrefs>;
    return {
      hiddenKeys: Array.isArray(parsed.hiddenKeys) ? parsed.hiddenKeys : [],
      unreadKeys: Array.isArray(parsed.unreadKeys) ? parsed.unreadKeys : [],
      pinnedKeys: Array.isArray(parsed.pinnedKeys) ? parsed.pinnedKeys : [],
      orderByProject:
        parsed.orderByProject && typeof parsed.orderByProject === "object"
          ? parsed.orderByProject
          : {},
    };
  } catch {
    return { hiddenKeys: [], unreadKeys: [], pinnedKeys: [], orderByProject: {} };
  }
}

function formatCompactAgo(ts: number): string {
  if (!ts) return "";
  const ms = ts > 1e12 ? ts : ts * 1000;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "刚刚";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

/**
 * VibeOne v9.2 统一侧边栏：
 * 1) 全局首页模式：Codex 风格按项目空间分组（清晰标明 群 / Agent / 单聊）；
 * 2) 项目空间模式：顶栏固定「总览」按钮，群/Agent/单聊同级平铺、支持拖拽排序与拖 Agent 入群、
 *    右键与稳定定位的「…」浮层菜单（彻底根治飘到左上角 Bug）及底部「已隐藏」专属折叠栏。
 */
export function Sidebar({
  projects,
  activeProject,
  sessions,
  spaceAgents,
  groups,
  profiles = [],
  sidebarSpace,
  activeView,
  remote,
  width = 236,
  floating = false,
  onSelectProject,
  onOpenNewProject,
  onOpenNewSession,
  onSelectSession,
  onSelectGroup,
  onRenameSession,
  onTogglePinSession,
  onDeleteSession,
  onAddAgentToGroup,
  onDeleteGroup,
  onOpenSettings,
  onOpenGlobalSearch,
  onNotify,
}: SidebarProps) {
  const [prefs, setPrefs] = useState<SidebarPrefs>(loadPrefs);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [hiddenDrawerOpen, setHiddenDrawerOpen] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    sessionId: string;
    title: string;
  } | null>(null);

  // 统一锚点定位的上下文菜单（右键 & 点击 … 共用，彻底根治 Radix Popper 飘到左上角 0,0 的 Bug！）
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: FlatSidebarItem;
    mode: "home" | "project";
    projectId: string;
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // 忽略存储异常
    }
  }, [prefs]);

  useEffect(() => {
    if (!contextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [contextMenu]);

  const scopedProjectId =
    sidebarSpace?.kind === "project"
      ? sidebarSpace.projectId
      : activeView.kind === "project_overview"
        ? activeView.projectId
        : activeView.kind === "home"
          ? null
          : activeProject?.id ?? null;

  const scopedProject = useMemo(
    () =>
      scopedProjectId
        ? projects.find((p) => p.id === scopedProjectId) ?? null
        : null,
    [scopedProjectId, projects]
  );

  const agentById = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of spaceAgents) map.set(a.id, a);
    return map;
  }, [spaceAgents]);

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of spaceAgents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [spaceAgents]);

  // 所有群组的当前负责人（群组主管）ID 集合，用于保护不可删除与徽标展示
  const groupOwnerAgentIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of groups) {
      if (g.ownerAgentId) {
        set.add(g.ownerAgentId);
      } else if (g.memberAgentIds.length > 0) {
        set.add(g.memberAgentIds[0]);
      }
    }
    return set;
  }, [groups]);

  const canDeleteItem = (item: FlatSidebarItem): boolean => {
    if (item.isLeader) return false;
    if (item.agent && groupOwnerAgentIds.has(item.agent.id)) return false;
    return true;
  };

  const sessionById = useMemo(() => {
    const map = new Map<string, SessionSummary>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const hiddenSet = useMemo(() => new Set(prefs.hiddenKeys), [prefs.hiddenKeys]);
  const unreadSet = useMemo(() => new Set(prefs.unreadKeys), [prefs.unreadKeys]);
  const pinnedSet = useMemo(() => new Set(prefs.pinnedKeys), [prefs.pinnedKeys]);

  // 构造指定项目的同级平铺条目（群聊 + Agent + 单聊）
  const buildProjectFlatItems = (project: Project): FlatSidebarItem[] => {
    const projGroups = groups.filter((g) => g.projectId === project.id);
    const projAgents = spaceAgents.filter((a) => a.projectId === project.id);
    const projSessions = sessions.filter(
      (s) =>
        !s.archived &&
        (s.projectId === project.id || project.paths.includes(s.workspacePath))
    );

    const list: FlatSidebarItem[] = [];

    for (const g of projGroups) {
      const key = `group:${g.id}`;
      const lastMsg = g.messages[g.messages.length - 1];
      const memberCount = g.memberAgentIds.length;
      const cleanedPreview = lastMsg
        ? parseRoutedUserMessage(lastMsg.content)
            .body.replace(/\[来自\s*Agent\s*群组[^\]]*\]/g, "")
            .replace(/\s+/g, " ")
            .trim()
        : "";
      list.push({
        key,
        kind: "group",
        id: g.id,
        title: g.name,
        subtitle: lastMsg
          ? `${lastMsg.senderName}: ${cleanedPreview || lastMsg.content}`
          : `${memberCount} 位协作成员`,
        updatedAt: g.updatedAt || 0,
        pinned: pinnedSet.has(key),
        group: g,
        memberCount,
      });
    }

    for (const a of projAgents) {
      const sess = a.sessionId ? sessionById.get(a.sessionId) : undefined;
      const key = `agent:${a.id}`;
      list.push({
        key,
        kind: "agent",
        id: a.id,
        title: a.isMaster ? "Leader" : a.name,
        subtitle: a.isMaster
          ? "项目总控 · 统筹需求与多 Agent 协作"
          : a.role || "项目专属 Agent",
        updatedAt: sess?.updatedAt ?? 0,
        pinned: Boolean(sess?.pinned) || pinnedSet.has(key),
        isLeader: Boolean(a.isMaster),
        agent: a,
        session: sess,
      });
    }

    for (const s of projSessions) {
      if (agentBySessionId.has(s.id)) continue; // Agent 已作为独立条目展示，不重复
      const key = `session:${s.id}`;
      list.push({
        key,
        kind: "direct",
        id: s.id,
        title: s.title || "未命名对话",
        subtitle: s.workspacePath.split("/").filter(Boolean).pop() || "单聊",
        updatedAt: s.updatedAt || 0,
        pinned: Boolean(s.pinned) || pinnedSet.has(key),
        session: s,
      });
    }

    const customOrder = prefs.orderByProject[project.id] ?? [];
    const orderIndex = new Map(customOrder.map((k, idx) => [k, idx]));

    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const oa = orderIndex.get(a.key);
      const ob = orderIndex.get(b.key);
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  };

  const openItem = (item: FlatSidebarItem) => {
    if (unreadSet.has(item.key)) {
      setPrefs((p) => ({
        ...p,
        unreadKeys: p.unreadKeys.filter((k) => k !== item.key),
      }));
    }
    if (item.kind === "group" && item.group) {
      onSelectGroup(item.group.id);
    } else if (item.session) {
      onSelectSession(item.session.id);
    } else if (item.agent?.sessionId) {
      onSelectSession(item.agent.sessionId);
    }
  };

  const openMenuAt = (
    x: number,
    y: number,
    item: FlatSidebarItem,
    mode: "home" | "project",
    projectId: string
  ) => {
    const clampedX = Math.max(8, Math.min(window.innerWidth - 196, x));
    const clampedY = Math.max(8, Math.min(window.innerHeight - 250, y));
    setContextMenu({ x: clampedX, y: clampedY, item, mode, projectId });
  };

  const handleRowContextMenu = (
    e: MouseEvent<HTMLElement>,
    item: FlatSidebarItem,
    mode: "home" | "project",
    projectId: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(e.clientX, e.clientY, item, mode, projectId);
  };

  const statusMetaForSession = (status?: string) => {
    if (status === "running") {
      return {
        label: "执行中",
        dot: "bg-blue-500 animate-pulse",
        badgeCls: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
      };
    }
    if (status === "waiting_approval") {
      return {
        label: "待复核",
        dot: "bg-amber-500 animate-pulse",
        badgeCls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
      };
    }
    if (status === "error") {
      return {
        label: "需处理",
        dot: "bg-destructive",
        badgeCls: "bg-destructive/15 text-destructive",
      };
    }
    return {
      label: "就绪",
      dot: "bg-emerald-500",
      badgeCls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
    };
  };

  const resolveModelLabel = (agent?: SpaceAgent, sess?: SessionSummary) => {
    if (sess?.model) return sess.model;
    if (agent?.model) return agent.model;
    const pid = sess?.profileId ?? agent?.profileId;
    const prof = pid ? profiles.find((p) => p.id === pid) : undefined;
    return prof?.modelName || prof?.name || "默认模型";
  };

  /** 构建全局首页侧边栏的丰富悬浮详情卡片 */
  const buildHomeHoverCard = (
    item: FlatSidebarItem,
    project: Project
  ): CodexHoverCardContent => {
    if (item.kind === "group" && item.group) {
      const g = item.group;
      const gMembers = g.memberAgentIds
        .map((id) => agentById.get(id))
        .filter((a): a is SpaceAgent => Boolean(a && !a.isMaster));
      const owner =
        (g.ownerAgentId ? agentById.get(g.ownerAgentId) : null) ??
        gMembers[0] ??
        null;
      const lastMsg = g.messages[g.messages.length - 1];
      const cleanedLast = lastMsg
        ? parseRoutedUserMessage(lastMsg.content)
            .body.replace(/\[来自[^\]]*\]/g, "")
            .replace(/\s+/g, " ")
            .trim()
        : "";

      return {
        headIcon: <Users className="h-3.5 w-3.5" />,
        title: g.name,
        badgeText: `${gMembers.length} 人`,
        metaIcon: <Crown className="h-3.5 w-3.5 text-amber-500" />,
        metaText: owner
          ? `群主管 @${owner.name} · ${formatCompactAgo(g.updatedAt) || "刚刚"}`
          : `${project.name} · ${g.messages.length} 条消息`,
        bodyNode: (
          <div className="space-y-2">
            {gMembers.length > 0 ? (
              <div className="space-y-1">
                <div className="text-[10.5px] font-medium text-muted-foreground">
                  群组成员
                </div>
                <div className="space-y-1">
                  {gMembers.slice(0, 5).map((m) => {
                    const st = statusMetaForSession(
                      m.sessionId ? sessionById.get(m.sessionId)?.status : undefined
                    );
                    const isOwner = owner?.id === m.id;
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 text-[11.5px]"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <SessionAvatar
                            label={m.name}
                            color={m.avatarColor}
                            shape={m.avatarShape}
                            size="xs"
                            variant="agent"
                            animated={false}
                            className="!h-4 !w-4"
                          />
                          <span className="truncate font-medium text-foreground">
                            {m.name}
                          </span>
                          {isOwner && (
                            <Crown className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                          )}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
                          <span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />
                          <span>{st.label}</span>
                        </span>
                      </div>
                    );
                  })}
                  {gMembers.length > 5 && (
                    <div className="text-[10.5px] text-muted-foreground">
                      还有 {gMembers.length - 5} 位成员…
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground">
                暂无成员，进入项目空间后可直接拖拽 Agent 加入
              </div>
            )}
            {cleanedLast && (
              <div className="rounded-lg bg-background-subtle px-2.5 py-1.5 text-[11px] leading-[1.45] text-muted-foreground">
                <p className="line-clamp-2 overflow-hidden">
                  <span className="font-medium text-foreground/85">
                    {lastMsg.senderName}：
                  </span>
                  {cleanedLast}
                </p>
              </div>
            )}
          </div>
        ),
        actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
        actionLabel: "进入群聊",
        onAction: () => openItem(item),
      };
    }

    if (item.kind === "agent" && item.agent) {
      const a = item.agent;
      const sess = item.session;
      const st = statusMetaForSession(sess?.status);
      const model = resolveModelLabel(a, sess);
      const joinedGroups = groups.filter((g) => g.memberAgentIds.includes(a.id));
      const isGroupOwner = groupOwnerAgentIds.has(a.id);

      return {
        headIcon: (
          <EngineMarkIcon
            loopPlugin={sess?.loopPlugin}
            className="h-3.5 w-3.5"
          />
        ),
        title: a.isMaster ? "Leader" : a.name,
        badgeText: st.label,
        badgeClassName: cn(
          "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
          st.badgeCls
        ),
        metaText: `${model} · ${sess?.turnCount ?? 0} 轮 · ${formatCompactAgo(item.updatedAt) || "刚刚"}`,
        bodyNode: (
          <div className="space-y-2">
            <div className="text-[11.5px] leading-relaxed text-muted-foreground">
              {a.isMaster
                ? a.role || "项目唯一总控，统筹任务拆解与跨成员调度"
                : a.role || "项目协作成员 Agent"}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {a.isMaster && (
                <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  项目总控 · 受保护
                </span>
              )}
              {isGroupOwner && (
                <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  群组主管 · 受保护
                </span>
              )}
              {joinedGroups.map((g) => (
                <span
                  key={g.id}
                  className="rounded-md bg-accent px-1.5 py-0.5 text-[10px] text-muted-foreground"
                >
                  群 · {g.name}
                </span>
              ))}
            </div>
          </div>
        ),
        actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
        actionLabel: `与 ${a.isMaster ? "Leader" : a.name} 对话`,
        onAction: () => openItem(item),
      };
    }

    // 单聊会话
    const sess = item.session;
    const st = statusMetaForSession(sess?.status);
    const model = resolveModelLabel(undefined, sess);
    const shortPath = (sess?.workspacePath || project.paths[0] || "").replace(
      /^\/Users\/[^/]+/,
      "~"
    );

    return {
      headIcon: (
        <EngineMarkIcon
          loopPlugin={sess?.loopPlugin}
          className="h-3.5 w-3.5"
        />
      ),
      title: item.title,
      badgeText: st.label,
      badgeClassName: cn(
        "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
        st.badgeCls
      ),
      metaText: `${model} · ${sess?.turnCount ?? 0} 轮对话 · ${formatCompactAgo(item.updatedAt) || "刚刚"}`,
      bodyNode: (
        <div className="space-y-1 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <Folder className="h-3 w-3 shrink-0" />
            <span className="truncate font-medium text-foreground/85">
              {project.name}
            </span>
          </div>
          {shortPath && (
            <div className="truncate font-mono text-[10.5px] opacity-80">
              {shortPath}
            </div>
          )}
        </div>
      ),
      actionIcon: <MessageSquare className="h-3.5 w-3.5" />,
      actionLabel: "继续对话",
      onAction: () => openItem(item),
    };
  };

  const toggleHidden = (key: string) => {
    setPrefs((prev) => {
      const exists = prev.hiddenKeys.includes(key);
      return {
        ...prev,
        hiddenKeys: exists
          ? prev.hiddenKeys.filter((k) => k !== key)
          : [...prev.hiddenKeys, key],
      };
    });
  };

  const toggleUnread = (key: string) => {
    setPrefs((prev) => {
      const exists = prev.unreadKeys.includes(key);
      return {
        ...prev,
        unreadKeys: exists
          ? prev.unreadKeys.filter((k) => k !== key)
          : [...prev.unreadKeys, key],
      };
    });
  };

  const togglePinned = async (item: FlatSidebarItem) => {
    const nextPinned = !item.pinned;
    if (item.session) {
      await onTogglePinSession(item.session.id, nextPinned);
    }
    setPrefs((prev) => ({
      ...prev,
      pinnedKeys: nextPinned
        ? Array.from(new Set([...prev.pinnedKeys, item.key]))
        : prev.pinnedKeys.filter((k) => k !== item.key),
    }));
  };

  // ==================== 拖拽排序 & 拖 Agent 直接加入群聊 ====================
  const handleDropOnItem = async (
    e: DragEvent<HTMLElement>,
    target: FlatSidebarItem,
    allItems: FlatSidebarItem[],
    projectId: string
  ) => {
    e.preventDefault();
    const srcKey = dragKey;
    setDragKey(null);
    setDragOverKey(null);
    if (!srcKey || srcKey === target.key) return;

    const src = allItems.find((i) => i.key === srcKey);
    if (!src) return;

    // 拖拽 Agent 放到群聊上 -> 直接把该 Agent 加入目标群聊！
    if (src.kind === "agent" && src.agent && target.kind === "group" && target.group) {
      if (src.agent.isMaster) {
        onNotify?.("项目唯一 Leader 独立统筹全局，无需加入具体成员群组");
        return;
      }
      if (target.group.memberAgentIds.includes(src.agent.id)) {
        onNotify?.(`@${src.agent.name} 已在「${target.group.name}」中`);
        return;
      }
      if (onAddAgentToGroup) {
        await onAddAgentToGroup(target.group.id, src.agent.id);
      }
      return;
    }

    // 否则调整侧边栏自定义顺序
    const currentKeys = allItems.map((i) => i.key);
    const from = currentKeys.indexOf(srcKey);
    const to = currentKeys.indexOf(target.key);
    if (from < 0 || to < 0) return;
    currentKeys.splice(from, 1);
    currentKeys.splice(to, 0, srcKey);
    setPrefs((prev) => ({
      ...prev,
      orderByProject: { ...prev.orderByProject, [projectId]: currentKeys },
    }));
  };

  const renderAvatar = (item: FlatSidebarItem, size: "xs" | "sm" = "sm") => {
    if (item.kind === "group" && item.group) {
      const members = spaceAgents.filter((a) =>
        item.group!.memberAgentIds.includes(a.id)
      );
      return members.length > 0 ? (
        <TeamCollageAvatar
          members={members}
          ownerAgentId={item.group.ownerAgentId}
          size={size}
        />
      ) : (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
        </span>
      );
    }
    if (item.kind === "agent" && item.agent) {
      return (
        <SessionAvatar
          label={item.agent.name}
          color={item.agent.avatarColor}
          shape={item.agent.avatarShape}
          size={size}
          isMaster={Boolean(item.agent.isMaster)}
          animated={false}
          className={size === "xs" ? "!h-4 !w-4" : "!h-6 !w-6"}
        />
      );
    }
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent/70 text-muted-foreground">
        <MessageSquare className="h-3.5 w-3.5" />
      </span>
    );
  };

  const isItemActive = (item: FlatSidebarItem): boolean => {
    if (item.kind === "group") {
      return activeView.kind === "group" && activeView.groupId === item.id;
    }
    const sid = item.session?.id ?? item.agent?.sessionId;
    return activeView.kind === "session" && Boolean(sid) && activeView.sessionId === sid;
  };

  const containerStyle = { width: `${width}px` };

  return (
    <>
      <aside
        style={containerStyle}
        className={cn(
          "flex h-full shrink-0 flex-col overflow-hidden bg-[var(--sidebar)] select-none",
          floating ? "w-[252px]" : "border-r border-border"
        )}
      >
        {scopedProject ? (
          /* ==================== 项目空间模式：顶栏固定「总览」+ 群/Agent/单聊同级平铺 + 拖拽入群 + 已隐藏栏 ==================== */
          (() => {
            const allItems = buildProjectFlatItems(scopedProject);
            const visibleItems = allItems.filter((i) => !hiddenSet.has(i.key));
            const hiddenItems = allItems.filter((i) => hiddenSet.has(i.key));
            const isOverview =
              activeView.kind === "project_overview" &&
              activeView.projectId === scopedProject.id;

            const renderFlatRow = (item: FlatSidebarItem) => {
              const active = isItemActive(item);
              const draggingSrc = dragKey
                ? allItems.find((x) => x.key === dragKey)
                : null;
              const isDropIntoGroup =
                dragOverKey === item.key &&
                draggingSrc?.kind === "agent" &&
                !draggingSrc.isLeader &&
                item.kind === "group";
              const isReorderTarget =
                dragOverKey === item.key && !isDropIntoGroup;
              const isUnread = unreadSet.has(item.key);
              const isBusy =
                item.session?.status === "running" ||
                item.session?.status === "waiting_approval";

              return (
                <div
                  key={item.key}
                  draggable
                  onDragStart={(e) => {
                    setDragKey(item.key);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragKey && dragKey !== item.key && dragOverKey !== item.key) {
                      setDragOverKey(item.key);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverKey === item.key) setDragOverKey(null);
                  }}
                  onDrop={(e) =>
                    void handleDropOnItem(e, item, allItems, scopedProject.id)
                  }
                  onDragEnd={() => {
                    setDragKey(null);
                    setDragOverKey(null);
                  }}
                  onClick={() => openItem(item)}
                  onContextMenu={(e) =>
                    handleRowContextMenu(e, item, "project", scopedProject.id)
                  }
                  className={cn(
                    "group relative flex w-full items-center gap-2.5 rounded-xl border px-2 py-2 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                    active
                      ? "border-transparent bg-foreground/[0.075] text-foreground dark:bg-foreground/[0.11]"
                      : "border-transparent hover:bg-foreground/[0.045] dark:hover:bg-foreground/[0.06]",
                    isDropIntoGroup &&
                      "!border-primary bg-primary/10 ring-2 ring-primary/20",
                    isReorderTarget && "border-t-2 border-t-primary",
                    dragKey === item.key && "opacity-45"
                  )}
                >
                  {renderAvatar(item, "sm")}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="truncate text-[12.5px] font-medium text-foreground">
                          {item.title}
                        </span>
                        {item.kind === "group" && (
                          <span className="shrink-0 text-[10.5px] text-muted-foreground">
                            ({item.memberCount ?? 0})
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.pinned && (
                          <Pin className="h-2.5 w-2.5 text-muted-foreground/80" />
                        )}
                        {isBusy && (
                          <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
                        )}
                        {isUnread && !isBusy && (
                          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                        )}
                        <span className="text-[10.5px] text-muted-foreground tabular-nums">
                          {formatCompactAgo(item.updatedAt)}
                        </span>
                      </div>
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {item.subtitle}
                    </div>
                  </div>

                  {isDropIntoGroup && (
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground shadow-sm">
                      松手入群
                    </span>
                  )}
                </div>
              );
            };

            return (
              <>
                <header className="flex h-[42px] shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5">
                  <span className="min-w-0 truncate pl-0.5 text-[13px] font-semibold text-foreground">
                    {scopedProject.name}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    {/* #2：项目空间内固定「总览」小按钮，与侧栏对话无缝互切 */}
                    <button
                      type="button"
                      onClick={() => onSelectProject(scopedProject.id)}
                      className={cn(
                        "inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer",
                        isOverview
                          ? "border-transparent bg-foreground text-background"
                          : "border-border bg-surface text-muted-foreground hover:bg-accent hover:text-foreground"
                      )}
                    >
                      总览
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenNewSession({
                          projectId: scopedProject.id,
                          kind: "direct",
                        })
                      }
                      title="新建对话、Agent 或群组"
                      aria-label="新建"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </header>

                <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
                  {visibleItems.length === 0 ? (
                    <div className="px-2 py-6 text-center text-[11.5px] text-muted-foreground">
                      暂无可见会话，点击右上角「+」新建
                    </div>
                  ) : (
                    visibleItems.map(renderFlatRow)
                  )}

                  {/* #3：专属「已隐藏」折叠栏（复刻图 4） */}
                  {hiddenItems.length > 0 && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setHiddenDrawerOpen((v) => !v)}
                        className="flex w-full items-center justify-between rounded-lg bg-accent/70 px-2.5 py-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          {hiddenDrawerOpen ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          <span>已隐藏</span>
                        </span>
                        <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-border bg-surface px-1.5 text-[10px] tabular-nums">
                          {hiddenItems.length}
                        </span>
                      </button>
                      {hiddenDrawerOpen && (
                        <div className="mt-1 space-y-0.5 opacity-85">
                          {hiddenItems.map(renderFlatRow)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            );
          })()
        ) : (
          /* ==================== 全局首页模式：Codex 风格按项目空间分组（标明 群 / Agent / 单聊） ==================== */
          <>
            <div className="space-y-0.5 border-b border-border p-2">
              <button
                type="button"
                onClick={() => onOpenGlobalSearch?.()}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-[12.5px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Search className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>搜索</span>
                </span>
                <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  ⌘K
                </kbd>
              </button>

              <button
                type="button"
                onClick={() => onOpenNewSession({ kind: "direct" })}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5 text-muted-foreground" />
                <span>新会话</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenSettings("remote")}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-[12.5px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Smartphone className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>移动端 APP</span>
                </span>
                <span className="rounded-full bg-accent px-1.5 py-0.5 text-[9.5px] text-muted-foreground">
                  {remote.config.enabled ? "已开启" : "Beta"}
                </span>
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-2">
              <div className="flex items-center justify-between px-2 pt-0.5 text-[10.5px] font-medium text-muted-foreground">
                <span>项目空间 ({projects.length})</span>
                <button
                  type="button"
                  onClick={onOpenNewProject}
                  title="新建项目空间"
                  className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>

              {projects.map((proj) => {
                const items = buildProjectFlatItems(proj).filter(
                  (i) => !hiddenSet.has(i.key)
                );
                const collapsed = Boolean(collapsedProjects[proj.id]);
                return (
                  <div key={proj.id} className="space-y-0.5">
                    <div className="flex items-center justify-between rounded-lg px-1.5 py-1 text-[11.5px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedProjects((p) => ({
                            ...p,
                            [proj.id]: !p[proj.id],
                          }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                      >
                        <Folder className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        <span className="truncate">{proj.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectProject(proj.id)}
                        className="shrink-0 rounded px-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                        title={`进入 ${proj.name} 总览`}
                      >
                        进入
                      </button>
                    </div>

                    {!collapsed &&
                      (items.length === 0 ? (
                        <div className="pl-6 py-1 text-[11px] text-muted-foreground/65">
                          暂无会话
                        </div>
                      ) : (
                        items.map((item) => (
                          <CodexHoverCard
                            key={item.key}
                            placement="right"
                            delayMs={320}
                            content={buildHomeHoverCard(item, proj)}
                          >
                            <div
                              onClick={() => openItem(item)}
                              onContextMenu={(e) =>
                                handleRowContextMenu(e, item, "home", proj.id)
                              }
                              className={cn(
                                "group flex w-full items-center gap-2 rounded-lg py-1.5 pl-4 pr-2 text-left transition-colors cursor-pointer",
                                isItemActive(item)
                                  ? "bg-foreground/[0.075] text-foreground font-medium dark:bg-foreground/[0.11]"
                                  : "text-foreground/85 hover:bg-foreground/[0.045] hover:text-foreground dark:hover:bg-foreground/[0.07]"
                              )}
                            >
                              {renderAvatar(item, "xs")}
                              <span className="min-w-0 flex-1 truncate text-[12.5px]">
                                {item.title}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium",
                                  item.kind === "group"
                                    ? "bg-primary/10 text-primary"
                                    : "bg-accent text-muted-foreground"
                                )}
                              >
                                {item.kind === "group"
                                  ? `群·${item.memberCount ?? 0}`
                                  : item.isLeader
                                    ? "总控"
                                    : item.kind === "agent"
                                      ? "Agent"
                                      : "单聊"}
                              </span>
                            </div>
                          </CodexHoverCard>
                        ))
                      ))}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </aside>

      {/* 固定精准锚点右键菜单（首页仅跳转项目编辑 + 删除；项目空间提供完整管理；Leader 与群组主管均不显示删除） */}
      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-[130]"
            onMouseDown={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className="fixed z-[140] w-[178px] rounded-xl border border-border-strong bg-popover p-1 text-[12px] text-foreground shadow-[var(--popover-shadow)]"
          >
            {contextMenu.mode === "home" ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const pid = contextMenu.projectId;
                    setContextMenu(null);
                    onSelectProject(pid);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                >
                  <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>前往项目编辑</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const rawId =
                      contextMenu.item.session?.id ??
                      contextMenu.item.group?.id ??
                      contextMenu.item.id;
                    setContextMenu(null);
                    void navigator.clipboard?.writeText(rawId);
                    onNotify?.(`已复制 ID：${rawId}`);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>复制对话 ID</span>
                </button>

                {canDeleteItem(contextMenu.item) && (
                  <>
                    <div className="my-1 h-px bg-border" />
                    <button
                      type="button"
                      onClick={() => {
                        const target = contextMenu.item;
                        setContextMenu(null);
                        if (
                          target.kind === "group" &&
                          target.group &&
                          onDeleteGroup
                        ) {
                          void onDeleteGroup(target.group.id);
                        } else if (target.session) {
                          void onDeleteSession(target.session.id);
                        }
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        {contextMenu.item.kind === "group" ? "解散群组" : "删除"}
                      </span>
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenu.item;
                    setContextMenu(null);
                    void togglePinned(target);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                >
                  {contextMenu.item.pinned ? (
                    <PinOff className="h-3.5 w-3.5 text-muted-foreground" />
                  ) : (
                    <Pin className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                  <span>{contextMenu.item.pinned ? "取消置顶" : "置顶"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const key = contextMenu.item.key;
                    setContextMenu(null);
                    toggleUnread(key);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                >
                  <Bell className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>
                    {unreadSet.has(contextMenu.item.key) ? "标为已读" : "标为未读"}
                  </span>
                </button>

                <div className="my-1 h-px bg-border" />

                {(contextMenu.item.session || contextMenu.item.agent?.sessionId) && (
                  <button
                    type="button"
                    onClick={() => {
                      const sid =
                        contextMenu.item.session?.id ??
                        contextMenu.item.agent?.sessionId ??
                        "";
                      const title = contextMenu.item.title;
                      setContextMenu(null);
                      if (sid) setRenameTarget({ sessionId: sid, title });
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>
                      {contextMenu.item.kind === "agent"
                        ? "重命名助手"
                        : "重命名对话"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const rawId =
                      contextMenu.item.session?.id ??
                      contextMenu.item.group?.id ??
                      contextMenu.item.id;
                    setContextMenu(null);
                    void navigator.clipboard?.writeText(rawId);
                    onNotify?.(`已复制 ID：${rawId}`);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>复制对话 ID</span>
                </button>

                <div className="my-1 h-px bg-border" />

                <button
                  type="button"
                  onClick={() => {
                    const key = contextMenu.item.key;
                    const willHide = !hiddenSet.has(key);
                    setContextMenu(null);
                    toggleHidden(key);
                    onNotify?.(
                      willHide ? "已收进底部「已隐藏」栏" : "已恢复显示到侧边栏"
                    );
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent cursor-pointer"
                >
                  {hiddenSet.has(contextMenu.item.key) ? (
                    <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                  <span>
                    {hiddenSet.has(contextMenu.item.key)
                      ? "取消隐藏"
                      : "从侧边栏隐藏"}
                  </span>
                </button>

                {canDeleteItem(contextMenu.item) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = contextMenu.item;
                      setContextMenu(null);
                      if (
                        target.kind === "group" &&
                        target.group &&
                        onDeleteGroup
                      ) {
                        void onDeleteGroup(target.group.id);
                      } else if (target.session) {
                        void onDeleteSession(target.session.id);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-destructive hover:bg-destructive/10 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      {contextMenu.item.kind === "group" ? "解散群组" : "删除"}
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* 重命名弹窗 */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>重命名</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={renameTarget?.title ?? ""}
            onChange={(e) =>
              setRenameTarget((prev) =>
                prev ? { ...prev, title: e.target.value } : null
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && renameTarget?.title.trim()) {
                const { sessionId, title } = renameTarget;
                setRenameTarget(null);
                void onRenameSession(sessionId, title.trim());
              }
            }}
          />
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button
              size="sm"
              disabled={!renameTarget?.title.trim()}
              onClick={() => {
                if (!renameTarget?.title.trim()) return;
                const { sessionId, title } = renameTarget;
                setRenameTarget(null);
                void onRenameSession(sessionId, title.trim());
              }}
            >
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
