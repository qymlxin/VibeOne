import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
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
import type { AgentProfile, Project } from "@/lib/types";

/**
 * 「单聊转为 Agent（设置预设）」弹窗：
 * - 单聊（闲聊）默认不能加入 Agent Team；
 * - 设置名称、职责、系统提示词与动态拟人头像后，原单聊立即升级为正式 Agent（保留全部历史对话），即可加入任意 Agent Team。
 */
export function PromoteToAgentDialog({
  open,
  onOpenChange,
  session,
  projects,
  profiles,
  defaultProjectId,
  onPromote,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: { id: string; title: string; projectId?: string | null; profileId?: string | null } | null;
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
      profileId: string;
      systemPrompt: string;
    }
  ) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [shape, setShape] = useState("hexagon");
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? "builtin-react");
  const [projectId, setProjectId] = useState(defaultProjectId ?? projects[0]?.id ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !session) return;
    const cleanTitle = session.title.replace(/^@/, "").trim();
    setName(cleanTitle && cleanTitle !== "新建对话" ? cleanTitle.slice(0, 18) : "");
    setRole("");
    setSystemPrompt("");
    setColor(AVATAR_COLORS[0]);
    setShape("hexagon");
    setProfileId(session.profileId || profiles[0]?.id || "builtin-react");
    setProjectId(session.projectId || defaultProjectId || projects[0]?.id || "");
  }, [open, session, profiles, projects, defaultProjectId]);

  if (!session) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="h-4 w-4 text-primary" />
            将单聊转为 Agent（设置预设）
          </DialogTitle>
        </DialogHeader>

        <form
          className="p-4 pt-2 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim() || !role.trim() || saving) return;
            setSaving(true);
            try {
              await onPromote(session.id, {
                projectId: projectId || undefined,
                name: name.trim(),
                role: role.trim(),
                avatarColor: color,
                avatarShape: shape,
                profileId,
                systemPrompt: systemPrompt.trim(),
              });
              onOpenChange(false);
            } finally {
              setSaving(false);
            }
          }}
        >
          {/* 实时动态拟人头像预览 */}
          <div className="flex items-center gap-3 rounded-xl border border-border bg-background-subtle px-3 py-2.5">
            <SessionAvatar
              label={name || "Agent"}
              color={color}
              shape={shape}
              size="lg"
              variant="agent"
              animated
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-foreground">
                @{name.trim() || "未命名 Agent"}
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                转换后保留当前全部历史对话，并升级为具备独立预设的 Agent，可直接加入任意 Agent Team。
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11.5px] font-medium">Agent 名称（支持 @点名）</label>
              <Input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：架构师、前端专家"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11.5px] font-medium">归属项目</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="flex h-8 w-full rounded-md border border-border bg-surface px-2 text-xs text-foreground"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11.5px] font-medium">职责 / 角色预设（必填）</label>
            <Input
              required
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="例如：负责 Rust 后端接口设计与性能压测"
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11.5px] font-medium">模型 / 引擎配置档案</label>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="flex h-8 w-full rounded-md border border-border bg-surface px-2 text-xs text-foreground"
            >
              {profiles.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11.5px] font-medium">系统预设提示词（可选）</label>
            <Textarea
              rows={2}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="留空将根据名称与职责自动生成预设提示词"
              className="text-xs"
            />
          </div>

          {/* 颜色与动态拟人形态选择器 */}
          <div className="grid grid-cols-2 gap-3 pt-0.5">
            <div className="space-y-1.5">
              <label className="text-[11px] text-muted-foreground">头像配色</label>
              <div className="flex flex-wrap gap-1.5">
                {AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    style={{ backgroundColor: c }}
                    aria-label={`配色 ${c}`}
                    className={`h-5 w-5 rounded-full cursor-pointer transition-transform ${
                      color === c ? "scale-110 ring-2 ring-foreground ring-offset-1 ring-offset-surface" : "opacity-80 hover:opacity-100"
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] text-muted-foreground">拟人形态</label>
              <div className="flex flex-wrap gap-1">
                {AVATAR_SHAPES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setShape(s.id)}
                    title={s.label}
                    className={`rounded-md p-1 transition-colors cursor-pointer ${
                      shape === s.id
                        ? "bg-[var(--selected)] ring-1 ring-primary"
                        : "hover:bg-accent"
                    }`}
                  >
                    <SessionAvatar
                      label={s.label}
                      color={color}
                      shape={s.id}
                      size="xs"
                      animated={false}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" size="sm" disabled={saving || !name.trim() || !role.trim()}>
              {saving ? "转换中…" : "确认转为 Agent"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
