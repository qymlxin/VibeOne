import type { AgentProfile } from "@/lib/types";

/**
 * 为指定执行引擎档案计算真实可用模型候选列表：
 * 1. 优先采用运行时刚探测到的模型（probedModels）；
 * 2. 其次采用后端从本机 CLI（如 `~/.codex/models_cache.json`、`~/.codex/config.toml`、`~/.claude/settings.json`）实时同步的 `profile.availableModels`；
 * 3. 再合并当前档案的 `modelName`；
 * 4. 仅当上述全为空（如尚未安装本机 CLI 或全新自定义端点）时，提供少量常见占位建议。
 */
export function modelsForProfile(
  profile: AgentProfile | null | undefined,
  probedModels: string[] = []
): string[] {
  const list: string[] = [];
  const push = (m?: string | null) => {
    const t = m?.trim();
    if (t && !list.includes(t)) list.push(t);
  };

  for (const m of probedModels) push(m);
  for (const m of profile?.availableModels ?? []) push(m);
  push(profile?.modelName);

  if (list.length > 0) {
    return list;
  }

  const hint =
    `${profile?.id ?? ""} ${profile?.name ?? ""} ${profile?.acpCommand ?? ""} ${profile?.baseUrl ?? ""}`.toLowerCase();
  if (hint.includes("codex")) {
    ["gpt-5.3-codex", "gpt-5.2-codex", "o3"].forEach(push);
  } else if (hint.includes("claude") || hint.includes("anthropic")) {
    ["claude-sonnet-4-5", "claude-opus-4-1"].forEach(push);
  } else if (hint.includes("deepseek")) {
    ["deepseek-chat", "deepseek-reasoner"].forEach(push);
  } else if (hint.includes("gemini")) {
    ["gemini-2.5-pro", "gemini-2.5-flash"].forEach(push);
  } else if (hint.includes("ollama") || hint.includes("11434")) {
    ["qwen2.5-coder:32b", "deepseek-r1:14b", "llama3.3"].forEach(push);
  } else {
    ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini"].forEach(push);
  }
  return list;
}
