import { useState } from "react";
import { KeyRound, ShieldCheck, Smartphone, Wifi } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { DaemonClient } from "@/lib/daemon";
import type { RemoteStatus } from "@/lib/types";

export function SettingsRemoteTab({
  client,
  remote,
}: {
  client: DaemonClient;
  remote: RemoteStatus;
}) {
  const [host, setHost] = useState(remote.config.host || remote.lanIps[0] || "0.0.0.0");
  const [port, setPort] = useState(String(remote.config.port || 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggleRemote = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    try {
      await client.configureRemote({
        enabled,
        host: host.trim(),
        port: Number(port) || 0,
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-surface p-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Wifi className="h-4 w-4 text-primary" />
              局域网移动设备远程接入
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              仅在可信局域网内开放访问。开启后可使用手机扫码并输入一次性 6 位配对码连接当前工作台。
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Badge variant={remote.listenUrl ? "success" : "secondary"}>
              {remote.listenUrl ? "已开启" : "未开启"}
            </Badge>
            <Switch
              checked={Boolean(remote.listenUrl)}
              disabled={busy}
              onCheckedChange={(checked) => void toggleRemote(checked)}
              aria-label="开启或关闭局域网远程连接"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-xs font-medium">监听 IP（留空或 0.0.0.0 自动绑定）</label>
            <Input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder={remote.lanIps[0] ?? "0.0.0.0"}
              className="h-8 text-xs font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">监听端口（0 为随机空闲端口）</label>
            <Input
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="0"
              className="h-8 text-xs font-mono"
            />
          </div>
        </div>

        {remote.listenUrl && (
          <div className="flex flex-wrap items-center gap-5 rounded-xl border border-border bg-background-subtle/50 p-4">
            {remote.qrSvg && (
              <div
                className="h-36 w-36 rounded-lg bg-white p-2 border border-border shrink-0 [&>svg]:h-full [&>svg]:w-full"
                dangerouslySetInnerHTML={{ __html: remote.qrSvg }}
              />
            )}
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="text-xs font-medium">手机端访问地址</div>
              <div className="rounded-lg border border-border bg-code-bg px-3 py-1.5 font-mono text-xs text-code-fg break-all">
                {remote.listenUrl}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  size="sm"
                  onClick={async () => {
                    await client.generatePairingCode();
                  }}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  生成 6 位配对码
                </Button>
                {remote.pairingCode && (
                  <Badge variant="default" className="px-3 py-1 font-mono text-sm tracking-widest">
                    {remote.pairingCode}
                  </Badge>
                )}
              </div>
            </div>
          </div>
        )}

        {error && <div className="text-xs text-destructive">{error}</div>}
      </div>

      {/* 设备管理列表 */}
      <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Smartphone className="h-4 w-4 text-primary" />
          已配对与待授权设备 ({remote.devices.length})
        </div>

        {remote.devices.length === 0 ? (
          <div className="py-4 text-center text-xs text-muted-foreground">
            暂无已配对移动设备
          </div>
        ) : (
          <div className="space-y-2">
            {remote.devices.map((dev) => (
              <div
                key={dev.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background-subtle/40 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{dev.name}</span>
                    <Badge
                      variant={
                        dev.status === "approved"
                          ? "success"
                          : dev.status === "pending"
                            ? "warning"
                            : "destructive"
                      }
                    >
                      {dev.status === "approved"
                        ? "已授权"
                        : dev.status === "pending"
                          ? "待批准"
                          : "已撤销"}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground font-mono">
                    ID: {dev.id.slice(0, 8)} · 角色: {dev.role}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {dev.status === "pending" && (
                    <Button
                      size="sm"
                      onClick={() => void client.approveDevice(dev.id, "operator")}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      批准接入
                    </Button>
                  )}
                  {dev.status !== "revoked" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void client.revokeDevice(dev.id)}
                    >
                      撤销
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
