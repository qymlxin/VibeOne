import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Folder,
  FolderPlus,
  GitBranch,
  MessageSquare,
  Moon,
  PanelRight,
  PenSquare,
  Search,
  Settings,
  Terminal as TerminalIcon,
  Users,
  X,
} from "lucide-react";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
import type { DaemonClient } from "@/lib/daemon";
import type {
  AppSnapshot,
  Project,
  SessionDetail,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
  WorkspaceTreeEntry,
} from "@/lib/types";

export type SearchCategory =
  | "all"
  | "actions"
  | "chats"
  | "projects"
  | "files"
  | "agents"
  | "messages";

const TABS: { id: SearchCategory; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "actions", label: "操作" },
  { id: "chats", label: "对话" },
  { id: "projects", label: "项目" },
  { id: "files", label: "文件" },
  { id: "agents", label: "成员" },
  { id: "messages", label: "消息" },
];

const GROUP_LABEL: Record<Exclude<SearchCategory, "all">, string> = {
  actions: "快捷操作",
  chats: "对话与群聊",
  projects: "项目空间",
  files: "工作区文件",
  agents: "协作 Agent",
  messages: "会话消息与摘要",
};

interface SearchRow {
  id: string;
  cat: Exclude<SearchCategory, "all">;
  title: string;
  subtitle?: string;
  project?: string;
  time?: string;
  kbd?: string;
  statusDot?: "running" | "idle";
  icon: ReactNode;
  run: () => void;
}

