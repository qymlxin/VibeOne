import { useState } from "react";
import { KeyRound, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function PhoneGate({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState("");
  const [deviceName, setDeviceName] = useState("我的手机");
  const [waitingDeviceId, setWaitingDeviceId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError("");
    try {
      const resp = await fetch(`${window.location.origin}/v2/remote/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim(), deviceName: deviceName.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "配对失败");
      }
      setWaitingDeviceId(data.id);

      // 轮询等待桌面端管理员批准接入
      const timer = window.setInterval(async () => {
        try {
          const poll = await fetch(
            `${window.location.origin}/v2/remote/poll?deviceId=${encodeURIComponent(data.id)}`
          );
          const pData = await poll.json();
          if (pData.status === "approved" && pData.token) {
            window.clearInterval(timer);
            localStorage.setItem("vibeone.remoteToken", pData.token);
            onPaired();
          } else if (pData.status === "revoked") {
            window.clearInterval(timer);
            setWaitingDeviceId(null);
            setError("桌面端已拒绝此次接入请求。");
          }
        } catch {
          // 忽略暂态重试
        }
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-xl space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold">VibeOne 远程接入配对</h1>
            <p className="text-xs text-muted-foreground">请输入桌面端显示的 6 位一次性配对码</p>
          </div>
        </div>

        {waitingDeviceId ? (
          <div className="rounded-xl border border-primary/40 bg-accent/20 p-4 text-center space-y-2">
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
            <div className="text-xs font-medium">已发送配对请求</div>
            <div className="text-[11px] text-muted-foreground">
              请在桌面端「设置 → 远程连接」点击「批准接入」…
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void submitCode(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">设备名称</label>
              <Input
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">6 位配对码</label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="例如：384920"
                className="text-center font-mono text-base tracking-widest"
              />
            </div>
            {error && <div className="text-xs text-destructive">{error}</div>}
            <Button type="submit" className="w-full" disabled={busy || !code.trim()}>
              <KeyRound className="h-4 w-4" />
              验证并申请接入
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
