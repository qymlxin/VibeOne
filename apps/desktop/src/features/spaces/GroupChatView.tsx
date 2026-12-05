import { useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  AtSign,
  Crown,
  Layers,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { MarkdownContent } from "@/components/trajectory/MarkdownContent";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { TeamCollageAvatar } from "@/components/ui/team-collage-avatar";
import { Textarea } from "@/components/ui/textarea";
import type {
  AgentProfile,
  SessionSummary,
  SpaceAgent,
  SpaceGroup,
} from "@/lib/types";

/**
 * Agent Team 协作主视图 + 群专属 Agent 空间：
 * - 左侧/主区：多 Agent 协作对话主线，未显式 `@成员名` 时默认交由 Master 总控指挥官统筹调度；
 * - 右侧可折叠「群专属 Agent 空间」：置顶展示受保护的 Master 指挥官大卡片、本群成员动态头像/模型/实时状态，
 *   支持一键切入任意成员专属 1v1 会话、一键 `@点名`，以及直接新建该群专属 Agent 并自动入群。
 */
export function GroupChatView({
  group,
  agents,
  sessions = [],
  profiles = [],
  onSendMessage,
  onUpdateMembers,
  onUpdateOwner,
  onOpenAgentSession,
  onCreateTeamAgent,
  onDeleteGroup,
}: {
  group: SpaceGroup;
  agents: SpaceAgent[];
  sessions?: SessionSummary[];
  profiles?: AgentProfile[];
  onSendMessage: (groupId: string, content: string) => Promise<void>;
  onUpdateMembers?: (groupId: string, memberAgentIds: string[]) => Promise<void>;
  onUpdateOwner?: (groupId: string, ownerAgentId: string) => Promise<void>;
  onOpenAgentSession: (sessionId: string) => void;
  onCreateTeamAgent?: (teamId: string, projectId: string) => void;
  onEnterTeamSpaceSidebar?: (teamId: string) => void;
  onDeleteGroup: (groupId: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [spaceDrawerOpen, setSpaceDrawerOpen] = useState(true);
  const [membersModal, setMembersModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [switchingOwnerId, setSwitchingOwnerId] = useState<string | null>(null);

  const projectLeader =
    agents.find((a) => a.projectId === group.projectId && a.isMaster && !a.teamId) ??
    agents.find((a) => a.id === group.masterAgentId) ??
    null;

  // 群成员由单 Agent 组成（不含项目唯一 Leader）
  const normalMembers = agents.filter(
    (a) => !a.isMaster && group.memberAgentIds.includes(a.id)
  );
  const ownerAgent =
    (group.ownerAgentId
      ? normalMembers.find((m) => m.id === group.ownerAgentId)
      : null) ??
    normalMembers[0] ??
    projectLeader;
  const members = normalMembers;
  const otherProjectAgents = agents.filter(
    (a) =>
      a.projectId === group.projectId &&
      !a.isMaster &&
      !group.memberAgentIds.includes(a.id)
  );

  const sessionForAgent = (agent: SpaceAgent) =>
    agent.sessionId ? sessions.find((s) => s.id === agent.sessionId) : undefined;

  const modelLabelForAgent = (agent: SpaceAgent) => {
    const sess = sessionForAgent(agent);
    if (sess?.model) return sess.model;
    if (agent.model) return agent.model;
    const prof = profiles.find((p) => p.id === agent.profileId);
    return prof?.modelName || prof?.name || agent.profileId;
  };

  const statusMeta = (agent: SpaceAgent) => {
    const sess = sessionForAgent(agent);
    if (sess?.status === "running") {
      return { text: "执行中", dot: "bg-primary animate-pulse" };
    }
    if (sess?.status === "waiting_approval") {
      return { text: "待确认", dot: "bg-amber-500 animate-pulse" };
    }
    if (sess?.status === "error") {
      return { text: "需检查", dot: "bg-destructive" };
    }
    return { text: "就绪", dot: "bg-emerald-500" };
  };

  // 同一项目内可加入团队的普通预设 Agent（不含其他 Team 的 Master）
  const candidateAgents = agents.filter(
    (a) => a.projectId === group.projectId && !a.isMaster
  );

  const openMembersModal = () => {
    setSelectedIds(
      group.memberAgentIds.filter((id) => id !== group.masterAgentId)
    );
    setMembersModal(true);
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      setText("");
      await onSendMessage(group.id, trimmed);
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex h-[46px] shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamCollageAvatar
            members={normalMembers}
            ownerAgentId={ownerAgent?.id ?? null}
            size="sm"
          />
          <h1 className="text-[13.5px] font-semibold truncate">{group.name}</h1>
          {ownerAgent && (
            <Badge
              variant="secondary"
              className="gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300 shrink-0"
              title="未 @ 指定成员时，群消息默认由群负责人承接处理"
            >
              <Crown className="h-2.5 w-2.5" />
              负责人：@{ownerAgent.name}
            </Badge>
          )}
          <div className="hidden xl:flex items-center gap-1 min-w-0 overflow-hidden">
            {members.map((m) => {
              const isOwner = m.id === ownerAgent?.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => m.sessionId && onOpenAgentSession(m.sessionId)}
                  title={`@${m.name}（${m.role}）${isOwner ? " · 群负责人" : ""} · 点击打开单聊`}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] whitespace-nowrap transition-colors cursor-pointer ${
                    isOwner
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium"
                      : "border-border bg-surface text-foreground/85 hover:bg-accent"
                  }`}
                >
                  <SessionAvatar
                    label={m.name}
                    color={m.avatarColor}
                    shape={m.avatarShape}
                    size="xs"
                    isMaster={false}
                    animated={false}
                    className="!h-3.5 !w-3.5"
                  />
                  <span>@{m.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {projectLeader?.sessionId && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 rounded-lg px-2 text-[11px] text-amber-700 dark:text-amber-400 hover:bg-amber-500/10"
              onClick={() => onOpenAgentSession(projectLeader.sessionId!)}
              title="打开本项目唯一受保护的 Leader Agent 会话"
            >
              <Crown className="h-3 w-3" />
              项目 Leader
            </Button>
          )}
          <Button
            size="sm"
            variant={spaceDrawerOpen ? "secondary" : "outline"}
            className="h-7 rounded-lg px-2.5 text-[11px]"
            onClick={() => setSpaceDrawerOpen((v) => !v)}
            title="展开或收起群成员与负责人面板"
          >
            <Layers className="h-3 w-3" />
            成员 ({normalMembers.length})
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 rounded-lg"
            onClick={() => void onDeleteGroup(group.id)}
            aria-label="解散 Agent 群组"
            title="解散该 Agent 群组"
          >
            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-[740px] px-4 py-4 space-y-4">
          {group.messages.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <div className="flex items-center justify-center">
                <TeamCollageAvatar
                  members={normalMembers}
                  ownerAgentId={ownerAgent?.id ?? null}
                  size="lg"
                />
              </div>
              <p className="text-sm font-semibold">Agent 群组「{group.name}」已就绪</p>
              <p className="mx-auto max-w-md text-xs leading-relaxed text-muted-foreground">
                在群内直接发言（未 <code className="font-mono">@成员</code> 时）将默认交由群负责人{" "}
                <strong className="text-foreground">
                  {ownerAgent ? `@${ownerAgent.name}` : "Leader"}
                </strong>{" "}
                承接推进；也可使用 <code className="font-mono">@角色名</code> 精准点名指定成员协作。
              </p>
              <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                {members.map((m) => (
                  <Button
                    key={m.id}
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => setText((prev) => `${prev}@${m.name} `)}
                  >
                    <AtSign className="h-3 w-3 text-primary" />
                    {m.name}
                    {m.isMaster && (
                      <span className="ml-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                        指挥官
                      </span>
                    )}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            group.messages.map((msg) => {
              const isUser = msg.senderKind === "user";
              const senderAgent = members.find((m) => m.id === msg.senderId);
              return (
                <div
                  key={msg.id}
                  className={`flex gap-2.5 ${isUser ? "justify-end" : "justify-start"}`}
                >
                  {!isUser && (
                    <SessionAvatar
                      label={msg.senderName}
                      color={senderAgent?.avatarColor || msg.avatarColor}
                      shape={senderAgent?.avatarShape || "hexagon"}
                      size="sm"
                      isMaster={Boolean(senderAgent?.isMaster)}
                      animated
                      className="mt-0.5"
                    />
                  )}
                  <div
                    className={`max-w-[82%] space-y-1 rounded-xl px-3.5 py-2 text-[13px] ${
                      isUser
                        ? "rounded-tr-sm bg-surface text-foreground shadow-[var(--card-shadow)]"
                        : "border border-border bg-surface text-foreground shadow-2xs"
                    }`}
                  >
                    {!isUser && (
                      <div className="flex items-center justify-between gap-3 text-[11px]">
                        <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                          @{msg.senderName}
                          {senderAgent?.isMaster && (
                            <span className="rounded bg-amber-500/15 px-1 py-0.2 text-[9.5px] font-medium text-amber-700 dark:text-amber-400">
                              Master
                            </span>
                          )}
                        </span>
                        {msg.sessionId && (
                          <button
                            type="button"
                            onClick={() => onOpenAgentSession(msg.sessionId!)}
                            className="inline-flex items-center gap-0.5 text-primary hover:underline cursor-pointer"
                          >
                            查看执行轨迹
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                    {isUser ? (
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                    ) : (
                      <MarkdownContent content={msg.content} />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </ScrollArea>

      {/* 底部紧凑团队指令输入区 */}
      <div className="shrink-0 px-4 pb-3 pt-1.5 bg-background">
        <div className="mx-auto max-w-[740px] rounded-xl border border-border bg-surface shadow-[var(--card-shadow)] transition-all focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15">
          <Textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder={
              ownerAgent
                ? `输入群协作目标（未 @ 时默认由负责人 @${ownerAgent.name} 承接，或输入 @成员名 精准调度）…`
                : "输入群协作目标，或输入 @成员名 精准调度…"
            }
            className="min-h-[42px] border-0 bg-transparent px-3 pt-2.5 pb-1 text-[13px] shadow-none focus-visible:shadow-none"
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setText((prev) => `${prev}@${m.name} `)}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] cursor-pointer transition-colors ${
                    m.isMaster
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-border bg-background-subtle text-muted-foreground hover:text-foreground"
                  }`}
                >
                  @{m.name}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={!text.trim() || sending}
              onClick={() => void submit()}
            >
              <ArrowUp className="h-3.5 w-3.5" />
              发送指令
            </Button>
          </div>
        </div>
      </div>
        </div>

        {/* 群成员与负责人侧面板 */}
        {spaceDrawerOpen && (
          <aside className="hidden lg:flex w-[248px] shrink-0 flex-col border-l border-border bg-[var(--sidebar)]">
            <div className="flex items-center justify-between px-3.5 py-3">
              <span className="truncate text-[12px] font-medium text-foreground">
                群成员与负责人
              </span>
              {onCreateTeamAgent && (
                <button
                  type="button"
                  onClick={() => onCreateTeamAgent(group.id, group.projectId)}
                  title="新建单 Agent 并加入本群"
                  aria-label="新建群成员 Agent"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <ScrollArea className="flex-1">
              <div className="px-2.5 pb-3 space-y-2.5">
                {/* 置顶展示当前群负责人卡片 */}
                {ownerAgent && (
                  <div className="rounded-2xl border border-amber-500/30 bg-surface/90 p-3 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        ownerAgent.sessionId &&
                        onOpenAgentSession(ownerAgent.sessionId)
                      }
                      title="当前群负责人：未 @ 指定成员时，群消息默认由负责人承接"
                      className="grid w-full justify-items-center gap-1 cursor-pointer"
                    >
                      <SessionAvatar
                        label={ownerAgent.name}
                        color={ownerAgent.avatarColor}
                        shape={ownerAgent.avatarShape}
                        size="lg"
                        isMaster={ownerAgent.isMaster}
                        animated
                        className="!h-[46px] !w-[46px] mb-0.5"
                      />
                      <strong className="text-[13.5px] font-semibold text-foreground">
                        {ownerAgent.name}
                      </strong>
                      <small className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        <Crown className="h-2.5 w-2.5 shrink-0" />
                        <span>当前群负责人</span>
                      </small>
                      <small className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground/85">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusMeta(ownerAgent).dot}`}
                        />
                        <span className="truncate max-w-[160px]">
                          {modelLabelForAgent(ownerAgent)} ·{" "}
                          {statusMeta(ownerAgent).text}
                        </span>
                      </small>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setText((prev) => `${prev}@${ownerAgent.name} `)
                      }
                      className="mt-2 inline-flex items-center gap-1 rounded-lg border border-border/70 px-2.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <AtSign className="h-2.5 w-2.5" />
                      直接 @负责人
                    </button>
                  </div>
                )}

                {/* 群成员列表（支持一键切换群负责人） */}
                <div className="space-y-0.5 pt-1">
                  <div className="flex items-center justify-between px-1.5 py-1 text-[11px] text-muted-foreground">
                    <span>群成员</span>
                    <div className="flex items-center gap-2">
                      <small className="text-[10px] tabular-nums">
                        {normalMembers.length}
                      </small>
                      {onUpdateMembers && (
                        <button
                          type="button"
                          onClick={openMembersModal}
                          className="text-[10.5px] text-primary hover:underline cursor-pointer"
                        >
                          管理
                        </button>
                      )}
                    </div>
                  </div>

                  {normalMembers.length === 0 ? (
                    <p className="px-2 py-2 text-[11px] leading-[1.7] text-muted-foreground">
                      暂无单 Agent 成员，可点击下方添加或引入同项目 Agent。
                    </p>
                  ) : (
                    normalMembers.map((m) => {
                      const st = statusMeta(m);
                      const isOwner = m.id === ownerAgent?.id;
                      return (
                        <div
                          key={m.id}
                          className="group/m relative flex items-center gap-1 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-accent"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              m.sessionId && onOpenAgentSession(m.sessionId)
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                          >
                            <SessionAvatar
                              label={m.name}
                              color={m.avatarColor}
                              shape={m.avatarShape}
                              size="sm"
                              animated={false}
                              className="!h-[28px] !w-[28px]"
                            />
                            <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
                              <strong className="flex items-center gap-1 truncate text-[12px] font-medium text-foreground">
                                <span className="truncate">{m.name}</span>
                                {isOwner && (
                                  <Crown className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                                )}
                              </strong>
                              <small className="flex items-center gap-1 truncate text-[10px] text-muted-foreground">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}`}
                                />
                                <span className="truncate">
                                  {modelLabelForAgent(m)} · {st.text}
                                </span>
                              </small>
                            </span>
                          </button>

                          {!isOwner && onUpdateOwner && (
                            <button
                              type="button"
                              disabled={switchingOwnerId === m.id}
                              onClick={async () => {
                                setSwitchingOwnerId(m.id);
                                try {
                                  await onUpdateOwner(group.id, m.id);
                                } finally {
                                  setSwitchingOwnerId(null);
                                }
                              }}
                              title={`将 @${m.name} 设为群负责人`}
                              className="shrink-0 rounded-full border border-border bg-surface px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover/m:opacity-100 hover:border-amber-500/40 hover:text-amber-600 dark:hover:text-amber-300 cursor-pointer"
                            >
                              {switchingOwnerId === m.id ? "..." : "设负责"}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setText((prev) => `${prev}@${m.name} `)
                            }
                            title={`在群聊中 @${m.name}`}
                            aria-label={`点名 ${m.name}`}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/m:opacity-100 hover:bg-surface hover:text-foreground cursor-pointer"
                          >
                            <AtSign className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* 项目内其他已有预设 Agent：直观展示并支持一键拉入本群 */}
                {otherProjectAgents.length > 0 && (
                  <div className="space-y-0.5 pt-2 border-t border-border/60">
                    <div className="flex items-center justify-between px-1.5 py-1 text-[11px] text-muted-foreground">
                      <span>项目其他 Agent</span>
                      <small className="text-[10px] tabular-nums">
                        {otherProjectAgents.length}
                      </small>
                    </div>
                    {otherProjectAgents.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center gap-1 rounded-[9px] pr-1 transition-colors hover:bg-accent"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            a.sessionId && onOpenAgentSession(a.sessionId)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left cursor-pointer"
                        >
                          <SessionAvatar
                            label={a.name}
                            color={a.avatarColor}
                            shape={a.avatarShape}
                            size="xs"
                            animated
                            className="!h-[24px] !w-[24px]"
                          />
                          <span className="min-w-0 flex-1 grid gap-0.5 leading-tight">
                            <strong className="truncate text-[11.5px] font-medium text-foreground">
                              {a.name}
                            </strong>
                            <small className="truncate text-[10px] text-muted-foreground">
                              {a.role || modelLabelForAgent(a)}
                            </small>
                          </span>
                        </button>
                        {onUpdateMembers && (
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateMembers(group.id, [
                                ...normalMembers.map((m) => m.id),
                                a.id,
                              ])
                            }
                            title={`一键将 @${a.name} 加入本群`}
                            className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
                          >
                            + 加入
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ScrollArea>

            {/* 底部极简操作条（1px 细描边，克制安静） */}
            <footer className="grid gap-1.5 border-t border-border p-3">
              {onCreateTeamAgent && (
                <button
                  type="button"
                  onClick={() => onCreateTeamAgent(group.id, group.projectId)}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[7px] bg-foreground text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建群专属 Agent</span>
                </button>
              )}
              {onUpdateMembers && (
                <button
                  type="button"
                  onClick={openMembersModal}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[7px] border border-border bg-transparent text-[11.5px] text-foreground transition-colors hover:bg-accent cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>引入已有预设 Agent</span>
                </button>
              )}
            </footer>
          </aside>
        )}
      </div>

      {/* 管理 Agent Team 成员弹窗（1:1 对齐原版 .space-editor 极简高定风格） */}
      <Dialog open={membersModal} onOpenChange={setMembersModal}>
        <DialogContent className="w-[min(92vw,460px)] p-0 gap-0">
          <DialogHeader className="px-5 pt-4 pb-3">
            <DialogTitle>管理团队成员</DialogTitle>
          </DialogHeader>
          <div className="px-5 pb-4 space-y-3">
            {projectLeader && (
              <div className="flex items-center justify-between gap-2.5 rounded-xl border border-border bg-background/60 px-3 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <SessionAvatar
                    label={projectLeader.name}
                    color={projectLeader.avatarColor}
                    shape={projectLeader.avatarShape}
                    size="sm"
                    isMaster
                    animated={false}
                  />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-foreground">
                      项目唯一 Leader Agent
                    </div>
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      跨群组项目总控 · 受保护不可删除
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground shrink-0">
                  <Shield className="h-3 w-3" />
                  项目级
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11.5px] text-muted-foreground">
                选择要加入的预设 Agent
              </div>
              {candidateAgents.length === 0 ? (
                <div className="rounded-[9px] border border-dashed border-border px-3 py-3 text-[11.5px] leading-relaxed text-muted-foreground">
                  当前项目还没有其他预设 Agent。可在空间中新建 Agent，或把普通单聊点击「设为 Agent」转换后加入。
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto rounded-[9px] border border-border p-1 space-y-0.5">
                  {candidateAgents.map((a) => {
                    const checked = selectedIds.includes(a.id);
                    return (
                      <label
                        key={a.id}
                        className="flex min-h-[38px] items-center gap-2.5 rounded-[6px] px-2 py-1 text-xs hover:bg-accent cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(a.id)
                                ? prev.filter((id) => id !== a.id)
                                : [...prev, a.id]
                            )
                          }
                          className="h-3.5 w-3.5 accent-primary"
                        />
                        <SessionAvatar
                          label={a.name}
                          color={a.avatarColor}
                          shape={a.avatarShape}
                          size="xs"
                          animated={false}
                          className="!h-[22px] !w-[22px]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium">
                            {a.name}
                          </div>
                          <div className="truncate text-[10.5px] text-muted-foreground">
                            {a.role}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                普通单聊暂不能直接加入 Agent Team，可先在单聊顶栏点击「设为 Agent」补全预设。
              </p>
            </div>
          </div>

          <footer className="flex items-center justify-end gap-2 border-t border-border/80 px-5 py-3">
            <button
              type="button"
              onClick={() => setMembersModal(false)}
              className="rounded-[7px] border border-border px-3 py-1.5 text-[11.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                await onUpdateMembers?.(group.id, selectedIds);
                setMembersModal(false);
              }}
              className="rounded-[7px] bg-foreground px-3.5 py-1.5 text-[11.5px] font-medium text-background hover:opacity-90 cursor-pointer"
            >
              保存成员
            </button>
          </footer>
        </DialogContent>
      </Dialog>
    </main>
  );
}
