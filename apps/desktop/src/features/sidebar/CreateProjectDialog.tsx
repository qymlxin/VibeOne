import { useState } from "react";
import { FolderOpen, FolderPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AVATAR_COLORS } from "@/lib/appearance";
import { chooseWorkspaceFolder } from "@/lib/native";

export function CreateProjectDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (data: { name: string; addPath: string; color: string }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !path.trim()) {
      setError("请填写项目名称并选择至少一个工程目录。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onCreate({ name: name.trim(), addPath: path.trim(), color });
      setName("");
      setPath("");
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderPlus className="h-4 w-4 text-primary" />
            新建工程项目
          </DialogTitle>
          <DialogDescription>
            项目用于聚合同一产品下的多个代码目录、专属会话与多 Agent 协作空间。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">项目名称</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：VibeOne Core"
              className="text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">工程目录</label>
            <div className="flex gap-2">
              <Input
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="输入或选择本地绝对路径…"
                className="text-xs font-mono"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  const chosen = await chooseWorkspaceFolder();
                  if (chosen) {
                    setPath(chosen);
                    if (!name.trim()) {
                      const folder = chosen.split(/[\\/]/).filter(Boolean).pop();
                      if (folder) setName(folder);
                    }
                  }
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                浏览
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">项目徽章颜色</label>
            <div className="flex items-center gap-2">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-6 w-6 rounded-full cursor-pointer transition-transform ${
                    color === c ? "scale-110 ring-2 ring-ring ring-offset-2 ring-offset-surface" : ""
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`选择颜色 ${c}`}
                />
              ))}
            </div>
          </div>

          {error && <div className="text-xs text-destructive">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "创建中…" : "创建项目"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
