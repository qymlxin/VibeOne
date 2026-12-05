import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Crown,
  FolderOpen,
  Loader2,
  MessageSquare,
  RefreshCw,
  Shield,
  Sparkles,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { Textarea } from "@/components/ui/textarea";
import { AVATAR_COLORS, AVATAR_SHAPES } from "@/lib/appearance";
import type {
  AgentProfile,
  ProbeResult,
  Project,
  SpaceAgent,
  SpaceGroup,
  Workspace,
} from "@/lib/types";

export type CreateSessionKind = "direct" | "agent" | "team";

interface CreateSessionDialogProps {
  open: boolean;
  initialKind?: CreateSessionKind;
  initialProjectId?: string | null;
  initialJoinTeamId?: string | null;
  projects: Project[];
  workspaces: Workspace[];
  profiles: AgentProfile[];
  defaultProfileId: string;
  spaceAgents: SpaceAgent[];
  spaceGroups: SpaceGroup[];
  onClose: () => void;
  onChooseFolder?: () => Promise<string | null>;
  onProbeProfile?: (profile: AgentProfile) => Promise<ProbeResult>;
  onCreateDirect: (body: {
    workspacePath: string;
    projectId?: string;
    profileId?: string;
    model?: string;
    title?: string;
  }) => Promise<void>;
  onCreateAgent: (body: {
    projectId: string;
    name: string;
    role: string;
    avatarColor: string;
    avatarShape: string;
    profileId: string;
    model?: string;
    systemPrompt: string;
    joinTeamId?: string;
  }) => Promise<void>;
  onCreateTeam: (body: {
    projectId: string;
    name: string;
    memberAgentIds: string[];
    profileId?: string;
    model?: string;
  }) => Promise<void>;
}

/** 按引擎档案类型生成默认推荐模型候选列表（避免离线时下拉为空） */
function suggestedModelsForProfile(profile: AgentProfile | undefined): string[] {
  const list: string[] = [];
  const push = (m?: string) => {
    const t = m?.trim();
    if (t && !list.includes(t)) list.push(t);
  };
  push(profile?.modelName);
  const hint = `${profile?.id ?? ""} ${profile?.name ?? ""} ${profile?.acpCommand ?? ""} ${profile?.baseUrl ?? ""}`.toLowerCase();
  if (hint.includes("codex")) {
    ["gpt-5.3-codex", "gpt-5.2-codex", "o3", "gpt-5"].forEach(push);
  } else if (hint.includes("claude") || hint.includes("anthropic")) {
    ["claude-sonnet-4-5", "claude-opus-4-1", "claude-3-7-sonnet"].forEach(push);
  } else if (hint.includes("deepseek")) {
    ["deepseek-chat", "deepseek-reasoner"].forEach(push);
  } else if (hint.includes("gemini")) {
    ["gemini-2.5-pro", "gemini-2.5-flash"].forEach(push);
  } else if (hint.includes("ollama") || hint.includes("11434")) {
    ["qwen2.5-coder:32b", "deepseek-r1:14b", "llama3.3"].forEach(push);
  } else {
    ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "o4-mini"].forEach(push);
  }
  return list;
}

const KIND_ITEMS: Array<{
  id: CreateSessionKind;
  label: string;
  desc: string;
  icon: typeof MessageSquare;
}> = [
  {
    id: "direct",
    label: "普通单聊",
    desc: "自由闲聊问答，后续可随时升级为 Agent",
    icon: MessageSquare,
  },
  {
    id: "agent",
    label: "预设 Agent",
    desc: "带角色预设与动态头像，可加入 Agent Team",
    icon: Sparkles,
  },
  {
    id: "team",
    label: "Agent Team",
    desc: "自动配备不可删除的 Master 指挥官协同",
    icon: Users,
  },
];

/**
 * 统一新建会话小窗：
 * - 第一步选择会话类型（普通单聊 / 预设 Agent / Agent Team）；
 * - 第二步选择归属项目、引擎配置档案与默认模型（支持实时探测与自定义输入）；
 * - 按类型展开对应参数，统一承接侧边栏 `+`、`⌘N`、首页与群专属空间的新建入口。
 */
