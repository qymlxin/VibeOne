import { useEffect, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
  HighlightStyle,
} from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { tags } from "@lezer/highlight";
import { usePierreTheme } from "@/components/ui/pierre-code";

interface CodeEditorProps {
  path: string;
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  className?: string;
}

function languageExtensionForPath(filePath: string) {
  const lower = filePath.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  switch (ext) {
    case "ts":
      return javascript({ typescript: true });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "js":
    case "mjs":
    case "cjs":
      return javascript();
    case "jsx":
      return javascript({ jsx: true });
    case "rs":
      return rust();
    case "py":
      return python();
    case "json":
      return json();
    case "css":
    case "scss":
      return css();
    case "html":
    case "htm":
    case "svg":
      return html();
    case "md":
    case "mdx":
      return markdown();
    default:
      return [];
  }
}

const darkHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword], color: "#c084fc" },
  { tag: [tags.function(tags.variableName), tags.labelName], color: "#60a5fa" },
  { tag: [tags.string, tags.special(tags.string)], color: "#4ade80" },
  { tag: [tags.number, tags.bool, tags.null], color: "#fb923c" },
  { tag: [tags.comment], color: "#7f8796", fontStyle: "italic" },
  { tag: [tags.typeName, tags.className, tags.definition(tags.typeName)], color: "#2dd4bf" },
  { tag: [tags.propertyName, tags.attributeName], color: "#93c5fd" },
  { tag: [tags.tagName], color: "#f87171" },
]);

function buildTheme(isDark: boolean) {
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "var(--bg)",
        color: "var(--fg)",
        fontSize: "12.5px",
        fontFamily: "var(--font-mono)",
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily: "var(--font-mono)",
        lineHeight: "1.65",
      },
      ".cm-content": {
        padding: "10px 0 36px 0",
        caretColor: "var(--primary)",
      },
      ".cm-line": {
        padding: "0 14px",
      },
      ".cm-gutters": {
        backgroundColor: "var(--bg)",
        color: "var(--fg-muted)",
        borderRight: "1px solid var(--border)",
        paddingRight: "4px",
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 8px 0 12px",
        minWidth: "42px",
        fontSize: "11px",
        opacity: "0.72",
      },
      ".cm-activeLine": {
        backgroundColor: isDark
          ? "rgba(96, 165, 250, 0.08)"
          : "rgba(37, 99, 235, 0.045)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: "var(--fg)",
        fontWeight: "600",
      },
      ".cm-selectionBackground, ::selection": {
        backgroundColor: isDark
          ? "rgba(91, 130, 255, 0.28) !important"
          : "rgba(53, 100, 245, 0.18) !important",
      },
      ".cm-cursor": {
        borderLeftColor: "var(--primary)",
        borderLeftWidth: "1.8px",
      },
      ".cm-panels": {
        backgroundColor: "var(--bg-subtle)",
        color: "var(--fg)",
        borderColor: "var(--border)",
      },
      ".cm-searchMatch": {
        backgroundColor: isDark
          ? "rgba(251, 191, 36, 0.25)"
          : "rgba(245, 158, 11, 0.24)",
        borderRadius: "2px",
      },
      ".cm-focused": {
        outline: "none",
      },
    },
    { dark: isDark }
  );
}

/**
 * 基于 CodeMirror 6 的轻量现代代码编辑器（对齐 Codex 可编辑文件预览体验）。
 * 支持语法高亮、主题实时同步、⌘F 查找与 ⌘S 保存。
 */
export function CodeEditor({
  path,
  value,
  onChange,
  onSave,
  readOnly = false,
  className = "",
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompRef = useRef(new Compartment());
  const langCompRef = useRef(new Compartment());
  const readOnlyCompRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const themeMode = usePierreTheme();

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const isDark = themeMode === "dark";

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        themeCompRef.current.of([
          buildTheme(isDark),
          syntaxHighlighting(isDark ? darkHighlight : defaultHighlightStyle, {
            fallback: true,
          }),
        ]),
        langCompRef.current.of(languageExtensionForPath(path)),
        readOnlyCompRef.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // 仅在挂载时初始化实例，内容/语言/主题由下方独立 effect 增量同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部切换文件或重置内容时增量同步文档，避免重建编辑器丢失焦点
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const isDark = themeMode === "dark";
    view.dispatch({
      effects: themeCompRef.current.reconfigure([
        buildTheme(isDark),
        syntaxHighlighting(isDark ? darkHighlight : defaultHighlightStyle, {
          fallback: true,
        }),
      ]),
    });
  }, [themeMode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompRef.current.reconfigure(languageExtensionForPath(path)),
    });
  }, [path]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  return (
    <div
      ref={hostRef}
      className={`h-full w-full min-h-0 overflow-hidden bg-background ${className}`}
    />
  );
}
