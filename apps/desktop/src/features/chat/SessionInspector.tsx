import { useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  Check,
  ChevronRight,
  FileCode2,
  Folder,
  GitBranch,
  Globe,
  Image as ImageIcon,
  MoreVertical,
  Plug,
  Plus,
  Scan,
  SlidersHorizontal,
  Terminal as TerminalIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FileTypeIcon } from "@/components/ui/file-type-icon";
import { SessionAvatar } from "@/components/ui/session-avatar";
import type { DaemonClient } from "@/lib/daemon";
import type {
  AttachmentMeta,
  SessionDetail,
  SpaceAgent,
  WorkspaceGitDiffEntry,
  WorkspaceGitSummary,
} from "@/lib/types";

export type InspectorSectionId =
  | "quick"
  | "changes"
  | "artifacts"
  | "tasks"
  | "uploads"
  | "context";

const SECTION_META: { id: InspectorSectionId; label: string }[] = [
  { id: "quick", label: "快捷工作台" },
  { id: "changes", label: "本会话变更文件" },
  { id: "artifacts", label: "会话产物" },
  { id: "tasks", label: "近期命令与任务" },
  { id: "uploads", label: "已上传附件" },
  { id: "context", label: "协作与技能" },
];

const STORAGE_KEY = "vibeone.inspector.sections.v1";