export function CreateSessionDialog({
  open,
  initialKind = "direct",
  initialProjectId,
  initialJoinTeamId,
  projects,
  workspaces,
  profiles,
  defaultProfileId,
  spaceAgents,
  spaceGroups,
  onClose,
  onChooseFolder,
  onProbeProfile,
  onCreateDirect,
  onCreateAgent,
  onCreateTeam,
}: CreateSessionDialogProps) {
  const [kind, setKind] = useState<CreateSessionKind>(initialKind);
  const [projectId, setProjectId] = useState<string>("");
  const [customWorkspace, setCustomWorkspace] = useState<string>("");
  const [profileId, setProfileId] = useState<string>(defaultProfileId);
  const [model, setModel] = useState<string>("");
  const [customModelMode, setCustomModelMode] = useState(false);
  const [probedModels, setProbedModels] = useState<string[]>([]);
  const [probing, setProbing] = useState(false);
  const [probeNote, setProbeNote] = useState<string | null>(null);

  // 单聊字段
  const [directTitle, setDirectTitle] = useState("");

  // 预设 Agent 字段
  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [agentPrompt, setAgentPrompt] = useState("");
  const [avatarColor, setAvatarColor] = useState<string>(AVATAR_COLORS[0]);
  const [avatarShape, setAvatarShape] = useState<string>("hexagon");
  const [joinTeamId, setJoinTeamId] = useState<string>("");

  // Agent Team 字段
  const [teamName, setTeamName] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 弹窗打开时重置表单并应用初始预设
  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    const resolvedProj =
      (initialProjectId && projects.some((p) => p.id === initialProjectId)
        ? initialProjectId
        : projects[0]?.id) ?? "";
    setProjectId(resolvedProj);
    const projPath = projects.find((p) => p.id === resolvedProj)?.paths[0];
    setCustomWorkspace(projPath ?? workspaces[0]?.path ?? "");

    const resolvedProf =
      profiles.find((p) => p.id === defaultProfileId)?.id ??
      profiles[0]?.id ??
      defaultProfileId;
    setProfileId(resolvedProf);
    const profObj = profiles.find((p) => p.id === resolvedProf);
    setModel(profObj?.modelName?.trim() || "");
    setCustomModelMode(false);
    setProbedModels([]);
    setProbeNote(null);

    setDirectTitle("");
    setAgentName("");
    setAgentRole("");
    setAgentPrompt("");
    setAvatarColor(AVATAR_COLORS[0]);
    setAvatarShape("hexagon");
    setJoinTeamId(initialJoinTeamId ?? "");
    setTeamName("");
    setSelectedMemberIds([]);
    setError(null);
  }, [
    open,
    initialKind,
    initialProjectId,
    initialJoinTeamId,
    projects,
    workspaces,
    profiles,
    defaultProfileId,
  ]);

  const currentProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId]
  );

  const currentProfile = useMemo(
    () => profiles.find((p) => p.id === profileId) ?? profiles[0],
    [profiles, profileId]
  );

  const modelCandidates = useMemo(() => {
    const merged: string[] = [];
    for (const m of [...probedModels, ...suggestedModelsForProfile(currentProfile)]) {
      if (m && !merged.includes(m)) merged.push(m);
    }
    return merged;
  }, [probedModels, currentProfile]);

  const projectNormalAgents = useMemo(
    () =>
      spaceAgents.filter(
        (a) => a.projectId === projectId && !a.isMaster
      ),
    [spaceAgents, projectId]
  );

  const projectTeams = useMemo(
    () => spaceGroups.filter((g) => g.projectId === projectId),
    [spaceGroups, projectId]
  );

  const handleProfileChange = (nextId: string) => {
    setProfileId(nextId);
    setProbedModels([]);
    setProbeNote(null);
    const prof = profiles.find((p) => p.id === nextId);
    setModel(prof?.modelName?.trim() || "");
    setCustomModelMode(false);
  };

  const handleProjectChange = (nextProjId: string) => {
    setProjectId(nextProjId);
    const proj = projects.find((p) => p.id === nextProjId);
    if (proj?.paths[0]) {
      setCustomWorkspace(proj.paths[0]);
    }
    setSelectedMemberIds([]);
    setJoinTeamId("");
  };

  const handleProbeModels = async () => {
    if (!currentProfile || !onProbeProfile || probing) return;
    setProbing(true);
    setProbeNote(null);
    try {
      const res = await onProbeProfile(currentProfile);
      if (res.models && res.models.length > 0) {
        setProbedModels(res.models);
        if (!model.trim()) {
          setModel(res.models[0]);
        }
        setProbeNote(`已获取 ${res.models.length} 个可用模型`);
      } else {
        setProbeNote(res.summary || "该引擎使用内置默认模型");
      }
    } catch (e) {
      setProbeNote(e instanceof Error ? e.message : "探测失败");
    } finally {
      setProbing(false);
    }
  };

  const toggleMember = (id: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const workspacePath = currentProject?.paths[0] ?? customWorkspace.trim();
    const resolvedModel = model.trim() || undefined;

    if (kind === "direct") {
      if (!workspacePath) {
        setError("请先选择一个项目或工作区目录");
        return;
      }
      setSubmitting(true);
      try {
        await onCreateDirect({
          workspacePath,
          projectId: currentProject?.id,
          profileId: currentProfile?.id,
          model: resolvedModel,
          title: directTitle.trim() || undefined,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!currentProject) {
      setError("创建 Agent 或 Agent Team 前请先创建一个项目");
      return;
    }

    if (kind === "agent") {
      if (!agentName.trim()) {
        setError("请输入 Agent 名称");
        return;
      }
      if (!agentRole.trim()) {
        setError("请输入 Agent 的职责或角色预设");
        return;
      }
      setSubmitting(true);
      try {
        await onCreateAgent({
          projectId: currentProject.id,
          name: agentName.trim(),
          role: agentRole.trim(),
          avatarColor,
          avatarShape,
          profileId: currentProfile?.id ?? defaultProfileId,
          model: resolvedModel,
          systemPrompt:
            agentPrompt.trim() ||
            `你是团队中的【${agentName.trim()}】，专注于：${agentRole.trim()}。`,
          joinTeamId: joinTeamId || undefined,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!teamName.trim()) {
      setError("请输入 Agent Team 名称");
      return;
    }
    setSubmitting(true);
    try {
      await onCreateTeam({
        projectId: currentProject.id,
        name: teamName.trim(),
        memberAgentIds: selectedMemberIds,
        profileId: currentProfile?.id,
        model: resolvedModel,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !submitting && onClose()}>
      <DialogContent className="max-w-[540px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px]">
            <Sparkles className="h-4 w-4 text-primary" />
            新建会话
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* 第一步：选择创建类型 */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">
              选择会话类型
            </div>
            <div className="grid grid-cols-3 gap-2">
              {KIND_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = kind === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setKind(item.id);
                      setError(null);
                    }}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-primary ${
                      active
                        ? "border-primary bg-primary/8 shadow-xs"
                        : "border-border bg-surface hover:bg-accent/60"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${
                          active
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-primary" />}
                    </div>
                    <div className="text-[12px] font-semibold text-foreground">
                      {item.label}
                    </div>
                    <div className="text-[10px] leading-snug text-muted-foreground line-clamp-2">
                      {item.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 第二步：归属项目 / 工作区 + 引擎档案 + 默认模型 */}
          <div className="rounded-xl border border-border/80 bg-muted/25 p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  归属项目
                </label>
                {projects.length > 0 ? (
                  <select
                    value={projectId}
                    onChange={(e) => handleProjectChange(e.target.value)}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex gap-1.5">
                    <Input
                      value={customWorkspace}
                      onChange={(e) => setCustomWorkspace(e.target.value)}
                      placeholder="/path/to/workspace"
                      className="h-8 text-xs font-mono"
                    />
                    {onChooseFolder && (
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-8 w-8 shrink-0"
                        onClick={async () => {
                          const picked = await onChooseFolder();
                          if (picked) setCustomWorkspace(picked);
                        }}
                        title="选择本地目录"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  引擎配置档案
                </label>
                <select
                  value={profileId}
                  onChange={(e) => handleProfileChange(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 默认模型选择 */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-muted-foreground">
                  默认模型
                </label>
                <div className="flex items-center gap-2">
                  {onProbeProfile && currentProfile && (
                    <button
                      type="button"
                      onClick={() => void handleProbeModels()}
                      disabled={probing}
                      className="inline-flex items-center gap-1 text-[10.5px] text-primary hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`h-2.5 w-2.5 ${probing ? "animate-spin" : ""}`}
                      />
                      {probing ? "探测中…" : "拉取模型"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCustomModelMode((v) => !v)}
                    className="text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {customModelMode ? "改用下拉选择" : "手动输入模型"}
                  </button>
                </div>
              </div>

              {customModelMode ? (
                <Input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={
                    currentProfile?.modelName
                      ? `留空使用档案默认：${currentProfile.modelName}`
                      : "输入模型 ID，例如 gpt-5.3-codex / claude-sonnet-4-5"
                  }
                  className="h-8 text-xs font-mono bg-background"
                />
              ) : (
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">
                    跟随档案默认
                    {currentProfile?.modelName
                      ? ` (${currentProfile.modelName})`
                      : " (由引擎自动选择)"}
                  </option>
                  {modelCandidates.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}

              {probeNote && (
                <div className="text-[10.5px] text-muted-foreground">
                  {probeNote}
                </div>
              )}
            </div>
          </div>

          {/* 第三步：按所选类型展示专属配置 */}
          {kind === "direct" && (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  会话标题（可选）
                </label>
                <Input
                  value={directTitle}
                  onChange={(e) => setDirectTitle(e.target.value)}
                  placeholder="留空将在发送首条消息后自动生成标题"
                  className="h-8 text-xs"
                />
              </div>
              <p className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                普通单聊用于自由闲聊与临时任务，不绑定角色预设，无法直接加入 Agent Team；后续可随时在对话顶栏点击
                <strong className="text-foreground">「设为 Agent」</strong>
                一键升级并保留全部历史记录。
              </p>
            </div>
          )}

          {kind === "agent" && (
            <div className="space-y-3">
              {/* 动态拟人头像实时预览 */}
              <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-muted/30 px-3 py-2.5">
                <SessionAvatar
                  label={agentName || "Agent"}
                  color={avatarColor}
                  shape={avatarShape}
                  size="lg"
                  animated
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold">
                    @{agentName.trim() || "未命名 Agent"}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {agentRole.trim() || "设置职责与预设后，可独立对话或加入任意 Agent Team"}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Agent 名称（必填）
                  </label>
                  <Input
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    placeholder="例如：架构师 / 前端专家"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    加入 Agent Team（可选）
                  </label>
                  <select
                    value={joinTeamId}
                    onChange={(e) => setJoinTeamId(e.target.value)}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                  >
                    <option value="">暂不加入（独立 Agent）</option>
                    {projectTeams.map((g) => (
                      <option key={g.id} value={g.id}>
                        加入「{g.name}」专属空间
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  职责 / 角色预设（必填）
                </label>
                <Input
                  value={agentRole}
                  onChange={(e) => setAgentRole(e.target.value)}
                  placeholder="例如：负责技术方案拆解、代码审查与性能优化"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  系统预设提示词（可选）
                </label>
                <Textarea
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  placeholder="留空将根据名称与职责自动生成预设提示词"
                  className="min-h-[60px] text-xs"
                />
              </div>

              {/* 配色与动态拟人形态 */}
              <div className="grid grid-cols-2 gap-3 pt-0.5">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    头像配色
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {AVATAR_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`配色 ${c}`}
                        onClick={() => setAvatarColor(c)}
                        className={`h-5 w-5 rounded-full transition-transform cursor-pointer ${
                          avatarColor === c
                            ? "ring-2 ring-foreground ring-offset-2 ring-offset-background scale-105"
                            : "hover:scale-105"
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    拟人形态
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {AVATAR_SHAPES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        title={s.label}
                        onClick={() => setAvatarShape(s.id)}
                        className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                          avatarShape === s.id
                            ? "border-primary bg-primary/10"
                            : "border-transparent hover:bg-accent"
                        }`}
                      >
                        <SessionAvatar
                          label={s.label}
                          color={avatarColor}
                          shape={s.id}
                          size="xs"
                          animated={false}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {kind === "team" && (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Agent Team 名称（必填）
                </label>
                <Input
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="例如：核心研发 Team / 发版评审小组"
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                <Crown className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  创建后将自动配备默认 <strong className="font-semibold">Master 总控指挥官</strong>（受系统保护，不可删除）及该群专属的 Agent 空间，Master 将采用上方所选档案与默认模型。
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-muted-foreground">
                    勾选初始成员 Agent（仅显示已设预设的 Agent）
                  </span>
                  <span className="text-muted-foreground">
                    已选 {selectedMemberIds.length} 名
                  </span>
                </div>
                {projectNormalAgents.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-[11px] text-muted-foreground">
                    当前项目暂无其他预设 Agent。可直接创建仅含 Master 的 Team，进入群内专属 Agent 空间后随时补充成员。
                  </div>
                ) : (
                  <div className="grid max-h-[150px] grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                    {projectNormalAgents.map((a) => {
                      const checked = selectedMemberIds.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleMember(a.id)}
                          className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            checked
                              ? "border-primary bg-primary/10"
                              : "border-border bg-surface hover:bg-accent"
                          }`}
                        >
                          <SessionAvatar
                            label={a.name}
                            color={a.avatarColor}
                            shape={a.avatarShape}
                            size="xs"
                            animated={false}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11.5px] font-medium">
                              @{a.name}
                            </div>
                            <div className="truncate text-[10px] text-muted-foreground">
                              {a.role}
                            </div>
                          </div>
                          {checked && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {kind === "direct"
                ? "创建单聊"
                : kind === "agent"
                  ? joinTeamId
                    ? "创建并加入 Team"
                    : "创建 Agent"
                  : "创建 Agent Team"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
