import { Hand, ShieldAlert } from "lucide-react";
import type { ApprovalPolicy, RuntimeConfig } from "./types";

/** 盾牌内嵌终端提示符图标（对应「帮我批准」选项） */
export function ShieldPromptIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 2.75 4.5 5.9v5.4c0 4.95 3.2 9.45 7.5 10.95 4.3-1.5 7.5-6 7.5-10.95V5.9L12 2.75Z" />
      <path d="m9.25 10.25 2 1.75-2 1.75" />
      <path d="M12.75 13.75h2.25" />
    </svg>
  );
}

export interface ApprovalPolicyMeta {
  id: ApprovalPolicy;
  label: string;
  shortLabel: string;
  description: string;
  danger?: boolean;
}

export const APPROVAL_POLICY_OPTIONS: ApprovalPolicyMeta[] = [
  {
    id: "request_approval",
    label: "请求批准",
    shortLabel: "请求批准",
    description: "编辑外部文件和使用互联网时始终询问",
  },
  {
    id: "auto_approve",
    label: "帮我批准",
    shortLabel: "帮我批准",
    description: "仅对检测到的风险操作请求批准",
  },
  {
    id: "full_access",
    label: "完全访问权限",
    shortLabel: "完全访问权限",
    description: "可不受限制地访问互联网和你电脑上的任何文件",
    danger: true,
  },
];

export function resolveApprovalPolicy(config: RuntimeConfig): ApprovalPolicy {
  if (
    config.approvalPolicy === "request_approval" ||
    config.approvalPolicy === "auto_approve" ||
    config.approvalPolicy === "full_access"
  ) {
    return config.approvalPolicy;
  }
  return config.autoApproveRead ? "auto_approve" : "request_approval";
}

export function getApprovalPolicyMeta(policy: ApprovalPolicy): ApprovalPolicyMeta {
  return (
    APPROVAL_POLICY_OPTIONS.find((item) => item.id === policy) ??
    APPROVAL_POLICY_OPTIONS[1]
  );
}

export function ApprovalPolicyIcon({
  policy,
  className = "h-4 w-4",
}: {
  policy: ApprovalPolicy;
  className?: string;
}) {
  if (policy === "request_approval") {
    return <Hand className={className} />;
  }
  if (policy === "full_access") {
    return <ShieldAlert className={className} />;
  }
  return <ShieldPromptIcon className={className} />;
}
