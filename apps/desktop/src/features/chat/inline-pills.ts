export type InlinePillKind =
  | "agent"
  | "file"
  | "folder"
  | "skill"
  | "mcp"
  | "command";

export interface InlinePillSpec {
  kind: InlinePillKind;
  label: string;
  promptValue: string;
  detail?: string;
  avatarColor?: string;
}

/** 生成与高定设计一致的斜杠指令内联 SVG HTML */
export function buildSlashIconSvg(id: string): string {
  const key = id.replace(/^\//, "").toLowerCase();
  if (key === "plan") {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5l2 2 3.5-3.5"/><path d="M12.5 7.5H20"/><path d="M4 15.5l2 2 3.5-3.5"/><path d="M12.5 15.5H20"/></svg>`;
  }
  if (key === "tdd") {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.5-4.6L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.6L20 16"/><path d="M20 20v-4h-4"/><path d="M9.5 12l1.8 1.8 3.4-3.6"/></svg>`;
  }
  if (key.includes("review")) {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.8"/><path d="M16.2 16.2L20.5 20.5"/><path d="M8.8 11l1.5 1.5 3-3"/></svg>`;
  }
  if (key === "init") {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l1.9 5.1L19 10.5l-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9L12 3.5Z" fill="currentColor" fill-opacity="0.16"/><path d="M18.5 16.5v3M17 18h3"/></svg>`;
  }
  if (key.startsWith("mcp")) {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="12" r="3.2" fill="currentColor" fill-opacity="0.14"/><circle cx="16" cy="12" r="3.2" fill="currentColor" fill-opacity="0.14"/><path d="M11.2 12h1.6"/></svg>`;
  }
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="currentColor" fill-opacity="0.11"/><path d="M14.8 7.5L9.2 16.5"/></svg>`;
}

/** 按文件后缀着色的精致代码文件/目录矢量 SVG HTML */
export function buildFileOrFolderSvg(
  name: string,
  kind: "file" | "folder"
): string {
  if (kind === "folder") {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l1.8 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10Z" fill="currentColor" fill-opacity="0.13"/></svg>`;
  }
  const ext = (name.split(".").pop() || "").toLowerCase();
  let color = "#059669";
  if (ext === "html" || ext === "htm") color = "#ea580c";
  else if (ext === "ts" || ext === "tsx") color = "#2563eb";
  else if (ext === "rs") color = "#c2410c";
  else if (ext === "css" || ext === "scss") color = "#0284c7";
  else if (ext === "json" || ext === "toml" || ext === "yaml" || ext === "yml")
    color = "#d97706";

  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3.5H7.5A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V8.5L14 3.5Z" fill="${color}" fill-opacity="0.14"/><path d="M14 3.5V8.5H19"/><path d="M9.5 14l1.5-1.5L9.5 11M14.5 14L13 12.5 14.5 11"/></svg>`;
}

/** 创建可嵌入 contenteditable 文字流中的原子高亮引用小块 DOM 元素 */
export function createInlinePillDom(
  spec: InlinePillSpec,
  onRemove: () => void
): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "vibe-inline-pill";
  span.setAttribute("contenteditable", "false");
  span.setAttribute("data-kind", spec.kind);
  span.setAttribute("data-label", spec.label);
  span.setAttribute("data-prompt", spec.promptValue);
  if (spec.detail) span.title = spec.detail;

  if (spec.kind === "agent") {
    const ava = document.createElement("span");
    ava.className = "vibe-inline-pill-ava";
    ava.style.backgroundColor = spec.avatarColor || "#3b82f6";
    span.appendChild(ava);
  } else if (spec.kind === "file" || spec.kind === "folder") {
    const ic = document.createElement("span");
    ic.style.display = "inline-flex";
    ic.style.alignItems = "center";
    ic.innerHTML = buildFileOrFolderSvg(spec.label, spec.kind);
    span.appendChild(ic);
  } else {
    const ic = document.createElement("span");
    ic.style.display = "inline-flex";
    ic.style.alignItems = "center";
    ic.innerHTML = buildSlashIconSvg(spec.label);
    span.appendChild(ic);
  }

  const labelEl = document.createElement("span");
  labelEl.textContent = spec.label;
  span.appendChild(labelEl);

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "vibe-inline-pill-x";
  removeBtn.textContent = "×";
  removeBtn.setAttribute("aria-label", `移除引用 ${spec.label}`);
  removeBtn.title = "移除（也可按退格键整块删除）";
  removeBtn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    span.remove();
    onRemove();
  });
  span.appendChild(removeBtn);

  return span;
}

/** 按 DOM 子节点真实顺序序列化 contenteditable 内容，完整保留用户文字与引用小块的组合顺序 */
export function serializeInlineEditor(root: HTMLElement | null): string {
  if (!root) return "";
  const parts: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push((node.textContent ?? "").replace(/\u00A0/g, " "));
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.classList.contains("vibe-inline-pill")) {
        const prompt = el.getAttribute("data-prompt") || el.getAttribute("data-label") || "";
        parts.push(prompt);
        return;
      }
      if (el.tagName === "BR") {
        parts.push("\n");
        return;
      }
      const isBlock = el.tagName === "DIV" || el.tagName === "P";
      if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
        parts.push("\n");
      }
      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }
    }
  };

  for (const child of Array.from(root.childNodes)) {
    walk(child);
  }

  return parts.join("").replace(/[ \t]+\n/g, "\n").trim();
}
