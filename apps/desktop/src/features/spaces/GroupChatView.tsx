import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUp, ArrowUpRight, AtSign, Trash2, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { Textarea } from "@/components/ui/textarea";
import type { SpaceAgent, SpaceGroup } from "@/lib/types";

export function GroupChatView({
  group,
  agents,
  onSendMessage,
  onOpenAgentSession,
  onDeleteGroup,
}: {
  group: SpaceGroup;
  agents: SpaceAgent[];
  onSendMessage: (groupId: string, content: string) => Promise<void>;
  onOpenAgentSession: (sessionId: string) => void;
  onDeleteGroup: (groupId: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  const members = agents.filter((a) => group.memberAgentIds.includes(a.id));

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
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-border px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Users className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-sm font-semibold truncate">{group.name}</h1>
          <div className="hidden sm:flex items-center gap-1">
            {members.map((m) => (
              <Badge key={m.id} variant="secondary" className="text-[10px]">
                @{m.name}
              </Badge>
            ))}
          </div>
        </div>
        <Button
          size="icon"
          variant="ghost"
          onClick={() => void onDeleteGroup(group.id)}
          aria-label="删除协作群聊"
        >
          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
        </Button>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-3xl p-5 space-y-4">
          {group.messages.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm font-medium">多 Agent 协作群聊已就绪</p>
              <p className="text-xs text-muted-foreground">
                输入任务描述，可用 <code className="font-mono">@角色名</code> 指定对应 Agent 协同执行，点击下方成员可快速点名。
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {members.map((m) => (
                  <Button
                    key={m.id}
                    size="sm"
                    variant="outline"
                    onClick={() => setText((prev) => `${prev}@${m.name} `)}
                  >
                    <AtSign className="h-3.5 w-3.5 text-primary" />
                    {m.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            group.messages.map((msg) => {
              const isUser = msg.senderKind === "user";
              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
                >
                  {!isUser && (
                    <SessionAvatar
                      label={msg.senderName}
                      color={msg.avatarColor}
                      size="sm"
                      className="mt-0.5"
                    />
                  )}
                  <div
                    className={`max-w-[82%] space-y-1.5 rounded-2xl px-4 py-2.5 text-sm ${
                      isUser
                        ? "bg-primary text-primary-foreground rounded-tr-sm"
                        : "border border-border bg-surface text-foreground"
                    }`}
                  >
                    {!isUser && (
                      <div className="flex items-center justify-between gap-3 text-[11px]">
                        <span className="font-semibold text-foreground">
                          @{msg.senderName}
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
                    <div className={isUser ? "whitespace-pre-wrap" : "vibe-prose"}>
                      {isUser ? (
                        msg.content
                      ) : (
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.content}
                        </ReactMarkdown>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </ScrollArea>

      <div className="border-t border-border p-4">
        <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-surface p-2.5 space-y-2">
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
            placeholder="输入协作指令，可使用 @成员名 同时调度多名 Agent…"
            className="border-0 bg-transparent px-1.5 py-1 text-sm shadow-none focus-visible:shadow-none"
          />
          <div className="flex items-center justify-between px-1">
            <div className="flex flex-wrap items-center gap-1">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setText((prev) => `${prev}@${m.name} `)}
                  className="rounded-md border border-border bg-background-subtle px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  @{m.name}
                </button>
              ))}
            </div>
            <Button size="sm" disabled={!text.trim() || sending} onClick={() => void submit()}>
              <ArrowUp className="h-3.5 w-3.5" />
              发送群聊
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
