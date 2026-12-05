import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Cpu,
  FolderOpen,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
} from "lucide-react";
import { AvatarPicker } from "@/components/ui/avatar-picker";
import { Choice } from "@/components/ui/choice";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { AVATAR_COLORS } from "@/lib/appearance";
import { modelsForProfile } from "@/lib/models";
import { cn } from "@/lib/utils";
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
    ownerAgentId?: string;
    profileId?: string;
    model?: string;
  }) => Promise<void>;
}

const SEGMENTS: Array<{
  id: CreateSessionKind;
  label: string;
  icon: typeof MessageSquare;
}> = [
  { id: "direct", label: "单聊", icon: MessageSquare },
  { id: "agent", label: "预设 Agent", icon: Sparkles },
  { id: "team", label: "Agent Team", icon: Users },
];

/**
 * 1:1 复刻原版 Editorial Cobalt 极简高定「新建会话」小窗：
 * - 顶部精致分段切换（单聊 / 预设 Agent / Agent Team）；
 * - 行式表单 + 1px 极细分隔线 + 全自定义 Choice 下拉（零原生 select）；
 * - 左侧 52px 拟人头像 + 颜色/形状 Tab 切换；
 * - 底部左侧轻巧状态提示 + 右侧高对比主操作按钮。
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
  const [showAdvanced, setShowAdvanced] = useState(false);

  // 单聊字段
  const [directTitle, setDirectTitle] = useState("");

  // 预设 Agent 字段
  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [agentPrompt, setAgentPrompt] = useState("");
  const [avatarColor, setAvatarColor] = useState<string>(AVATAR_COLORS[0]);
  const [avatarShape, setAvatarShape] = useState<string>("hexagon");
  const [joinTeamId, setJoinTeamId] = useState<string>("");

  // Agent 群组字段
  const [teamName, setTeamName] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [ownerAgentId, setOwnerAgentId] = useState<string>("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setShowAdvanced(false);

    setDirectTitle("");
    setAgentName("");
    setAgentRole("");
    setAgentPrompt("");
    setAvatarColor(AVATAR_COLORS[0]);
    setAvatarShape("hexagon");
    setJoinTeamId(initialJoinTeamId ?? "");
    setTeamName("");
    setSelectedMemberIds([]);
    setOwnerAgentId("");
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

  const modelCandidates = useMemo(
    () => modelsForProfile(currentProfile, probedModels),
    [probedModels, currentProfile]
  );

  const projectNormalAgents = useMemo(
    () => spaceAgents.filter((a) => a.projectId === projectId && !a.isMaster),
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
    if (proj?.paths[0]) setCustomWorkspace(proj.paths[0]);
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
        if (!model.trim()) setModel(res.models[0]);
        setProbeNote(`已探测 ${res.models.length} 个模型`);
      } else {
        setProbeNote(res.summary || "使用引擎默认模型");
      }
    } catch (e) {
      setProbeNote(e instanceof Error ? e.message : "探测失败");
    } finally {
      setProbing(false);
    }
  };

  const toggleMember = (id: string) => {
    setSelectedMemberIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((x) => x !== id)
        : [...prev, id];
      setOwnerAgentId((curr) =>
        next.includes(curr) ? curr : (next[0] ?? "")
      );
      return next;
    });
  };

  const canSubmit = useMemo(() => {
    if (submitting) return false;
    if (kind === "direct") {
      return Boolean(currentProject?.paths[0] || customWorkspace.trim());
    }
    if (!currentProject) return false;
    if (kind === "agent") {
      return Boolean(agentName.trim() && agentRole.trim());
    }
    return Boolean(teamName.trim());
  }, [
    submitting,
    kind,
    currentProject,
    customWorkspace,
    agentName,
    agentRole,
    teamName,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);

    const workspacePath = currentProject?.paths[0] ?? customWorkspace.trim();
    const resolvedModel = model.trim() || undefined;

    setSubmitting(true);
    try {
      if (kind === "direct") {
        await onCreateDirect({
          workspacePath,
          projectId: currentProject?.id,
          profileId: currentProfile?.id,
          model: resolvedModel,
          title: directTitle.trim() || undefined,
        });
      } else if (kind === "agent" && currentProject) {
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
      } else if (kind === "team" && currentProject) {
        await onCreateTeam({
          projectId: currentProject.id,
          name: teamName.trim(),
          memberAgentIds: selectedMemberIds,
          ownerAgentId: ownerAgentId || selectedMemberIds[0] || undefined,
          profileId: currentProfile?.id,
          model: resolvedModel,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const dialogTitle =
    kind === "direct"
      ? "新建对话"
      : kind === "agent"
        ? "新建 Agent"
        : "新建 Agent Team";

  const footerHint =
    kind === "direct"
      ? model
        ? `默认模型 ${model} 将在首轮连接时应用`
        : "自由闲聊模式，后续可随时在顶栏一键「设为 Agent」"
      : kind === "agent"
        ? joinTeamId
          ? "创建后将自动加入所选 Agent Team 专属空间"
          : "具备预设角色与动态图标，可随时加入任意 Agent Team"
        : "自动配备不可删除的 Master 总控指挥官";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !submitting && onClose()}>
      <DialogContent className="w-[min(92vw,500px)] p-0 gap-0">
        <DialogHeader className="px-5 pt-4 pb-2.5">
          <DialogTitle>{dialogTitle}</DialogTitle>
        </DialogHeader>

        {/* 极简分段类型切换（克制柔和，零厚重卡片堆砌） */}
        <div className="px-5 pb-3">
          <div className="grid grid-cols-3 gap-1 rounded-[10px] border border-border/80 bg-background/70 p-1">
            {SEGMENTS.map((seg) => {
              const Icon = seg.icon;
              const active = kind === seg.id;
              return (
                <button
                  key={seg.id}
                  type="button"
                  onClick={() => {
                    setKind(seg.id);
                    setError(null);
                  }}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-[7px] py-1.5 text-[12px] transition-all cursor-pointer",
                    active
                      ? "bg-surface text-foreground font-medium shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{seg.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-5">
            {/* 预设 Agent 专属：顶部拟人头像选择器（完全复刻原版 .new-avatar-setting） */}
            {kind === "agent" && (
              <div className="border-b border-border/70 pb-3.5 mb-1">
                <AvatarPicker
                  label={agentName || "Agent"}
                  color={avatarColor}
                  shape={avatarShape}
                  onColorChange={setAvatarColor}
                  onShapeChange={setAvatarShape}
                  title="成员图标"
                />
              </div>
            )}

            {/* 名称行（Agent / Team 置顶） */}
            {kind === "agent" && (
              <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-2.5">
                <label className="text-[12px] text-muted-foreground">名称</label>
                <input
                  autoFocus
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="例如：前端工程师 / 架构师"
                  className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
                />
              </div>
            )}

            {kind === "team" && (
              <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-2.5">
                <label className="text-[12px] text-muted-foreground">
                  团队名称
                </label>
                <input
                  autoFocus
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="例如：核心研发 Team / 页面改版协作"
                  className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
                />
              </div>
            )}

            {/* 所属项目行 */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-1.5">
              <label className="text-[12px] text-muted-foreground">项目</label>
              {projects.length > 0 ? (
                <Choice
                  label="所属项目"
                  value={projectId}
                  icon={FolderOpen}
                  options={projects.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: p.paths[0] ?? "未绑定目录",
                  }))}
                  onChange={handleProjectChange}
                />
              ) : (
                <div className="flex items-center gap-1.5 py-1">
                  <input
                    value={customWorkspace}
                    onChange={(e) => setCustomWorkspace(e.target.value)}
                    placeholder="选择或输入本地工作区目录路径"
                    className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] text-foreground outline-none focus:border-muted-foreground/60"
                  />
                  {onChooseFolder && (
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await onChooseFolder();
                        if (picked) setCustomWorkspace(picked);
                      }}
                      title="浏览目录"
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-border text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 引擎工具（Profile）行 */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-1.5">
              <label className="text-[12px] text-muted-foreground">
                Agent 工具
              </label>
              <Choice
                label="Agent 工具"
                value={profileId}
                icon={Terminal}
                options={profiles.map((p) => ({
                  value: p.id,
                  label: p.name,
                  description:
                    p.loopPlugin === "builtin.loop.acp"
                      ? `ACP · ${p.acpCommand || "本地桥接"}`
                      : p.baseUrl || p.loopPlugin,
                }))}
                onChange={handleProfileChange}
              />
            </div>

            {/* 默认模型行（复刻原版模型 Choice + 刷新按钮 + 手动输入切换） */}
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-1.5">
              <label className="text-[12px] text-muted-foreground">
                默认模型
              </label>
              <div className="flex min-w-0 items-center gap-1">
                <div className="min-w-0 flex-1">
                  {customModelMode ? (
                    <input
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder={
                        currentProfile?.modelName
                          ? `留空默认：${currentProfile.modelName}`
                          : "输入模型 ID，例如 gpt-5.3-codex"
                      }
                      className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] text-foreground outline-none focus:border-muted-foreground/60"
                    />
                  ) : (
                    <Choice
                      label="默认模型"
                      value={model}
                      icon={Cpu}
                      mono
                      options={[
                        {
                          value: "",
                          label: currentProfile?.modelName
                            ? `默认 (${currentProfile.modelName})`
                            : "跟随引擎默认",
                          description: "使用当前配置档案的默认模型",
                        },
                        ...modelCandidates.map((m) => ({
                          value: m,
                          label: m,
                        })),
                      ]}
                      onChange={setModel}
                    />
                  )}
                </div>
                {onProbeProfile && currentProfile && (
                  <button
                    type="button"
                    disabled={probing}
                    onClick={() => void handleProbeModels()}
                    title="探测并刷新可用模型列表"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-border text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={cn("h-3.5 w-3.5", probing && "animate-spin")}
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCustomModelMode((v) => !v)}
                  title={customModelMode ? "切回模型列表选择" : "手动输入自定义模型 ID"}
                  className="shrink-0 rounded-[8px] border border-border px-2 h-8 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  {customModelMode ? "列表" : "自定义"}
                </button>
              </div>
            </div>

            {probeNote && (
              <p className="pt-1.5 text-[10.5px] text-muted-foreground">
                {probeNote}
              </p>
            )}

            {/* 单聊：可折叠「更多选项」（自定义标题） */}
            {kind === "direct" && (
              <div className="py-2">
                <button
                  type="button"
                  aria-expanded={showAdvanced}
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1.5 py-1 text-[11.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>更多选项</span>
                  <ChevronDown
                    className={cn(
                      "h-3 w-3 transition-transform",
                      showAdvanced && "rotate-180"
                    )}
                  />
                </button>
                {showAdvanced && (
                  <div className="mt-2 grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-t border-border/60 pt-2.5">
                    <label className="text-[12px] text-muted-foreground">
                      对话标题
                    </label>
                    <input
                      value={directTitle}
                      onChange={(e) => setDirectTitle(e.target.value)}
                      placeholder="留空将在发送首条消息后自动命名"
                      className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none focus:border-muted-foreground/60"
                    />
                  </div>
                )}
              </div>
            )}

            {/* 预设 Agent：职责与角色 + 加入团队 + 可折叠提示词 */}
            {kind === "agent" && (
              <div className="space-y-3 py-3">
                <div className="grid gap-1.5">
                  <label className="text-[11.5px] text-muted-foreground">
                    职责与角色
                  </label>
                  <textarea
                    rows={2}
                    value={agentRole}
                    onChange={(e) => setAgentRole(e.target.value)}
                    placeholder="描述这个 Agent 擅长什么、在项目中的职责…"
                    className="w-full min-w-0 resize-none rounded-[8px] border border-border bg-background px-2.5 py-2 text-[12px] leading-relaxed text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
                  />
                </div>

                {projectTeams.length > 0 && (
                  <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-t border-border/70 pt-2">
                    <label className="text-[12px] text-muted-foreground">
                      加入团队
                    </label>
                    <Choice
                      label="加入 Agent Team"
                      value={joinTeamId}
                      icon={Users}
                      up
                      options={[
                        {
                          value: "",
                          label: "独立 Agent（暂不加入团队）",
                        },
                        ...projectTeams.map((g) => ({
                          value: g.id,
                          label: g.name,
                          description: "创建后自动进入该群专属 Agent 空间",
                        })),
                      ]}
                      onChange={setJoinTeamId}
                    />
                  </div>
                )}

                <div>
                  <button
                    type="button"
                    aria-expanded={showAdvanced}
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    <span>自定义系统提示词</span>
                    <ChevronDown
                      className={cn(
                        "h-3 w-3 transition-transform",
                        showAdvanced && "rotate-180"
                      )}
                    />
                  </button>
                  {showAdvanced && (
                    <textarea
                      rows={3}
                      value={agentPrompt}
                      onChange={(e) => setAgentPrompt(e.target.value)}
                      placeholder="留空将根据名称与职责自动生成预设提示词…"
                      className="mt-2 w-full min-w-0 resize-none rounded-[8px] border border-border bg-background px-2.5 py-2 text-[12px] leading-relaxed text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Agent 群组：单 Agent 成员勾选 + 指定群负责人 */}
            {kind === "team" && (
              <div className="space-y-2.5 py-3">
                <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                  <span>选择群成员（可点选 1 名作为默认负责人）</span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                    <ShieldCheck className="h-3 w-3" />
                    未 @ 时自动路由至负责人
                  </span>
                </div>
                {projectNormalAgents.length === 0 ? (
                  <p className="rounded-[9px] border border-dashed border-border px-3 py-3 text-[11.5px] leading-relaxed text-muted-foreground">
                    当前项目暂无单 Agent 成员。可先创建空群组，或先添加产品/研发/测试单 Agent 后加入。
                  </p>
                ) : (
                  <div className="max-h-[180px] overflow-y-auto rounded-[9px] border border-border p-1 space-y-0.5">
                    {projectNormalAgents.map((a) => {
                      const checked = selectedMemberIds.includes(a.id);
                      const isOwner = checked && (ownerAgentId === a.id || (!ownerAgentId && selectedMemberIds[0] === a.id));
                      return (
                        <div
                          key={a.id}
                          className="flex min-h-[38px] items-center gap-2 rounded-[6px] px-2 py-1 hover:bg-accent transition-colors"
                        >
                          <label className="flex min-w-0 flex-1 items-center gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMember(a.id)}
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
                            <span className="truncate text-[12.5px] text-foreground">
                              @{a.name}
                            </span>
                            <small className="truncate text-[10.5px] text-muted-foreground">
                              {a.role}
                            </small>
                          </label>
                          {checked && (
                            <button
                              type="button"
                              onClick={() => setOwnerAgentId(a.id)}
                              className={cn(
                                "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer",
                                isOwner
                                  ? "bg-amber-500/18 text-amber-700 dark:text-amber-300"
                                  : "bg-surface text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {isOwner ? "★ 负责人" : "设负责"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {error && (
              <p role="alert" className="pb-3 text-[11.5px] text-destructive">
                {error}
              </p>
            )}
          </div>

          {/* 底部极简操作条（1:1 复刻原版 .new-session-actions 高对比主按钮） */}
          <footer className="flex items-center justify-between gap-3 border-t border-border/80 px-5 py-3.5">
            <span className="min-w-0 truncate text-[11px] text-muted-foreground">
              {footerHint}
            </span>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-foreground px-3.5 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:bg-accent disabled:text-muted-foreground disabled:opacity-70 cursor-pointer disabled:cursor-not-allowed"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>
                {submitting
                  ? "正在创建…"
                  : kind === "direct"
                    ? "创建会话"
                    : kind === "agent"
                      ? joinTeamId
                        ? "创建并加入"
                        : "创建 Agent"
                      : "创建 Team"}
              </span>
              {!submitting && <ArrowRight className="h-3.5 w-3.5" />}
            </button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
