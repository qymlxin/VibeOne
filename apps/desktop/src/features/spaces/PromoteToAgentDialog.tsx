import { useEffect, useState } from "react";
import { ArrowRight, FolderOpen, Loader2, Sparkles, Terminal } from "lucide-react";
import { AvatarPicker } from "@/components/ui/avatar-picker";
import { Choice } from "@/components/ui/choice";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AVATAR_COLORS } from "@/lib/appearance";
import type { AgentProfile, Project } from "@/lib/types";

interface PromoteToAgentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: {
    id: string;
    title: string;
    projectId?: string | null;
    profileId?: string | null;
  } | null;
  projects: Project[];
  profiles: AgentProfile[];
  defaultProjectId?: string;
  onPromote: (
    sessionId: string,
    body: {
      projectId?: string;
      name: string;
      role: string;
      avatarColor: string;
      avatarShape: string;
      profileId?: string;
      systemPrompt?: string;
    }
  ) => Promise<void>;
}

/**
 * 1:1 复刻原版高定弹窗美学：将普通单聊（闲聊）升级为带预设的 Agent（完整保留全部历史对话）。
 */
export function PromoteToAgentDialog({
  open,
  onOpenChange,
  session,
  projects,
  profiles,
  defaultProjectId,
  onPromote,
}: PromoteToAgentDialogProps) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [projectId, setProjectId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [avatarColor, setAvatarColor] = useState<string>(AVATAR_COLORS[0]);
  const [avatarShape, setAvatarShape] = useState<string>("hexagon");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !session) return;
    const cleanTitle = session.title.replace(/^@/, "").trim();
    setName(cleanTitle && cleanTitle !== "新建对话" ? cleanTitle : "");
    setRole("");
    setSystemPrompt("");
    setProjectId(
      session.projectId || defaultProjectId || projects[0]?.id || ""
    );
    setProfileId(session.profileId || profiles[0]?.id || "");
    setAvatarColor(AVATAR_COLORS[0]);
    setAvatarShape("hexagon");
    setError(null);
  }, [open, session, defaultProjectId, projects, profiles]);

  if (!session) return null;

  const canSubmit = Boolean(!busy && name.trim() && role.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await onPromote(session.id, {
        projectId: projectId || undefined,
        name: name.trim(),
        role: role.trim(),
        avatarColor,
        avatarShape,
        profileId: profileId || undefined,
        systemPrompt: systemPrompt.trim() || undefined,
      });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "转换失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="w-[min(92vw,500px)] p-0 gap-0">
        <DialogHeader className="px-5 pt-4 pb-3">
          <DialogTitle>将单聊转为 Agent</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-5">
            <div className="border-b border-border/70 pb-3.5 mb-1">
              <AvatarPicker
                label={name || session.title}
                color={avatarColor}
                shape={avatarShape}
                onColorChange={setAvatarColor}
                onShapeChange={setAvatarShape}
                title="成员图标"
              />
            </div>

            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-2.5">
              <label className="text-[12px] text-muted-foreground">名称</label>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：架构师 / 安全专家"
                className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
              />
            </div>

            {projects.length > 0 && (
              <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-1.5">
                <label className="text-[12px] text-muted-foreground">
                  项目
                </label>
                <Choice
                  label="归属项目"
                  value={projectId}
                  icon={FolderOpen}
                  options={projects.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: p.paths[0],
                  }))}
                  onChange={setProjectId}
                />
              </div>
            )}

            {profiles.length > 0 && (
              <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-3 border-b border-border/70 py-1.5">
                <label className="text-[12px] text-muted-foreground">
                  Agent 工具
                </label>
                <Choice
                  label="引擎配置档案"
                  value={profileId}
                  icon={Terminal}
                  options={profiles.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: p.modelName || p.loopPlugin,
                  }))}
                  onChange={setProfileId}
                />
              </div>
            )}

            <div className="space-y-3 py-3">
              <div className="grid gap-1.5">
                <label className="text-[11.5px] text-muted-foreground">
                  职责与角色（必填）
                </label>
                <input
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="例如：负责 Rust 后端接口设计与性能压测"
                  className="w-full min-w-0 rounded-[8px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
                />
              </div>

              <div className="grid gap-1.5">
                <label className="text-[11.5px] text-muted-foreground">
                  系统预设提示词（可选）
                </label>
                <textarea
                  rows={2}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="留空将根据名称与职责自动生成预设提示词"
                  className="w-full min-w-0 resize-none rounded-[8px] border border-border bg-background px-2.5 py-2 text-[12px] leading-relaxed text-foreground placeholder:text-muted-foreground/65 outline-none focus:border-muted-foreground/60"
                />
              </div>
            </div>

            {error && (
              <p role="alert" className="pb-3 text-[11.5px] text-destructive">
                {error}
              </p>
            )}
          </div>

          <footer className="flex items-center justify-between gap-3 border-t border-border/80 px-5 py-3.5">
            <span className="truncate text-[11px] text-muted-foreground">
              保留当前全部历史对话，升级后即可加入 Agent Team
            </span>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-foreground px-3.5 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:bg-accent disabled:text-muted-foreground disabled:opacity-70 cursor-pointer disabled:cursor-not-allowed"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{busy ? "转换中…" : "确认转为 Agent"}</span>
              {!busy && <ArrowRight className="h-3.5 w-3.5" />}
            </button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
