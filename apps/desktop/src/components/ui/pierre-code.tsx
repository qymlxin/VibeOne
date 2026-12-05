import { useEffect, useMemo, useState } from "react";
import { File, FileDiff } from "@pierre/diffs/react";
import { parsePatchFiles } from "@pierre/diffs";

function readThemeMode(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function usePierreTheme(): "light" | "dark" {
  const [mode, setMode] = useState<"light" | "dark">(readThemeMode);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(readThemeMode()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return mode;
}

const SHARED_CSS =
  ":host { --diffs-dark-bg: #0b101b; --diffs-light-bg: #fafbfd; font-size: 12px; }";

/**
 * 基于 @pierre/diffs (Shiki) 的真实语法高亮代码阅读器，自动适配亮/暗双色主题。
 */
export function PierreCodeView({
  path,
  content,
}: {
  path: string;
  content: string;
}) {
  const themeType = usePierreTheme();
  const options = useMemo(
    () => ({
      theme: { dark: "pierre-dark", light: "pierre-light" },
      themeType,
      overflow: "scroll" as const,
      disableFileHeader: true,
      unsafeCSS: SHARED_CSS,
    }),
    [themeType]
  );
  const file = useMemo(() => ({ name: path, contents: content }), [path, content]);

  return <File file={file} options={options} disableWorkerPool className="w-full" />;
}

/**
 * 基于 @pierre/diffs (Shiki) 的专业 Diff 审阅视图，支持 Unified / Split 分栏切换。
 */
export function PierrePatchView({
  patch,
  path,
  diffStyle = "unified",
}: {
  patch: string;
  path: string;
  diffStyle?: "unified" | "split";
}) {
  const themeType = usePierreTheme();
  const options = useMemo(
    () => ({
      theme: { dark: "pierre-dark", light: "pierre-light" },
      themeType,
      diffStyle,
      diffIndicators: "bars" as const,
      hunkSeparators: "line-info" as const,
      overflow: "scroll" as const,
      disableFileHeader: true,
      unsafeCSS: SHARED_CSS,
    }),
    [themeType, diffStyle]
  );

  const parsed = useMemo(() => {
    if (!patch.trim()) return { files: [], error: false };
    try {
      const normalized = patch.startsWith("@@")
        ? `--- a/${path}\n+++ b/${path}\n${patch}`
        : patch;
      const files = parsePatchFiles(normalized).flatMap((group) => group.files);
      return { files, error: false };
    } catch {
      return { files: [], error: true };
    }
  }, [patch, path]);

  if (parsed.error || parsed.files.length === 0) {
    return (
      <pre className="p-3 text-[11px] font-mono text-foreground/90 whitespace-pre overflow-x-auto bg-[#fafbfd] dark:bg-[#0b101b]">
        {patch || "暂无文本 Diff 内容"}
      </pre>
    );
  }

  return (
    <div className="w-full">
      {parsed.files.map((fileDiff, index) => (
        <FileDiff
          key={`${fileDiff.name}:${index}`}
          fileDiff={fileDiff}
          options={options}
          disableWorkerPool
          className="w-full"
        />
      ))}
    </div>
  );
}
