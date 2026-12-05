/**
 * 解析群组默认指派、@ 提及路由或跨 Agent 转交时自动注入的系统前缀，
 * 避免在单 Agent 气泡中直接暴露整段系统路由指令。
 */
export interface ParsedRoutedMessage {
  /** 极简来源微标签（如「来自群组「全栈协同研发群」· 默认指派」），无路由前缀时为 null */
  badge: string | null;
  /** 完整系统路由说明（供用户点击「查看上下文」按需展开） */
  metaDetail: string | null;
  /** 剥离系统路由前缀后的真实用户消息正文 */
  body: string;
}

const ROUTED_PREFIX_RE = /^\s*\[(来自[^\]]+)\]\s*(?:\r?\n+)?([\s\S]*)$/;

export function parseRoutedUserMessage(raw: string): ParsedRoutedMessage {
  const match = raw.match(ROUTED_PREFIX_RE);
  if (!match) {
    return { badge: null, metaDetail: null, body: raw };
  }
  const metaFull = match[1].trim();
  const body = match[2].trim();

  // 提取精炼来源摘要，例如：来自群组「全栈协同研发群」· 默认指派 / 协作任务
  const groupMatch = metaFull.match(
    /来自\s*(?:Agent\s*群组|协作群聊|群组)[「《"']([^」》"']+)[」》"']\s*的\s*([^。·\n，,]+)/
  );
  let badge: string;
  if (groupMatch) {
    badge = `来自群组「${groupMatch[1]}」· ${groupMatch[2].trim()}`;
  } else {
    const firstSentence = metaFull.split(/[。；;\n]/)[0].trim();
    badge = firstSentence.length > 42 ? `${firstSentence.slice(0, 42)}…` : firstSentence;
  }

  return {
    badge,
    metaDetail: metaFull,
    body: body || raw,
  };
}