function relativeTimeLabel(tsMs?: number | null): string {
  if (!tsMs) return "";
  const ts = tsMs > 1e12 ? tsMs : tsMs * 1000;
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h`;
  return `${Math.floor(diffHour / 24)}d`;
}

function highlightMatches(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "ig"));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark
        key={idx}
        className="rounded bg-foreground/12 px-0.5 font-semibold text-foreground"
      >
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

function flattenFiles(entries: WorkspaceTreeEntry[]): WorkspaceTreeEntry[] {
  return entries.filter((n) => !n.isDir);
}

export interface GlobalSearchPaletteProps {
  open: boolean;
  initialCategory?: SearchCategory;
  client: DaemonClient;
  snapshot: AppSnapshot;
  activeProject: Project | null;
  activeSession?: SessionDetail | null;
  activeWorkspacePath: string | null;
  onClose: () => void;
  onNewChat: () => void;
  onNewGroup: () => void;
  onNewProject: () => void;
  onToggleRightPanel: () => void;
  onOpenPanelTab: (kind: string, filePath?: string) => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenSession: (sessionId: string) => void;
  onOpenGroup: (groupId: string) => void;
  onSelectProject: (project: Project) => void;
}

/**
 * VibeOne 全局搜索命令面板（⌘K）：
 * 融合 Codex 的分组结果流 + 底部极简分类标签 + 快捷键，与 Antigravity 的所属项目微标与相对时间。
 * 100% 检索真实操作、对话/群聊、项目空间、工作区文件、协作 Agent 与会话摘要。
 */
export function GlobalSearchPalette({
  open,
  initialCategory = "all",
  client,
  snapshot,
  activeProject,
  activeSession,
  activeWorkspacePath,
  onClose,
  onNewChat,
  onNewGroup,
  onNewProject,
  onToggleRightPanel,
  onOpenPanelTab,
  onToggleTheme,
  onOpenSettings,
  onOpenSession,
  onOpenGroup,
  onSelectProject,
}: GlobalSearchPaletteProps) {
  const [category, setCategory] = useState<SearchCategory>(initialCategory);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceTreeEntry[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setCategory(initialCategory);
    setQuery("");
    setSelectedIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open, initialCategory]);

  // 弹窗打开时异步加载当前工作区文件列表供即时检索
  useEffect(() => {
    if (!open || !activeWorkspacePath) return;
    let alive = true;
    void client
      .workspaceFiles(activeWorkspacePath)
      .then((tree) => {
        if (alive) setWorkspaceFiles(flattenFiles(tree).slice(0, 400));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, activeWorkspacePath, client]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of snapshot.projects) map.set(p.id, p.name);
    return map;
  }, [snapshot.projects]);

  const agentBySessionId = useMemo(() => {
    const map = new Map<string, SpaceAgent>();
    for (const a of snapshot.spaceAgents) {
      if (a.sessionId) map.set(a.sessionId, a);
    }
    return map;
  }, [snapshot.spaceAgents]);

  const allItems = useMemo<SearchRow[]>(() => {
    const items: SearchRow[] = [];

    // 1. 快捷操作
    items.push(
      {
        id: "act:new-chat",
        cat: "actions",
        title: "新建单聊对话",
        subtitle: "在当前项目空间发起单 Agent 对话",
        kbd: "⌘N",
        icon: <PenSquare className="h-3.5 w-3.5 text-muted-foreground" />,
        run: onNewChat,
      },
      {
        id: "act:new-group",
        cat: "actions",
        title: "新建协作群组",
        subtitle: "组建多 Agent 协同团队并指定负责人",
        icon: <Users className="h-3.5 w-3.5 text-muted-foreground" />,
        run: onNewGroup,
      },
      {
        id: "act:new-project",
        cat: "actions",
        title: "打开或新建项目空间",
        subtitle: "绑定本地代码仓库或目录",
        kbd: "⌘O",
        icon: <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />,
        run: onNewProject,
      },
      {
        id: "act:toggle-right",
        cat: "actions",
        title: "展开 / 收起右侧工作台",
        subtitle: "文件编辑、变更审阅、内嵌网页与终端",
        kbd: "⌘\\",
        icon: <PanelRight className="h-3.5 w-3.5 text-muted-foreground" />,
        run: onToggleRightPanel,
      },
      {
        id: "act:changes",
        cat: "actions",
        title: "查看当前工作区变更（Git Diff）",
        subtitle: "审阅改动、行内批注或切入源码编辑",
        icon: <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />,
        run: () => onOpenPanelTab("changes"),
      },
      {
        id: "act:terminal",
        cat: "actions",
        title: "打开项目集成终端",
        subtitle: activeWorkspacePath || "自动定位到当前项目目录",
        icon: <TerminalIcon className="h-3.5 w-3.5 text-muted-foreground" />,
        run: () => onOpenPanelTab("terminal"),
      },
      {
        id: "act:theme",
        cat: "actions",
        title: "切换浅色 / 深色外观",
        subtitle: "实时同步工作台、浮窗与代码差异配色",
        icon: <Moon className="h-3.5 w-3.5 text-muted-foreground" />,
        run: onToggleTheme,
      },
      {
        id: "act:settings",
        cat: "actions",
        title: "打开系统设置",
        subtitle: "模型配置、执行轨迹展示、插件与外观",
        kbd: "⌘,",
        icon: <Settings className="h-3.5 w-3.5 text-muted-foreground" />,
        run: onOpenSettings,
      }
    );

    // 2. 群聊与单聊会话
    for (const g of snapshot.spaceGroups as SpaceGroup[]) {
      const members = snapshot.spaceAgents.filter((a) => g.memberAgentIds.includes(a.id));
      items.push({
        id: `group:${g.id}`,
        cat: "chats",
        title: g.name,
        subtitle: `群聊 · ${members.length} 位成员`,
        project: g.projectId ? projectNameById.get(g.projectId) : undefined,
        time: relativeTimeLabel(g.updatedAt),
        icon:
          members.length > 0 ? (
            <TeamCollageAvatar members={members} ownerAgentId={g.ownerAgentId} size="xs" />
          ) : (
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
          ),
        run: () => onOpenGroup(g.id),
      });
    }

    for (const s of snapshot.sessions as SessionSummary[]) {
      const bound = agentBySessionId.get(s.id);
      const proj = s.projectId ? projectNameById.get(s.projectId) : undefined;
      items.push({
        id: `chat:${s.id}`,
        cat: "chats",
        title: s.title || (bound ? bound.name : "未命名对话"),
        subtitle: bound
          ? `${bound.isMaster ? "Leader" : bound.name} · ${s.workspacePath}`
          : s.workspacePath,
        project: proj,
        time: relativeTimeLabel(s.updatedAt),
        statusDot:
          s.status === "running" || s.status === "waiting_approval" ? "running" : "idle",
        icon: bound ? (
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
          <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
        ),
        run: () => onOpenSession(s.id),
      });
    }

    // 2b. 当前会话历史消息与群消息全文检索
    if (activeSession) {
      const proj = activeSession.projectId
        ? projectNameById.get(activeSession.projectId)
        : undefined;
      for (let i = activeSession.turns.length - 1; i >= 0; i--) {
        const turn = activeSession.turns[i];
        const snippet = (turn.assistantMessage || turn.userMessage || "").trim();
        if (!snippet) continue;
        items.push({
          id: `msg:${activeSession.id}:${turn.id}`,
          cat: "messages",
          title: snippet.slice(0, 140),
          subtitle: `来自：${activeSession.title} · 第 ${i + 1} 轮`,
          project: proj,
          time: relativeTimeLabel(turn.endedAt ?? turn.startedAt),
          icon: <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />,
          run: () => onOpenSession(activeSession.id),
        });
      }
    }
    for (const g of snapshot.spaceGroups) {
      const proj = g.projectId ? projectNameById.get(g.projectId) : undefined;
      for (const gm of (g.messages ?? []).slice(-6).reverse()) {
        if (!gm.content?.trim()) continue;
        items.push({
          id: `gmsg:${g.id}:${gm.id}`,
          cat: "messages",
          title: gm.content.trim().slice(0, 140),
          subtitle: `群聊：${g.name} · ${gm.senderName}`,
          project: proj,
          time: relativeTimeLabel(gm.timestamp),
          icon: <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />,
          run: () => onOpenGroup(g.id),
        });
      }
    }

    // 3. 项目空间
    for (const p of snapshot.projects) {
      const count = snapshot.spaceAgents.filter((a) => a.projectId === p.id).length;
      const initials = p.name.slice(0, 2).toUpperCase();
      items.push({
        id: `proj:${p.id}`,
        cat: "projects",
        title: p.name,
        subtitle: `${p.paths[0] ?? "未绑定目录"} · ${count} 位成员`,
        time: activeProject?.id === p.id ? "当前" : undefined,
        icon: (
          <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-[5px] bg-foreground text-[9px] font-bold text-background">
            {initials}
          </span>
        ),
        run: () => onSelectProject(p),
      });
    }

    // 4. 工作区文件
    for (const f of workspaceFiles) {
      items.push({
        id: `file:${f.path}`,
        cat: "files",
        title: f.name,
        subtitle: f.path,
        icon: <FileTypeIcon path={f.path} size={14} />,
        run: () => onOpenPanelTab("files", f.path),
      });
    }

    // 5. 协作 Agent
    for (const ag of snapshot.spaceAgents) {
      items.push({
        id: `agent:${ag.id}`,
        cat: "agents",
        title: ag.isMaster ? `Leader (${ag.name})` : ag.name,
        subtitle: ag.role || "协作智能体",
        project: ag.projectId ? projectNameById.get(ag.projectId) : undefined,
        icon: (
          <SessionAvatar
            label={ag.name}
            color={ag.avatarColor}
            shape={ag.avatarShape}
            size="xs"
            isMaster={ag.isMaster}
            animated={false}
            className="!h-4 !w-4"
          />
        ),
        run: () => {
          if (ag.sessionId) onOpenSession(ag.sessionId);
        },
      });
    }

    return items;
  }, [
    snapshot,
    workspaceFiles,
    activeProject,
    activeSession,
    activeWorkspacePath,
    projectNameById,
    agentBySessionId,
    onNewChat,
    onNewGroup,
    onNewProject,
    onToggleRightPanel,
    onOpenPanelTab,
    onToggleTheme,
    onOpenSettings,
    onOpenSession,
    onOpenGroup,
    onSelectProject,
  ]);

  const { groups, flatList } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = allItems.filter((item) => {
      if (category !== "all" && item.cat !== category) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.subtitle ?? ""} ${item.project ?? ""}`.toLowerCase();
      return hay.includes(q);
    });

    const order: Exclude<SearchCategory, "all">[] = [
      "actions",
      "chats",
      "projects",
      "files",
      "agents",
      "messages",
    ];
    const nextGroups: {
      cat: Exclude<SearchCategory, "all">;
      total: number;
      rows: SearchRow[];
      startIdx: number;
    }[] = [];
    const nextFlat: SearchRow[] = [];

    for (const cat of order) {
      let rows = matched.filter((x) => x.cat === cat);
      if (rows.length === 0) continue;
      const total = rows.length;
      if (category === "all") {
        const cap = !q
          ? cat === "actions"
            ? 3
            : cat === "chats"
              ? 4
              : cat === "files"
                ? 2
                : 0
          : 4;
        if (cap === 0) continue;
        rows = rows.slice(0, cap);
      } else {
        rows = rows.slice(0, 40);
      }
      const startIdx = nextFlat.length;
      nextFlat.push(...rows);
      nextGroups.push({ cat, total, rows, startIdx });
    }
    return { groups: nextGroups, flatList: nextFlat };
  }, [allItems, category, query]);

  useEffect(() => {
    if (selectedIndex >= flatList.length) setSelectedIndex(0);
  }, [flatList.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (flatList.length > 0) setSelectedIndex((i) => (i + 1) % flatList.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (flatList.length > 0)
          setSelectedIndex((i) => (i - 1 + flatList.length) % flatList.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = flatList[selectedIndex];
        if (item) {
          onClose();
          item.run();
        }
      } else if (e.key === "Tab") {
        e.preventDefault();
        const idx = TABS.findIndex((t) => t.id === category);
        const next = (idx + (e.shiftKey ? -1 : 1) + TABS.length) % TABS.length;
        setCategory(TABS[next].id);
        setSelectedIndex(0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, flatList, selectedIndex, category, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[120] flex items-start justify-center bg-black/25 pt-[min(14vh,104px)] backdrop-blur-[2px] dark:bg-black/55"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索"
        onClick={(e) => e.stopPropagation()}
        className="flex w-[min(600px,calc(100vw-32px))] max-h-[min(520px,calc(100vh-160px))] flex-col overflow-hidden rounded-2xl border border-border-strong bg-popover text-foreground shadow-[var(--popover-shadow)] animate-in fade-in-0 zoom-in-95 duration-150"
      >
        {/* 顶栏搜索输入框 */}
        <div className="flex h-[50px] shrink-0 items-center gap-2.5 border-b border-border px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="搜索 VibeOne：操作、对话、项目、文件、成员或消息…"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground/80 outline-none focus-visible:shadow-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSelectedIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="清空搜索"
              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <kbd className="inline-flex h-[18px] items-center rounded border border-border bg-background-subtle px-1.5 text-[10px] font-medium text-muted-foreground">
            Esc
          </kbd>
        </div>

        {/* 中段分组结果流 */}
        <div className="min-h-[180px] flex-1 overflow-y-auto p-2">
          {flatList.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-xs text-muted-foreground">
              <Search className="h-5 w-5 opacity-45" />
              <p>未找到与「{query}」匹配的结果</p>
              <button
                type="button"
                onClick={() => {
                  setCategory("all");
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="rounded-lg border border-border bg-background-subtle px-2.5 py-1 text-[11.5px] text-foreground hover:bg-accent cursor-pointer"
              >
                重置筛选
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {groups.map((g) => (
                <div key={g.cat}>
                  <div className="flex items-center justify-between px-2.5 pb-1 pt-0.5 text-[10.5px] font-medium text-muted-foreground">
                    <span>{GROUP_LABEL[g.cat]}</span>
                    {category === "all" && g.total > g.rows.length && (
                      <button
                        type="button"
                        onClick={() => {
                          setCategory(g.cat);
                          setSelectedIndex(0);
                        }}
                        className="hover:text-foreground cursor-pointer"
                      >
                        查看全部 {g.total} 项 ›
                      </button>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {g.rows.map((item, offset) => {
                      const idx = g.startIdx + offset;
                      const active = idx === selectedIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setSelectedIndex(idx)}
                          onClick={() => {
                            onClose();
                            item.run();
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                            active ? "bg-accent text-foreground" : "text-foreground/90 hover:bg-accent/60"
                          }`}
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                            {item.icon}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-medium leading-snug">
                              {highlightMatches(item.title, query)}
                            </span>
                            {item.subtitle && (
                              <span className="block truncate text-[11px] text-muted-foreground">
                                {highlightMatches(item.subtitle, query)}
                              </span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                            {item.project && (
                              <span className="hidden sm:inline-flex items-center gap-1">
                                <Folder className="h-3 w-3 opacity-75" />
                                {item.project}
                              </span>
                            )}
                            {item.statusDot === "running" && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            )}
                            {item.time && <span>{item.time}</span>}
                            {item.kbd && (
                              <kbd className="inline-flex h-[18px] items-center rounded border border-border bg-background-subtle px-1.5 text-[10px] font-medium text-muted-foreground">
                                {item.kbd}
                              </kbd>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 底部极简分类标签胶囊条（Codex 同款） + 键盘提示 */}
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-background-subtle/80 px-3 py-2">
          <div className="flex flex-wrap items-center gap-0.5" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={category === t.id}
                onClick={() => {
                  setCategory(t.id);
                  setSelectedIndex(0);
                  inputRef.current?.focus();
                }}
                className={`h-6 rounded-lg px-2 text-[11.5px] transition-colors cursor-pointer ${
                  category === t.id
                    ? "border border-border bg-surface font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="hidden sm:flex shrink-0 items-center gap-2 text-[10.5px] text-muted-foreground">
            <span>Tab 切类</span>
            <span>↑↓ 选择</span>
            <span>↵ 打开</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
