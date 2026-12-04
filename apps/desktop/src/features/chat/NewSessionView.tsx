import { useState } from "react";
import { ArrowRight, FolderOpen, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SessionAvatar } from "@/components/ui/session-avatar";
import { AVATAR_COLORS, AVATAR_SHAPES } from "@/lib/appearance";
import type { AgentProfile, Project } from "@/lib/types";

export function NewSessionView({
  projects,
  activeProject,
  profiles,
  defaultProfileId,
  onCreate,
  onAddWorkspace,
}: {
  projects: Project[];
  activeProject: Project | null;
  profiles: AgentProfile[];
  defaultProfileId: string;
  onCreate: (opts: {
    workspacePath: string;
    projectId?: string;
    profileId: string;
    title?: string;
    avatarColor: string;
    avatarShape: string;
    initialPrompt?: string;
  }) => Promise<void>;
  onAddWorkspace: () => Promise<void>;
}) {
  const initialProject = activeProject ?? projects[0] ?? null;
  const [projectId, setProjectId] = useState(initialProject?.id ?? "");
  const selectedProj = projects.find((p) => p.id === projectId) ?? initialProject;
  const [workspacePath, setWorkspacePath] = useState(
    selectedProj?.paths[0] ?? ""
  );
  const [profileId, setProfileId] = useState(
    profiles.find((p) => p.id === defaultProfileId)?.id ?? profiles[0]?.id ?? "builtin-react"
  );
  const [title, setTitle] = useState("");
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [avatarShape, setAvatarShape] = useState("circle");
  const [creating, setCreating] = useState(false);

  const effectiveWorkspace = workspacePath || selectedProj?.paths[0] || "";

  const start = async (initialPrompt?: string) => {
    if (!effectiveWorkspace || creating) return;
    setCreating(true);
    try {
      await onCreate({
        workspacePath: effectiveWorkspace,
        projectId: selectedProj?.id,
        profileId,
        title: title.trim() || undefined,
        avatarColor,
        avatarShape,
        initialPrompt,
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="flex flex-1 items-center justify-center bg-background p-6 overflow-y-auto">
      <div className="w-full max-w-xl rounded-2xl border border-border bg-surface p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-3">
          <SessionAvatar
            label={title || selectedProj?.name || "V"}
            color={avatarColor}
            shape={avatarShape}
            size="md"
          />
          <div>
            <h1 className="text-base font-semibold">发起新对话</h1>
            <p className="text-xs text-muted-foreground">
              配置目标目录、Agent 运行档案与身份标识后立即开始。
            </p>
          </div>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">所属项目</label>
            <select
              value={selectedProj?.id ?? ""}
              onChange={(e) => {
                const next = projects.find((p) => p.id === e.target.value);
                setProjectId(e.target.value);
                setWorkspacePath(next?.paths[0] ?? "");
              }}
              className="flex h-9 w-full rounded-lg border border-border bg-background px-3 text-xs"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">工作区目录</label>
            <div className="flex gap-1.5">
              <select
                value={effectiveWorkspace}
                onChange={(e) => setWorkspacePath(e.target.value)}
                className="flex h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs font-mono"
              >
                {(selectedProj?.paths ?? []).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="icon"
                variant="outline"
                onClick={() => void onAddWorkspace()}
                title="选择其他目录"
              >
                <FolderOpen className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Agent 运行档案</label>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="flex h-9 w-full rounded-lg border border-border bg-background px-3 text-xs"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.loopPlugin})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">对话标题（可选）</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="默认自动根据首条提问命名"
              className="text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background-subtle/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">头像色彩：</span>
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setAvatarColor(c)}
                className={`h-4 w-4 rounded-full cursor-pointer ${
                  avatarColor === c ? "ring-2 ring-ring ring-offset-1" : ""
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1">
            {AVATAR_SHAPES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setAvatarShape(s.id)}
                className={`rounded px-2 py-0.5 text-[11px] border cursor-pointer ${
                  avatarShape === s.id
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-surface"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            disabled={!effectiveWorkspace || creating}
            onClick={() =>
              void start("请扫描当前工作区目录结构并分析关键配置与 Git 状态。")
            }
            className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            一键分析当前工程并开聊
          </button>

          <Button
            disabled={!effectiveWorkspace || creating}
            onClick={() => void start()}
          >
            创建对话
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </main>
  );
}
