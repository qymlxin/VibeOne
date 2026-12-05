import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { EngineMarkIcon } from "@/components/ui/modern-icons";
import { SessionAvatar } from "@/components/ui/session-avatar";
import type { DaemonClient } from "@/lib/daemon";
import { modelsForProfile } from "@/lib/models";
import { cn } from "@/lib/utils";
import type { AgentProfile, SessionSummary, SpaceAgent } from "@/lib/types";

export interface GroupMemberModelPickerProps {
  client: DaemonClient;
  members: SpaceAgent[];
  ownerAgentId?: string | null;
  sessions: SessionSummary[];
  profiles: AgentProfile[];
  onUpdateMemberModel: (
    agent: SpaceAgent,
    profileId: string,
    model: string
  ) => Promise<void>;
}

/**
 * 群组专属「一体化连体三栏模型配置器（Unified Miller-Columns Popover）」：
 * - 单一大圆角共享浮窗 + 顶部实时链路面包屑（成员 › 引擎 › 模型）+ 极细内分割线等高三栏；
 * - 彩色品牌引擎图标 + 实时探测本机 CLI 可用模型 + 自定义模型输入；
 * - 选中模型后立即同步持久化到该成员的 SpaceAgent 预设与实时绑定的 Session。
 */
export function GroupMemberModelPicker({
  client,
  members,
  ownerAgentId,
  sessions,
  profiles,
  onUpdateMemberModel,
}: GroupMemberModelPickerProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; bottom: number }>({
    left: 24,
    bottom: 84,
  });
  const [activeMemberId, setActiveMemberId] = useState<string>(
    members[0]?.id ?? ""
  );
  const [activeProfileId, setActiveProfileId] = useState<string>(
    members[0]?.profileId ?? profiles[0]?.id ?? ""
  );
  const [probedByProfile, setProbedByProfile] = useState<
    Record<string, string[]>
  >({});
  const [probingId, setProbingId] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState("");

  const sessionById = useMemo(() => {
    const map = new Map<string, SessionSummary>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const profileById = useMemo(() => {
    const map = new Map<string, AgentProfile>();
    for (const p of profiles) map.set(p.id, p);
    return map;
  }, [profiles]);

  const getMemberEffectiveProfile = useCallback(
    (m: SpaceAgent): AgentProfile | null => {
      const sess = m.sessionId ? sessionById.get(m.sessionId) : undefined;
      const pid = sess?.profileId || m.profileId;
      return (pid ? profileById.get(pid) : undefined) ?? profiles[0] ?? null;
    },
    [sessionById, profileById, profiles]
  );

  const getMemberEffectiveModel = useCallback(
    (m: SpaceAgent): string => {
      const sess = m.sessionId ? sessionById.get(m.sessionId) : undefined;
      const prof = getMemberEffectiveProfile(m);
      return (
        sess?.model?.trim() ||
        m.model?.trim() ||
        prof?.modelName?.trim() ||
        "默认模型"
      );
    },
    [sessionById, getMemberEffectiveProfile]
  );

  const curMember = useMemo(
    () => members.find((m) => m.id === activeMemberId) ?? members[0] ?? null,
    [members, activeMemberId]
  );

  const curProfile = useMemo(
    () =>
      profiles.find((p) => p.id === activeProfileId) ??
      (curMember ? getMemberEffectiveProfile(curMember) : null) ??
      profiles[0] ??
      null,
    [profiles, activeProfileId, curMember, getMemberEffectiveProfile]
  );

  // 打开或成员变化时对齐默认选中项
  useEffect(() => {
    if (!open || !curMember) return;
    if (!members.some((m) => m.id === activeMemberId)) {
      const first = members[0];
      if (first) {
        setActiveMemberId(first.id);
        const eff = getMemberEffectiveProfile(first);
        if (eff) setActiveProfileId(eff.id);
      }
    }
  }, [open, members, activeMemberId, curMember, getMemberEffectiveProfile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const computePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const shellRect =
      el.closest("[data-composer-shell]")?.getBoundingClientRect() ?? rect;
    const popW = Math.min(676, window.innerWidth - 24);
    const left = Math.max(
      12,
      Math.min(shellRect.left, window.innerWidth - popW - 12)
    );
    const bottom = Math.max(16, window.innerHeight - shellRect.top + 10);
    setPos({ left, bottom });
  }, []);

  const toggleOpen = () => {
    if (!open) {
      computePos();
      const first = members[0];
      if (first) {
        setActiveMemberId(first.id);
        const eff = getMemberEffectiveProfile(first);
        if (eff) setActiveProfileId(eff.id);
      }
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  const handleSelectMember = (m: SpaceAgent) => {
    setActiveMemberId(m.id);
    const eff = getMemberEffectiveProfile(m);
    if (eff) setActiveProfileId(eff.id);
  };

  const handleProbeModels = async (prof: AgentProfile) => {
    if (probingId === prof.id) return;
    setProbingId(prof.id);
    try {
      const res = await client.probeProfile({
        loopPlugin: prof.loopPlugin,
        baseUrl: prof.baseUrl,
        apiKey: prof.apiKey,
        modelName: prof.modelName,
        acpCommand: prof.acpCommand,
        acpArgs: prof.acpArgs,
      });
      if (res.models?.length) {
        setProbedByProfile((prev) => ({ ...prev, [prof.id]: res.models }));
      }
    } catch {
      // 忽略探测异常，继续展示内置推荐模型
    } finally {
      setProbingId(null);
    }
  };

  const handleApplyModel = async (modelName: string) => {
    const clean = modelName.trim();
    if (!curMember || !curProfile || !clean) return;
    const key = `${curMember.id}:${curProfile.id}:${clean}`;
    setSavingKey(key);
    try {
      await onUpdateMemberModel(curMember, curProfile.id, clean);
      setCustomModel("");
    } finally {
      setSavingKey(null);
    }
  };

  // 触发胶囊中叠放展示本群正在使用的彩色引擎微标（去重最多 3 个）
  const uniqueMemberProfiles = useMemo(() => {
    const seen = new Set<string>();
    const list: AgentProfile[] = [];
    for (const m of members) {
      const p = getMemberEffectiveProfile(m);
      if (p && !seen.has(p.id)) {
        seen.add(p.id);
        list.push(p);
      }
    }
    return list.slice(0, 3);
  }, [members, getMemberEffectiveProfile]);

  const modelList = useMemo(() => {
    if (!curProfile) return [];
    return modelsForProfile(curProfile, probedByProfile[curProfile.id] ?? []);
  }, [curProfile, probedByProfile]);

  const curMemberProfile = curMember ? getMemberEffectiveProfile(curMember) : null;
  const curMemberModel = curMember ? getMemberEffectiveModel(curMember) : "";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium text-foreground/90 transition-colors cursor-pointer whitespace-nowrap",
          open
            ? "border-border bg-accent text-foreground"
            : "border-transparent hover:bg-accent hover:text-foreground"
        )}
        title="按群成员独立配置执行引擎与模型"
      >
        {uniqueMemberProfiles.length > 0 && (
          <span className="inline-flex items-center">
            {uniqueMemberProfiles.map((p, idx) => (
              <span
                key={p.id}
                className={cn(
                  "rounded-[5px] ring-[1.5px] ring-surface",
                  idx > 0 && "-ml-1"
                )}
              >
                <EngineMarkIcon
                  loopPlugin={p.loopPlugin}
                  name={p.name}
                  acpCommand={p.acpCommand}
                  badge
                  badgeSize="xs"
                />
              </span>
            ))}
          </span>
        )}
        <span>成员模型</span>
        <span className="text-[11px] font-normal text-muted-foreground">
          {members.length} 位
        </span>
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      </button>

      {open &&
        createPortal(
          <>
            {/* 全屏透明点击关闭层 */}
            <div
              className="fixed inset-0 z-[140]"
              onMouseDown={() => setOpen(false)}
              aria-hidden="true"
            />

            {/* 一体化连体三栏分栏浮窗 */}
            <div
              role="dialog"
              aria-label="群成员模型配置"
              style={{
                left: pos.left,
                bottom: pos.bottom,
                width: "min(676px, calc(100vw - 24px))",
              }}
              className="fixed z-[150] flex flex-col overflow-hidden rounded-2xl border border-border-strong bg-popover text-foreground shadow-[var(--popover-shadow)] animate-in fade-in-0 zoom-in-95 duration-150"
            >
              {/* 顶部统一链路面包屑 */}
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-background-subtle/80 px-3 text-[11.5px] text-muted-foreground">
                <div className="flex min-w-0 items-center gap-1.5">
                  {curMember && (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-1.5 py-0.5 font-medium text-foreground">
                      <SessionAvatar
                        label={curMember.name}
                        color={curMember.avatarColor}
                        shape={curMember.avatarShape}
                        size="xs"
                        variant="agent"
                        isMaster={curMember.isMaster}
                        animated={false}
                        className="!h-3.5 !w-3.5"
                      />
                      <span className="max-w-[96px] truncate">
                        {curMember.isMaster ? "Leader" : curMember.name}
                      </span>
                    </span>
                  )}
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-45" />
                  {curProfile && (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-1.5 py-0.5 font-medium text-foreground">
                      <EngineMarkIcon
                        loopPlugin={curProfile.loopPlugin}
                        name={curProfile.name}
                        acpCommand={curProfile.acpCommand}
                        badge
                        badgeSize="xs"
                      />
                      <span className="max-w-[120px] truncate">
                        {curProfile.name}
                      </span>
                    </span>
                  )}
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-45" />
                  <span className="truncate font-mono text-[11px] font-medium text-foreground">
                    {curMemberProfile?.id === curProfile?.id
                      ? curMemberModel
                      : "选择模型…"}
                  </span>
                </div>
                <span className="hidden sm:inline shrink-0 text-[10.5px] opacity-80">
                  悬停或点击即可切换
                </span>
              </div>

              {/* 等高连体三栏 */}
              <div className="grid h-[264px] grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,1.12fr)]">
                {/* ① 群成员栏 */}
                <div className="flex min-h-0 min-w-0 flex-col border-r border-border">
                  <div className="flex h-7 shrink-0 items-center justify-between px-2.5 text-[10.5px] font-semibold text-muted-foreground">
                    <span>① 群成员</span>
                    <span className="tabular-nums">{members.length} 人</span>
                  </div>
                  <div className="flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-1.5">
                    {members.map((m) => {
                      const effProf = getMemberEffectiveProfile(m);
                      const effMod = getMemberEffectiveModel(m);
                      const isActive = curMember?.id === m.id;
                      const isOwner = ownerAgentId === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onMouseEnter={() => handleSelectMember(m)}
                          onClick={() => handleSelectMember(m)}
                          className={cn(
                            "relative flex w-full items-center gap-2 rounded-[9px] border px-2 py-1.5 text-left transition-colors cursor-pointer",
                            isActive
                              ? "border-primary/20 bg-primary/[0.09] dark:border-primary/25 dark:bg-primary/[0.16]"
                              : "border-transparent hover:bg-accent"
                          )}
                        >
                          {isActive && (
                            <span
                              className="absolute bottom-1.5 left-0 top-1.5 w-[2.5px] rounded-full bg-primary"
                              aria-hidden="true"
                            />
                          )}
                          <SessionAvatar
                            label={m.name}
                            color={m.avatarColor}
                            shape={m.avatarShape}
                            size="xs"
                            variant="agent"
                            isMaster={m.isMaster}
                            animated={false}
                            className="!h-[22px] !w-[22px] shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-[12px] font-medium text-foreground">
                                {m.isMaster ? "Leader" : m.name}
                              </span>
                              {isOwner && (
                                <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                                  主管
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1 text-[10.5px] text-muted-foreground">
                              {effProf && (
                                <EngineMarkIcon
                                  loopPlugin={effProf.loopPlugin}
                                  name={effProf.name}
                                  acpCommand={effProf.acpCommand}
                                  badge
                                  badgeSize="xs"
                                />
                              )}
                              <span className="truncate font-mono">
                                {effMod}
                              </span>
                            </div>
                          </div>
                          <ChevronRight
                            className={cn(
                              "h-3.5 w-3.5 shrink-0 transition-transform",
                              isActive
                                ? "translate-x-0.5 text-primary"
                                : "text-muted-foreground/50"
                            )}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* ② 执行引擎栏 */}
                <div className="flex min-h-0 min-w-0 flex-col border-r border-border bg-background-subtle/45">
                  <div className="flex h-7 shrink-0 items-center justify-between px-2.5 text-[10.5px] font-semibold text-muted-foreground">
                    <span>② 执行引擎</span>
                    <span className="tabular-nums">{profiles.length} 个</span>
                  </div>
                  <div className="flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-1.5">
                    {profiles.map((prof) => {
                      const isActive = curProfile?.id === prof.id;
                      const isMemberCurrent = curMemberProfile?.id === prof.id;
                      const desc =
                        prof.loopPlugin === "builtin.loop.acp"
                          ? prof.acpCommand || "本机 ACP 引擎"
                          : prof.baseUrl
                            ? "ReAct 工具循环"
                            : "内置执行引擎";
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onMouseEnter={() => setActiveProfileId(prof.id)}
                          onClick={() => setActiveProfileId(prof.id)}
                          className={cn(
                            "relative flex w-full items-center gap-2 rounded-[9px] border px-2 py-1.5 text-left transition-colors cursor-pointer",
                            isActive
                              ? "border-primary/20 bg-primary/[0.09] dark:border-primary/25 dark:bg-primary/[0.16]"
                              : "border-transparent hover:bg-accent"
                          )}
                        >
                          {isActive && (
                            <span
                              className="absolute bottom-1.5 left-0 top-1.5 w-[2.5px] rounded-full bg-primary"
                              aria-hidden="true"
                            />
                          )}
                          <EngineMarkIcon
                            loopPlugin={prof.loopPlugin}
                            name={prof.name}
                            acpCommand={prof.acpCommand}
                            badge
                            badgeSize="md"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-foreground">
                              {prof.name}
                            </div>
                            <div className="truncate font-mono text-[10px] text-muted-foreground">
                              {desc}
                            </div>
                          </div>
                          {isMemberCurrent && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                          )}
                          <ChevronRight
                            className={cn(
                              "h-3.5 w-3.5 shrink-0 transition-transform",
                              isActive
                                ? "translate-x-0.5 text-primary"
                                : "text-muted-foreground/50"
                            )}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* ③ 模型栏 + 自定义模型输入 */}
                <div className="flex min-h-0 min-w-0 flex-col">
                  <div className="flex h-7 shrink-0 items-center justify-between px-2.5 text-[10.5px] font-semibold text-muted-foreground">
                    <span>③ 模型</span>
                    {curProfile && (
                      <button
                        type="button"
                        onClick={() => void handleProbeModels(curProfile)}
                        disabled={probingId === curProfile.id}
                        title="实时刷新该引擎可用模型"
                        className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-normal text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={cn(
                            "h-2.5 w-2.5",
                            probingId === curProfile.id && "animate-spin"
                          )}
                        />
                        <span>刷新</span>
                      </button>
                    )}
                  </div>

                  <div className="flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-1.5">
                    {modelList.length === 0 ? (
                      <div className="px-2 py-4 text-center text-[11px] text-muted-foreground">
                        暂无预设模型，可在下方输入自定义模型名
                      </div>
                    ) : (
                      modelList.map((mod, idx) => {
                        const isSelected =
                          curMemberProfile?.id === curProfile?.id &&
                          curMemberModel === mod;
                        const isSaving =
                          savingKey ===
                          `${curMember?.id}:${curProfile?.id}:${mod}`;
                        return (
                          <button
                            key={mod}
                            type="button"
                            disabled={Boolean(savingKey)}
                            onClick={() => void handleApplyModel(mod)}
                            className={cn(
                              "relative flex w-full items-center justify-between gap-2 rounded-[9px] border px-2.5 py-1.5 text-left transition-colors cursor-pointer disabled:opacity-60",
                              isSelected
                                ? "border-primary/20 bg-primary/[0.09] dark:border-primary/25 dark:bg-primary/[0.16]"
                                : "border-transparent hover:bg-accent"
                            )}
                          >
                            {isSelected && (
                              <span
                                className="absolute bottom-1.5 left-0 top-1.5 w-[2.5px] rounded-full bg-primary"
                                aria-hidden="true"
                              />
                            )}
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate font-mono text-[11.5px] font-medium text-foreground">
                                {mod}
                              </span>
                              {idx === 0 && (
                                <span className="shrink-0 rounded-full bg-emerald-500/12 px-1.5 py-0.2 text-[9px] font-medium text-emerald-700 dark:text-emerald-300">
                                  推荐
                                </span>
                              )}
                            </span>
                            {isSaving ? (
                              <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-primary" />
                            ) : isSelected ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* 底部自定义模型输入框 */}
                  <div className="flex shrink-0 items-center gap-1.5 border-t border-border p-1.5">
                    <input
                      type="text"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && customModel.trim()) {
                          e.preventDefault();
                          void handleApplyModel(customModel);
                        }
                      }}
                      placeholder="自定义模型名…"
                      className="h-[26px] min-w-0 flex-1 rounded-[7px] border border-border-strong bg-background-subtle px-2 font-mono text-[11px] text-foreground outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      disabled={!customModel.trim() || Boolean(savingKey)}
                      onClick={() => void handleApplyModel(customModel)}
                      className="h-[26px] shrink-0 rounded-[7px] bg-foreground px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      应用
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>,
          document.body
        )}
    </>
  );
}
