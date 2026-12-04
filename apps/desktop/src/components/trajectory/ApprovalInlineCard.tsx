import { useState } from "react";
import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ApprovalDecision, TrajectoryStep } from "@/lib/types";

type ApprovalStep = Extract<TrajectoryStep, { kind: "approval" }>;

export function ApprovalInlineCard({
  step,
  onResolve,
}: {
  step: ApprovalStep;
  onResolve: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
}) {
  const [submitting, setSubmitting] = useState(false);

  const handle = async (decision: ApprovalDecision) => {
    setSubmitting(true);
    try {
      await onResolve(step.id, decision);
    } finally {
      setSubmitting(false);
    }
  };

  if (step.status !== "pending") {
    const approved =
      step.status === "approved_once" || step.status === "approved_always";
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border/80 bg-surface px-3 py-2 text-xs">
        {approved ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        ) : (
          <XCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
        )}
        <span className="font-medium text-foreground">
          {step.status === "approved_once"
            ? "已批准本次执行"
            : step.status === "approved_always"
              ? "已设为会话内始终允许"
              : "已拒绝执行"}
        </span>
        <code className="ml-1 truncate font-mono text-[11px] text-muted-foreground">
          {step.commandOrTarget}
        </code>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-500/45 bg-amber-500/8 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
          <span className="text-xs font-semibold text-foreground">{step.title}</span>
        </div>
        <Badge
          variant={
            step.riskLevel === "high"
              ? "destructive"
              : step.riskLevel === "medium"
                ? "warning"
                : "success"
          }
        >
          {step.riskLevel === "high"
            ? "高风险"
            : step.riskLevel === "medium"
              ? "需确认"
              : "低风险"}
        </Badge>
      </div>

      <p className="text-xs text-muted-foreground">{step.description}</p>

      <div className="rounded-lg border border-border bg-code-bg px-3 py-2 font-mono text-xs text-code-fg break-all">
        {step.commandOrTarget}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] text-muted-foreground">
          也可在 CLI 中通过 <code className="font-mono">vibeone attach</code> 同步审批
        </span>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={submitting}
            onClick={() => handle("deny")}
          >
            拒绝
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={submitting}
            onClick={() => handle("approve_always")}
          >
            始终允许
          </Button>
          <Button
            size="sm"
            disabled={submitting}
            onClick={() => handle("approve_once")}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            允许一次
          </Button>
        </div>
      </div>
    </div>
  );
}
