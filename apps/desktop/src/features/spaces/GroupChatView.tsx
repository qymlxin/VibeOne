import { useState } from "react";
import { ArrowUp, ArrowUpRight, AtSign, Crown, Shield, Trash2, UserPlus, Users } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type { SpaceAgent, SpaceGroup } from "@/lib/types";

/**
 * Agent Team 协作主视图：
 * - 顶部固定展示默认 Master 总控指挥官（带皇冠标识、不可移出/不可删除）及团队成员动态拟人头像；
 * - 未显式 `@成员名` 时默认由 Master 指挥官拆解任务并调度成员；
 * - 支持在线增删普通 Agent 成员（普通闲聊单聊需先转为 Agent 后方可加入）。
 */
export function GroupChatView({
  group,
  agents,
  onSendMessage,
  onUpdateMembers,
  onOpenAgentSession,
  onDeleteGroup,
}: {
  group: SpaceGroup;
  agents: SpaceAgent[];
  onSendMessage: (groupId: string, content: string) => Promise<void>;
  onUpdateMembers?: (groupId: string, memberAgentIds: string[]) => Promise<void>;
  onOpenAgentSession: (sessionId: string) => void;
  onDeleteGroup: (groupId: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [membersModal, setMembersModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const members = agents
    .filter((a) => group.memberAgentIds.includes(a.id))
    .sort((a, b) => Number(Boolean(b.isMaster)) - Number(Boolean(a.isMaster)));
  const masterAgent = members.find((m) => m.isMaster) ?? null;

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
    <main className="flex min-w-0 flex-1 flex-col bg-background">
      <header className="flex h-[42px] shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-[13px] font-semibold truncate">{group.name}</h1>
          <Badge variant="secondary" className="text-[10px] shrink-0">
            Agent Team
          </Badge>
          <div className="hidden md:flex items-center gap-1 min-w-0 overflow-hidden">
            {members.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => m.sessionId && onOpenAgentSession(m.sessionId)}
                title={
                  m.isMaster
                    ? `Master 总控指挥官（不可删除）· 点击查看专属调度会话`
                    : `@${m.name}（${m.role}）· 点击查看专属会话`
                }
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10.5px] transition-colors cursor-pointer ${
                  m.isMaster
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium"
                    : "border-border bg-surface text-foreground/85 hover:bg-accent"
                }`}
              >
                <SessionAvatar
                  label={m.name}
                  color={m.avatarColor}
                  shape={m.avatarShape}
                  size="xs"
                  isMaster={m.isMaster}
                  animated={false}
                  className="!h-3.5 !w-3.5"
                />
                <span>@{m.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {masterAgent?.sessionId && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px] text-amber-700 dark:text-amber-400 hover:bg-amber-500/10"
              onClick={() => onOpenAgentSession(masterAgent.sessionId!)}
              title="打开不可删除的 Master 总控指挥官专属会话"
            >
              <Crown className="h-3 w-3" />
              Master 会话
            </Button>
          )}
          {onUpdateMembers && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              onClick={openMembersModal}
            >
              <UserPlus className="h-3 w-3" />
              成员 ({members.length})
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            onClick={() => void onDeleteGroup(group.id)}
            aria-label="解散 Agent Team"
            title="解散该 Agent Team"
          >
            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
          </Button>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-[740px] px-4 py-4 space-y-4">
          {group.messages.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <div className="flex items-center justify-center gap-2">
                {members.slice(0, 5).map((m) => (
                  <SessionAvatar
                    key={m.id}
                    label={m.name}
                    color={m.avatarColor}
                    shape={m.avatarShape}
                    size="md"
                    isMaster={m.isMaster}
                    animated
                  />
                ))}
              </div>
              <p className="text-sm font-semibold">Agent Team「{group.name}」已就绪</p>
              <p className="mx-auto max-w-md text-xs leading-relaxed text-muted-foreground">
                直接发送目标指令将默认交由 <strong className="text-foreground">Master 总控指挥官</strong> 拆解并调度团队成员；也可使用 <code className="font-mono">@角色名</code> 指定对应 Agent 执行。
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
      <div className="px-4 pb-3 pt-1.5 bg-background">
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
            placeholder="输入团队协作目标（默认由 Master 总控指挥官统筹，或输入 @成员名 精准调度）…"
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

      {/* 管理 Agent Team 成员弹窗（Master 锁定不可移除，普通单聊需先转为 Agent） */}
      <Dialog open={membersModal} onOpenChange={setMembersModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">管理 Agent Team 成员</DialogTitle>
          </DialogHeader>
          <div className="p-4 pt-2 space-y-3">
            {masterAgent && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/8 px-3 py-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <SessionAvatar
                    label={masterAgent.name}
                    color={masterAgent.avatarColor}
                    shape={masterAgent.avatarShape}
                    size="sm"
                    isMaster
                    animated
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground">
                      @Master · 默认总控指挥官
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      负责协调与调度其他成员
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
                  <Shield className="h-2.5 w-2.5" />
                  不可移出
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-foreground">
                选择可加入的预设 Agent
              </div>
              {candidateAgents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                  当前项目还没有其他预设 Agent。可在项目空间新建 Agent，或把已有单聊通过「设为 Agent」转换后加入。
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-1">
                  {candidateAgents.map((a) => {
                    const checked = selectedIds.includes(a.id);
                    return (
                      <label
                        key={a.id}
                        className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-xs hover:bg-accent/50 cursor-pointer"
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
                          className="accent-primary"
                        />
                        <SessionAvatar
                          label={a.name}
                          color={a.avatarColor}
                          shape={a.avatarShape}
                          size="xs"
                          animated={false}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">@{a.name}</div>
                          <div className="truncate text-[10.5px] text-muted-foreground">
                            {a.role}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                提示：普通单聊属于闲聊会话，暂不能直接加入 Agent Team；如需协作，请先在单聊中点击「设为 Agent」配置预设。
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button variant="outline" size="sm" onClick={() => setMembersModal(false)}>
                取消
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  await onUpdateMembers?.(group.id, selectedIds);
                  setMembersModal(false);
                }}
              >
                保存成员
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