function loadEnabledSections(): Record<InspectorSectionId, boolean> {
  const defaults: Record<InspectorSectionId, boolean> = {
    quick: true,
    changes: true,
    artifacts: true,
    tasks: true,
    uploads: true,
    context: true,
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<InspectorSectionId, boolean>>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

interface SessionInspectorProps {
  client: DaemonClient;
  session: SessionDetail;
  git: WorkspaceGitSummary | null;
  spaceAgents: SpaceAgent[];
  onOpenPanelTab: (
    tabKind: string,
    opts?: { filePath?: string; viewMode?: "preview" | "source" }
  ) => void;
  onOpenPluginsSettings?: () => void;
  onSwitchAgentSession?: (sessionId: string) => void;
  onClosePopover?: () => void;
  isPopover?: boolean;
}

/** 顶栏概览触发按钮（Codex 图 3/4/5 同款：带活跃条目总数微标） */
export function SessionInspectorTrigger({
  active,
  count,
  onClick,
}: {
  active: boolean;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={active ? "收起会话信息概览" : "展开会话信息概览"}
      aria-label="切换会话信息概览"
      className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] transition-colors cursor-pointer ${
        active
          ? "border-border-strong bg-surface text-foreground shadow-2xs"
          : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      <SlidersHorizontal className="h-3.5 w-3.5" />
      {count > 0 && (
        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold tabular-nums text-foreground/80">
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * 融合 Antigravity × Codex 的对话右侧悬浮信息栏卡片：
 * - 右侧工作台关闭且宽屏时，常驻停靠对话右侧（零遮挡正文）
 * - 右侧工作台展开或窄屏时，自动退位为顶栏右上角悬浮 Popover
 * - 右上角 `⋮` 支持自定义开关全部 6 个真实数据板块并持久化
 */
export function SessionInspectorCard({
  client,
  session,
  git,
  spaceAgents,
  onOpenPanelTab,
  onOpenPluginsSettings,
  onSwitchAgentSession,
  onClosePopover,
  isPopover = false,
}: SessionInspectorProps) {
  const [enabled, setEnabled] = useState<Record<InspectorSectionId, boolean>>(
    loadEnabledSections
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentMeta | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(enabled));
    } catch {
      // 忽略存储不可用
    }
  }, [enabled]);

  // 聚合本会话变更文件（优先会话轮次变更，合并当前工作区未提交变更）
  const changedFiles = useMemo<WorkspaceGitDiffEntry[]>(() => {
    const map = new Map<string, WorkspaceGitDiffEntry>();
    for (const c of git?.changes ?? []) {
      map.set(c.path, c);
    }
    for (const turn of session.turns) {
      for (const c of turn.changedFiles ?? []) {
        map.set(c.path, c);
      }
    }
    return Array.from(map.values());
  }, [git, session.turns]);

  const totalAdd = changedFiles.reduce((s, c) => s + c.additions, 0);
  const totalDel = changedFiles.reduce((s, c) => s + c.deletions, 0);

  // 聚合本会话近期命令执行步骤
  const recentCommands = useMemo(() => {
    const cmds: { id: string; title: string; running: boolean }[] = [];
    for (let i = session.turns.length - 1; i >= 0; i--) {
      const steps = session.turns[i].steps ?? [];
      for (let j = steps.length - 1; j >= 0; j--) {
        const st = steps[j];
        if (st.kind === "tool_call" && st.category === "command") {
          cmds.push({
            id: `${session.turns[i].id}:${j}`,
            title: st.summary || st.toolName,
            running: st.status === "running",
          });
        }
      }
    }
    return cmds;
  }, [session.turns]);

  // 聚合本会话已上传附件
  const uploads = useMemo(() => {
    const seen = new Set<string>();
    const list: AttachmentMeta[] = [];
    for (let i = session.turns.length - 1; i >= 0; i--) {
      for (const att of session.turns[i].attachments ?? []) {
        if (!seen.has(att.id)) {
          seen.add(att.id);
          list.push(att);
        }
      }
    }
    return list;
  }, [session.turns]);

  // 聚合本会话调用过的技能/工具名
  const usedSkills = useMemo(() => {
    const set = new Set<string>();
    for (const turn of session.turns) {
      for (const st of turn.steps ?? []) {
        if (st.kind === "tool_call" && st.toolName && st.category === "mcp") {
          set.add(st.toolName);
        }
      }
    }
    return Array.from(set).slice(0, 6);
  }, [session.turns]);

  const toggleSection = (id: InspectorSectionId) => {
    setEnabled((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const triggerTab = (
    kind: string,
    opts?: { filePath?: string; viewMode?: "preview" | "source" }
  ) => {
    onOpenPanelTab(kind, opts);
    onClosePopover?.();
  };

  const customizeButton = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="自定义显示模块"
          aria-label="自定义显示模块"
          className="inline-flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <div className="px-2 pb-1 pt-0.5 text-[10.5px] font-medium text-muted-foreground">
          自定义显示模块
        </div>
        {SECTION_META.map((sec) => (
          <DropdownMenuItem
            key={sec.id}
            onSelect={(e) => {
              e.preventDefault();
              toggleSection(sec.id);
            }}
            className="flex items-center justify-between gap-2 text-[12px]"
          >
            <span>{sec.label}</span>
            <span className="inline-flex w-3.5 justify-center text-foreground">
              {enabled[sec.id] ? <Check className="h-3.5 w-3.5" /> : null}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const visibleChanges = expanded.changes ? changedFiles : changedFiles.slice(0, 3);
  const visibleArtifacts = expanded.artifacts
    ? session.artifacts
    : session.artifacts.slice(0, 3);
  const visibleUploads = expanded.uploads ? uploads : uploads.slice(0, 3);

  return (
    <>
      <div
        className={`flex max-h-full flex-col overflow-hidden rounded-2xl border bg-popover text-foreground ${
          isPopover
            ? "border-border-strong shadow-[var(--popover-shadow)]"
            : "border-border shadow-[var(--card-shadow)]"
        }`}
      >
        <div className="flex-1 overflow-y-auto py-1">
          {/* 1. 快捷工作台（始终保留右上角 ⋮ 入口） */}
          {enabled.quick ? (
            <section className="border-b border-border/80 px-2 py-2 last:border-b-0">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>概览</span>
                {customizeButton}
              </div>
              <button
                type="button"
                onClick={() => triggerTab("changes")}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-accent cursor-pointer"
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">变更审阅</span>
                {changedFiles.length > 0 && (
                  <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      +{totalAdd}
                    </span>{" "}
                    <span className="text-rose-600 dark:text-rose-400">−{totalDel}</span>
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => triggerTab("files")}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-accent cursor-pointer"
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">文件</span>
              </button>
              <button
                type="button"
                onClick={() => triggerTab("terminal")}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-accent cursor-pointer"
              >
                <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">终端</span>
              </button>
              <button
                type="button"
                onClick={() => triggerTab("browser")}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-accent cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">网页预览</span>
              </button>
              {onOpenPluginsSettings && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenPluginsSettings();
                    onClosePopover?.();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <Plug className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">插件</span>
                  <ChevronRight className="h-3 w-3 text-muted-foreground" />
                </button>
              )}
            </section>
          ) : (
            <div className="flex items-center justify-between border-b border-border/80 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
              <span>会话概览</span>
              {customizeButton}
            </div>
          )}

          {/* 2. 本会话变更文件 */}
          {enabled.changes && changedFiles.length > 0 && (
            <section className="border-b border-border/80 px-2 py-2 last:border-b-0">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>
                  变更文件 <span className="opacity-75">{changedFiles.length}</span>
                </span>
              </div>
              {visibleChanges.map((c) => {
                const name = c.path.split("/").pop() ?? c.path;
                return (
                  <button
                    key={c.path}
                    type="button"
                    onClick={() => triggerTab("changes", { filePath: c.path })}
                    title={c.path}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                  >
                    <FileTypeIcon path={c.path} size={13} />
                    <span className="flex-1 truncate font-mono">{name}</span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        +{c.additions}
                      </span>
                      <span className="ml-1 text-rose-600 dark:text-rose-400">
                        −{c.deletions}
                      </span>
                    </span>
                  </button>
                );
              })}
              {changedFiles.length > 3 && (
                <button
                  type="button"
                  onClick={() =>
                    setExpanded((p) => ({ ...p, changes: !p.changes }))
                  }
                  className="mt-0.5 w-full px-1.5 py-0.5 text-left text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {expanded.changes ? "收起" : `查看全部 ${changedFiles.length} 个`}
                </button>
              )}
            </section>
          )}

          {/* 3. 会话产物 */}
          {enabled.artifacts && (
            <section className="border-b border-border/80 px-2 py-2 last:border-b-0">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>
                  会话产物 <span className="opacity-75">{session.artifacts.length}</span>
                </span>
                <button
                  type="button"
                  onClick={() => triggerTab("artifacts")}
                  title="查看或管理产物"
                  className="inline-flex h-4 w-4 items-center justify-center rounded hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              {session.artifacts.length === 0 ? (
                <div className="px-1.5 py-1 text-[11px] text-muted-foreground/75">
                  暂无已保存产物
                </div>
              ) : (
                <>
                  {visibleArtifacts.map((art) => (
                    <button
                      key={art.id}
                      type="button"
                      onClick={() =>
                        art.path
                          ? triggerTab("files", { filePath: art.path, viewMode: "preview" })
                          : triggerTab("artifacts")
                      }
                      className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                    >
                      {art.path ? (
                        <FileTypeIcon path={art.path} size={13} />
                      ) : (
                        <Bookmark className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="flex-1 truncate">{art.title}</span>
                    </button>
                  ))}
                  {session.artifacts.length > 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((p) => ({ ...p, artifacts: !p.artifacts }))
                      }
                      className="mt-0.5 w-full px-1.5 py-0.5 text-left text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {expanded.artifacts
                        ? "收起"
                        : `查看全部 ${session.artifacts.length} 项`}
                    </button>
                  )}
                </>
              )}
            </section>
          )}

          {/* 4. 近期命令与任务 */}
          {enabled.tasks && recentCommands.length > 0 && (
            <section className="border-b border-border/80 px-2 py-2 last:border-b-0">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>
                  命令与执行 <span className="opacity-75">{recentCommands.length}</span>
                </span>
              </div>
              {recentCommands.slice(0, 2).map((cmd) => (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={() => triggerTab("runs")}
                  title={cmd.title}
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate font-mono">{cmd.title}</span>
                  {cmd.running && (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                  )}
                </button>
              ))}
              {recentCommands.length > 2 && (
                <button
                  type="button"
                  onClick={() => triggerTab("runs")}
                  className="mt-0.5 w-full px-1.5 py-0.5 text-left text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  查看全部
                </button>
              )}
            </section>
          )}

          {/* 5. 已上传附件 */}
          {enabled.uploads && uploads.length > 0 && (
            <section className="border-b border-border/80 px-2 py-2 last:border-b-0">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>
                  已上传附件 <span className="opacity-75">{uploads.length}</span>
                </span>
              </div>
              {visibleUploads.map((att) => (
                <button
                  key={att.id}
                  type="button"
                  onClick={() =>
                    att.kind === "image"
                      ? setPreviewAttachment(att)
                      : triggerTab("files")
                  }
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  {att.kind === "image" ? (
                    <img
                      src={client.attachmentUrl(session.id, att.id)}
                      alt={att.name}
                      className="h-4 w-4 shrink-0 rounded border border-border object-cover"
                    />
                  ) : (
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="flex-1 truncate">{att.name}</span>
                </button>
              ))}
              {uploads.length > 3 && (
                <button
                  type="button"
                  onClick={() =>
                    setExpanded((p) => ({ ...p, uploads: !p.uploads }))
                  }
                  className="mt-0.5 w-full px-1.5 py-0.5 text-left text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {expanded.uploads ? "收起" : `查看全部 ${uploads.length} 个`}
                </button>
              )}
            </section>
          )}

          {/* 6. 协作与技能 */}
          {enabled.context && (spaceAgents.length > 0 || usedSkills.length > 0) && (
            <section className="px-2 py-2">
              <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                <span>协作与技能</span>
              </div>
              {spaceAgents.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const other =
                      spaceAgents.find((a) => a.sessionId && a.sessionId !== session.id) ??
                      spaceAgents.find((a) => a.sessionId);
                    if (other?.sessionId) {
                      onSwitchAgentSession?.(other.sessionId);
                      onClosePopover?.();
                    }
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[11.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1">
                    {spaceAgents.slice(0, 3).map((ag) => (
                      <SessionAvatar
                        key={ag.id}
                        label={ag.name}
                        color={ag.avatarColor}
                        shape={ag.avatarShape}
                        size="xs"
                        isMaster={ag.isMaster}
                        animated={false}
                        className="!h-4 !w-4"
                      />
                    ))}
                  </span>
                  <span className="truncate">{spaceAgents.length} 位项目成员就绪</span>
                </button>
              )}
              {usedSkills.map((sk) => (
                <div
                  key={sk}
                  className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-[11.5px] text-foreground/85"
                >
                  <Scan className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-mono">{sk}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>

      {/* 附件图片点击放大灯箱 */}
      {previewAttachment && (
        <div
          onClick={() => setPreviewAttachment(null)}
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] max-w-[88vw] flex-col overflow-hidden rounded-2xl border border-border-strong bg-popover shadow-[var(--popover-shadow)]"
          >
            <div className="flex items-center justify-between border-b border-border px-3.5 py-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
                {previewAttachment.name}
              </span>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
              >
                关闭
              </button>
            </div>
            <div className="overflow-auto p-4">
              <img
                src={client.attachmentUrl(session.id, previewAttachment.id)}
                alt={previewAttachment.name}
                className="max-h-[74vh] max-w-[80vw] rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
