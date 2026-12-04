import { useState } from "react";
import { CheckCircle2, ClipboardList, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TrajectoryStep } from "@/lib/types";

type InputRequestStep = Extract<TrajectoryStep, { kind: "input_request" }>;

export function InputRequestCard({
  step,
  onResolve,
}: {
  step: InputRequestStep;
  onResolve: (
    inputId: string,
    cancelled: boolean,
    values?: Record<string, unknown>
  ) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const init: Record<string, unknown> = {};
    for (const f of step.fields) {
      if (f.fieldType === "boolean") init[f.name] = false;
      else if (f.options.length > 0) init[f.name] = f.options[0];
      else init[f.name] = "";
    }
    return init;
  });
  const [submitting, setSubmitting] = useState(false);

  if (step.status !== "pending") {
    const ok = step.status === "submitted";
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border/80 bg-surface px-3 py-2 text-xs">
        {ok ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
        ) : (
          <XCircle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        )}
        <span className="font-medium text-foreground">
          {ok ? `已提交补充输入：${step.title}` : `已跳过补充输入：${step.title}`}
        </span>
      </div>
    );
  }

  const submit = async (cancelled: boolean) => {
    setSubmitting(true);
    try {
      await onResolve(step.id, cancelled, cancelled ? undefined : values);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-primary/45 bg-accent/25 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs font-semibold text-foreground">{step.title}</span>
        </div>
        <Badge variant="default">等待补充信息</Badge>
      </div>

      {step.description && (
        <p className="text-xs text-muted-foreground leading-relaxed">
          {step.description}
        </p>
      )}

      <div className="space-y-2.5">
        {step.fields.map((field) => (
          <div key={field.name} className="space-y-1">
            <label className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <span>{field.title}</span>
              {field.required && (
                <span className="text-[10px] text-primary">*必填</span>
              )}
            </label>
            {field.description && (
              <div className="text-[11px] text-muted-foreground">
                {field.description}
              </div>
            )}
            {field.options.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {field.options.map((opt) => {
                  const selected = values[field.name] === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() =>
                        setValues((prev) => ({ ...prev, [field.name]: opt }))
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-surface text-foreground hover:bg-surface-elevated"
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            ) : field.fieldType === "boolean" ? (
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(values[field.name])}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [field.name]: e.target.checked,
                    }))
                  }
                />
                <span>确认启用</span>
              </label>
            ) : (
              <Input
                type={field.secret ? "password" : "text"}
                value={String(values[field.name] ?? "")}
                onChange={(e) =>
                  setValues((prev) => ({
                    ...prev,
                    [field.name]: e.target.value,
                  }))
                }
                placeholder={`请输入${field.title}…`}
                className="h-8 text-xs bg-surface"
              />
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          size="sm"
          variant="outline"
          disabled={submitting}
          onClick={() => void submit(true)}
        >
          取消
        </Button>
        <Button
          size="sm"
          disabled={submitting}
          onClick={() => void submit(false)}
        >
          提交并继续
        </Button>
      </div>
    </div>
  );
}
