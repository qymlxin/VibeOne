import { useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Crown,
  FolderOpen,
  Layers,
  MessageSquarePlus,
  Plus,
  Shield,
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
  onEnterTeamSpace?: (groupId: string) => void;
  onEnterProjectSpace?: (projectId: string) => void;
  onNewSession: (kind?: "direct" | "agent" | "team") => void;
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
  onEnterTeamSpace,
  onEnterProjectSpace,
  onNewSession,
  onNewProject,
}: SpaceOverviewProps) {
  const [agentModal, setAgentModal] = useState(false);
  const [groupModal, setGroupModal] = useState(false);

  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentColor, setAgentColor] = useState(AVATAR_COLORS[0]);
  const [agentShape, setAgentShape] = useState("hexagon");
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

  const projectAgents = agents
    .filter((a) => a.projectId === project.id)
    .sort((a, b) => Number(Boolean(b.isMaster)) - Number(Boolean(a.isMaster)));
  const projectMaster =
    projectAgents.find((a) => a.isMaster && !a.teamId) ?? null;
  const selectableTeamAgents = projectAgents.filter((a) => !a.isMaster);
  const projectGroups = groups.filter((g) => g.projectId === project.id);

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-background">
      <header className="flex h-[42px] shrink-0 items-center justify-between border-b border-border px-5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-bold text-white"
            style={{ backgroundColor: project.color || "#3564f5" }}
          >
            {project.name.slice(0, 1).toUpperCase()}
          </span>
          <h1 className="text-[13px] font-semibold truncate">{project.name} · 协作空间</h1>
          <Badge variant="secondary" className="hidden sm:inline-flex font-mono text-[10.5px]">
            {project.paths.length} 个目录
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          {onEnterProjectSpace && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => onEnterProjectSpace(project.id)}
              title="在左侧栏切换到本项目专属 Agent 空间"
            >
              <Layers className="h-3.5 w-3.5 text-primary" />
              专属空间
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onNewSession("agent")}>
            <Bot className="h-3.5 w-3.5" />
            新建 Agent
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onNewSession("team")}>
            <Users className="h-3.5 w-3.5" />
            新建 Agent Team
          </Button>
          <Button size="sm" className="h-7 text-xs" onClick={() => onNewSession("direct")}>
            <MessageSquarePlus className="h-3.5 w-3.5" />
            新建会话
          </Button>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-4xl p-5 space-y-6">
          {/* 项目默认受保护 Master 总控指挥官置顶卡 */}
          {projectMaster && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <SessionAvatar
                  label={projectMaster.name}
                  color={projectMaster.avatarColor}
                  shape={projectMaster.avatarShape}
                  size="md"
                  isMaster
                  animated
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-semibold text-foreground">
                      Master · 项目默认总控指挥官
                    </span>
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                      <Shield className="h-2.5 w-2.5" />
                      不可删除
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {projectMaster.role}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {projectMaster.sessionId && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs border-amber-500/40 bg-background/80 hover:bg-amber-500/10"
                    onClick={() => onOpenSession(projectMaster.sessionId!)}
                  >
                    <Crown className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                    进入 Master 会话
                  </Button>
                )}
              </div>
            </section>
          )}
          {/* Agent Team 协作预设 */}
          <section className="rounded-xl border border-border bg-surface p-4 shadow-[var(--card-shadow)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-[13px] font-semibold">
                  <Sparkles className="h-4 w-4 text-primary" />
                  Agent Team 协作模板
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  一键组建带默认 <strong className="text-foreground">Master 指挥官</strong>（不可删除）与分工预设的 Agent Team；普通单聊也可在对话顶部点击「设为 Agent」升级后加入。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 text-xs"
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
                  导入「研发 + 测试」Team
                </Button>
                <Button
                  size="sm"
                  className="h-7 text-xs"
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
                  导入「架构 + 全栈 + 审查」Team
                </Button>
              </div>
            </div>
          </section>

          {/* Agent Team 列表（置顶展示核心团队能力） */}
          <section className="space-y-2.5">
            <h2 className="text-[13px] font-semibold">
              Agent Team ({projectGroups.length})
            </h2>
            {projectGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                暂无 Agent Team。创建后将自动配备不可删除的 Master 总控指挥官，并可拉入具备预设的 Agent 协同执行。
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {projectGroups.map((group) => {
                  const teamMembers = projectAgents.filter((a) =>
                    group.memberAgentIds.includes(a.id)
                  );
                  return (
                    <div
                      key={group.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface p-3.5 shadow-[var(--card-shadow)]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-semibold truncate">{group.name}</span>
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/12 px-1.5 py-0.2 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                              <Crown className="h-2.5 w-2.5" />
                              Master
                            </span>
                          </div>
                          <div className="mt-1 truncate text-[11px] text-muted-foreground">
                            {teamMembers.length} 名成员（含 Master）· {group.messages.length} 条记录
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {onEnterTeamSpace && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              onClick={() => onEnterTeamSpace(group.id)}
                              title="进入该群专属 Agent 空间（侧栏 + 群聊）"
                            >
                              <Layers className="h-3 w-3 text-primary" />
                              群空间
                            </Button>
                          )}
                          <Button size="sm" className="h-7 text-xs" onClick={() => onOpenGroup(group.id)}>
                            进入 Team
                          </Button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 overflow-hidden">
                        {teamMembers.slice(0, 6).map((m) => (
                          <SessionAvatar
                            key={m.id}
                            label={m.name}
                            color={m.avatarColor}
                            shape={m.avatarShape}
                            size="xs"
                            isMaster={m.isMaster}
                            animated
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 带预设的 Agent 列表（动态拟人头像 + Master 保护标识） */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold">
                预设 Agent ({projectAgents.length})
              </h2>
            </div>

            {projectAgents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                暂无预设 Agent，点击右上角「新建 Agent」、套用协作模板，或在任意单聊顶部点击「设为 Agent」升级。
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {projectAgents.map((agent) => (
                  <div
                    key={agent.id}
                    className="group flex flex-col justify-between rounded-xl border border-border bg-surface p-3.5 shadow-[var(--card-shadow)] space-y-2.5"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <SessionAvatar
                            label={agent.name}
                            color={agent.avatarColor}
                            shape={agent.avatarShape}
                            size="md"
                            isMaster={agent.isMaster}
                            animated
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold">
                              @{agent.name}
                            </div>
                            <div className="truncate text-[10.5px] text-muted-foreground font-mono">
                              {agent.profileId}
                            </div>
                          </div>
                        </div>
                        {agent.isMaster ? (
                          <span
                            title="Master 是 Agent Team 的默认总控指挥官，受系统保护不可删除"
                            className="inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400 bg-amber-500/12 shrink-0"
                          >
                            <Shield className="h-3 w-3 shrink-0" />
                            总控
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`移除 ${agent.name}`}
                            onClick={() => void onDeleteAgent(agent.id)}
                            className="rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                        {agent.role}
                      </p>
                    </div>

                    {agent.sessionId && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 w-full justify-between text-xs"
                        onClick={() => onOpenSession(agent.sessionId!)}
                      >
                        <span>{agent.isMaster ? "进入 Master 会话" : "进入专属对话"}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Button>
                    )}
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
                <label className="text-xs font-medium">拟人形态</label>
                <div className="flex flex-wrap gap-1">
                  {AVATAR_SHAPES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setAgentShape(s.id)}
                      title={s.label}
                      className={`rounded-md p-1 border cursor-pointer ${
                        agentShape === s.id
                          ? "border-primary bg-[var(--selected)]"
                          : "border-border hover:bg-accent"
                      }`}
                    >
                      <SessionAvatar
                        label={s.label}
                        color={agentColor}
                        shape={s.id}
                        size="xs"
                        animated={false}
                      />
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

      {/* 新建 Agent Team 弹窗（自动配备不可删除 Master，仅支持选择具备预设的 Agent） */}
      <Dialog open={groupModal} onOpenChange={setGroupModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>新建 Agent Team</DialogTitle>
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
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-[11.5px] text-foreground/90 flex items-start gap-2">
              <Crown className="mt-0.5 h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                创建 Agent Team 将自动配备一名受保护、不可删除的 <strong>Master 总控指挥官</strong> 负责统筹拆解与调度。
              </span>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Agent Team 名称</label>
              <Input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="例如：核心重构 Team"
                className="text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">选择加入的预设 Agent（普通单聊需先转为 Agent）</label>
              {selectableTeamAgents.length === 0 ? (
                <div className="text-xs text-muted-foreground">
                  暂无普通预设 Agent（可直接先创建带 Master 的 Team，后续随时添加成员或把单聊设为 Agent 后拉入）。
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {selectableTeamAgents.map((a) => {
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
                          animated={false}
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
                创建 Agent Team
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
