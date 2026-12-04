import { useState } from "react";
import {
  ArrowUpRight,
  Bot,
  FolderOpen,
  MessageSquarePlus,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { Textarea } from "@/components/ui/textarea";
import { AVATAR_COLORS, AVATAR_SHAPES } from "@/lib/appearance";
import type {
  AgentProfile,
  Project,
  SpaceAgent,
  SpaceGroup,
} from "@/lib/types";

interface SpaceOverviewProps {
  project: Project | null;
  agents: SpaceAgent[];
  groups: SpaceGroup[];
  profiles: AgentProfile[];
  onSaveAgent: (body: {
    id?: string;
    projectId: string;
    name: string;
    role: string;
    avatarColor: string;
    avatarShape: string;
    profileId: string;
    systemPrompt: string;
  }) => Promise<void>;
  onDeleteAgent: (id: string) => Promise<void>;
  onCreateGroup: (body: {
    projectId: string;
    name: string;
    memberAgentIds: string[];
  }) => Promise<void>;
  onApplyPreset: (projectId: string, presetId: string) => Promise<void>;
  onOpenSession: (sessionId: string) => void;
  onOpenGroup: (groupId: string) => void;
  onNewSession: () => void;
  onNewProject: () => void;
}

export function SpaceOverview({
  project,
  agents,
  groups,
  profiles,
  onSaveAgent,
  onDeleteAgent,
  onCreateGroup,
  onApplyPreset,
  onOpenSession,
  onOpenGroup,
  onNewSession,
  onNewProject,
}: SpaceOverviewProps) {
  const [agentModal, setAgentModal] = useState(false);
  const [groupModal, setGroupModal] = useState(false);

  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentColor, setAgentColor] = useState(AVATAR_COLORS[0]);
  const [agentShape, setAgentShape] = useState("hex");
  const [agentProfile, setAgentProfile] = useState(profiles[0]?.id ?? "builtin-react");

  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (!project) {
    return (
      <main className="flex flex-1 items-center justify-center bg-background p-8">
        <div className="max-w-md text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
            <FolderOpen className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold">尚未创建工程项目</h2>
          <p className="text-xs text-muted-foreground leading-relaxed">
            创建一个项目并绑定本地代码目录，即可开启多 Agent 协作空间与会话记忆。
          </p>
          <Button onClick={onNewProject}>新建工程项目</Button>
        </div>
      </main>
    );
  }

  const projectAgents = agents.filter((a) => a.projectId === project.id);
  const projectGroups = groups.filter((g) => g.projectId === project.id);

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-background">
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-border px-6">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold text-white"
            style={{ backgroundColor: project.color || "#2563eb" }}
          >
            {project.name.slice(0, 1).toUpperCase()}
          </span>
          <h1 className="text-sm font-semibold truncate">{project.name} · 项目空间</h1>
          <Badge variant="secondary" className="hidden sm:inline-flex font-mono">
            {project.paths.length} 个目录
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setAgentModal(true)}>
            <Bot className="h-3.5 w-3.5" />
            添加 Agent
          </Button>
          <Button size="sm" variant="outline" onClick={() => setGroupModal(true)}>
            <Users className="h-3.5 w-3.5" />
            新建群聊
          </Button>
          <Button size="sm" onClick={onNewSession}>
            <MessageSquarePlus className="h-3.5 w-3.5" />
            新建对话
          </Button>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-4xl p-6 space-y-8">
          {/* 团队协作预设 */}
          <section className="rounded-2xl border border-border bg-surface p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Sparkles className="h-4 w-4 text-primary" />
                  多 Agent 协作模板
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  一键组建带职责分工与独立记忆的空间 Agent 团队，并在群聊中使用 @名称 协同工作。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onApplyPreset(project.id, "dev-qa-pair");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  导入「研发 + 测试」双人组
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onApplyPreset(project.id, "fullstack-squad");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  导入「架构 + 全栈 + 审查」三人组
                </Button>
              </div>
            </div>
          </section>

          {/* 空间 Agent 列表 */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                空间 Agent 角色 ({projectAgents.length})
              </h2>
            </div>

            {projectAgents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                暂无空间 Agent，点击右上角「添加 Agent」或直接套用上方协同模板。
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {projectAgents.map((agent) => (
                  <div
                    key={agent.id}
                    className="flex flex-col justify-between rounded-xl border border-border bg-surface p-4 space-y-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <SessionAvatar
                            label={agent.name}
                            color={agent.avatarColor}
                            shape={agent.avatarShape}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold">
                              @{agent.name}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {agent.profileId}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`移除 ${agent.name}`}
                          onClick={() => void onDeleteAgent(agent.id)}
                          className="rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                        {agent.role}
                      </p>
                    </div>

                    {agent.sessionId && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full justify-between"
                        onClick={() => onOpenSession(agent.sessionId!)}
                      >
                        <span>进入专属对话</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 协作群聊列表 */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">
              多 Agent 协作群聊 ({projectGroups.length})
            </h2>
            {projectGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                暂无协作群聊，可将多位空间 Agent 拉入群组联合讨论或编码。
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {projectGroups.map((group) => (
                  <div
                    key={group.id}
                    className="flex items-center justify-between rounded-xl border border-border bg-surface p-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{group.name}</div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {group.memberAgentIds.length} 名 Agent · {group.messages.length} 条记录
                      </div>
                    </div>
                    <Button size="sm" onClick={() => onOpenGroup(group.id)}>
                      进入群聊
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      {/* 新建空间 Agent 弹窗 */}
      <Dialog open={agentModal} onOpenChange={setAgentModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>添加空间 Agent</DialogTitle>
          </DialogHeader>
          <form
            className="p-5 space-y-3.5"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!agentName.trim()) return;
              await onSaveAgent({
                projectId: project.id,
                name: agentName.trim(),
                role: agentRole.trim() || "项目研发协作者",
                avatarColor: agentColor,
                avatarShape: agentShape,
                profileId: agentProfile,
                systemPrompt: agentPrompt.trim(),
              });
              setAgentName("");
              setAgentRole("");
              setAgentPrompt("");
              setAgentModal(false);
            }}
          >
            <div className="space-y-1">
              <label className="text-xs font-medium">角色名称（支持 @点名）</label>
              <Input
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="例如：架构师"
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">职责简介</label>
              <Input
                value={agentRole}
                onChange={(e) => setAgentRole(e.target.value)}
                placeholder="例如：负责架构评审与模块拆分"
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">绑定运行档案</label>
              <select
                value={agentProfile}
                onChange={(e) => setAgentProfile(e.target.value)}
                className="flex h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">头像色彩</label>
                <div className="flex gap-1.5">
                  {AVATAR_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAgentColor(c)}
                      className={`h-5 w-5 rounded-full cursor-pointer ${
                        agentColor === c ? "ring-2 ring-ring ring-offset-1" : ""
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">头像形状</label>
                <div className="flex gap-1">
                  {AVATAR_SHAPES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setAgentShape(s.id)}
                      className={`rounded px-2 py-0.5 text-[11px] border cursor-pointer ${
                        agentShape === s.id
                          ? "border-primary bg-accent text-accent-foreground"
                          : "border-border"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">系统提示词（可选）</label>
              <Textarea
                rows={3}
                value={agentPrompt}
                onChange={(e) => setAgentPrompt(e.target.value)}
                placeholder="设定该角色的行为准则与输出风格…"
                className="text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setAgentModal(false)}>
                取消
              </Button>
              <Button type="submit" size="sm">
                保存 Agent
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* 新建多 Agent 群聊弹窗 */}
      <Dialog open={groupModal} onOpenChange={setGroupModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>新建多 Agent 协作群聊</DialogTitle>
          </DialogHeader>
          <form
            className="p-5 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!groupName.trim()) return;
              await onCreateGroup({
                projectId: project.id,
                name: groupName.trim(),
                memberAgentIds: groupMembers,
              });
              setGroupName("");
              setGroupMembers([]);
              setGroupModal(false);
            }}
          >
            <div className="space-y-1">
              <label className="text-xs font-medium">群聊名称</label>
              <Input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="例如：代码重构讨论组"
                className="text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">选择群成员 Agent</label>
              {projectAgents.length === 0 ? (
                <div className="text-xs text-muted-foreground">请先添加空间 Agent</div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {projectAgents.map((a) => {
                    const checked = groupMembers.includes(a.id);
                    return (
                      <label
                        key={a.id}
                        className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setGroupMembers((prev) => [...prev, a.id]);
                            } else {
                              setGroupMembers((prev) => prev.filter((id) => id !== a.id));
                            }
                          }}
                        />
                        <SessionAvatar
                          label={a.name}
                          color={a.avatarColor}
                          shape={a.avatarShape}
                          size="xs"
                        />
                        <span className="font-medium">@{a.name}</span>
                        <span className="truncate text-muted-foreground">{a.role}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setGroupModal(false)}>
                取消
              </Button>
              <Button type="submit" size="sm">
                <Plus className="h-3.5 w-3.5" />
                创建群聊
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
