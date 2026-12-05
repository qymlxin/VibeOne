import { useEffect, useMemo, useState, type ReactNode } from "react";
import { parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs";
import {
  File,
  FileDiff,
  MultiFileDiff,
  Virtualizer,
} from "@pierre/diffs/react";

export { Virtualizer };

function readThemeMode(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** 自动监听工作台亮/暗色主题切换并同步给 Pierre Shadow DOM */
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

const SHARED_OPTIONS = {
  theme: { dark: "pierre-dark", light: "pierre-light" },
  diffStyle: "unified" as const,
  diffIndicators: "bars" as const,
  hunkSeparators: "line-info" as const,
  overflow: "scroll" as const,
  stickyHeader: true,
  unsafeCSS:
    ":host { --diffs-dark-bg: var(--bg, #111318); --diffs-light-bg: var(--bg, #ffffff); --diffs-font-size: 12px; --diffs-line-height: 21px; }",
};

/**
 * 1:1 复刻原版 `PierreFile`：基于 `@pierre/diffs` `<File>` 的只读语法高亮代码视图。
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
    () => ({ ...SHARED_OPTIONS, themeType, disableFileHeader: true }),
    [themeType]
  );
  const file = useMemo(() => ({ name: path, contents: content }), [path, content]);

  return (
    <File
      file={file}
      options={options}
      disableWorkerPool
      className="block w-full min-w-0"
    />
  );
}

/**
 * 1:1 复刻原版 `PierreDiff`：基于 `@pierre/diffs` `<FileDiff>` / `<MultiFileDiff>` 的专业 Diff 视图。
 * 支持 Unified / Split 切换、折叠、sticky header 与自定义头部前缀（折叠箭头）。
 */
export function PierrePatchView({
  patch,
  path,
  oldText,
  newText,
  diffStyle = "unified",
  collapsed = false,
  disableFileHeader = false,
  renderHeaderPrefix,
}: {
  patch?: string;
  path: string;
  oldText?: string | null;
  newText?: string | null;
  diffStyle?: "unified" | "split";
  collapsed?: boolean;
  disableFileHeader?: boolean;
  renderHeaderPrefix?: (fileDiff: FileDiffMetadata) => ReactNode;
}) {
  const themeType = usePierreTheme();
  const options = useMemo(
    () => ({
      ...SHARED_OPTIONS,
      themeType,
      diffStyle,
      collapsed,
      disableFileHeader,
    }),
    [themeType, diffStyle, collapsed, disableFileHeader]
  );

  const parsed = useMemo(() => {
    if (!patch || !patch.trim()) return { files: [] as FileDiffMetadata[], error: false };
    try {
      const normalized = patch.startsWith("@@")
        ? `--- a/${path}\n+++ b/${path}\n${patch}`
        : patch;
      const files = parsePatchFiles(normalized).flatMap((group) => group.files);
      return { files, error: false };
    } catch {
      return { files: [] as FileDiffMetadata[], error: true };
    }
  }, [patch, path]);

  if (patch && parsed.files.length > 0) {
    return (
      <div className="w-full min-w-0">
        {parsed.files.map((fileDiff, index) => (
          <FileDiff
            key={`${fileDiff.name}:${index}`}
            fileDiff={fileDiff}
            options={options}
            renderHeaderPrefix={renderHeaderPrefix}
            disableWorkerPool
            className="block w-full min-w-0"
          />
        ))}
      </div>
    );
  }

  if (oldText != null && newText != null) {
    return (
      <MultiFileDiff
        oldFile={{ name: path, contents: oldText }}
        newFile={{ name: path, contents: newText }}
        options={options}
        renderHeaderPrefix={renderHeaderPrefix}
        disableWorkerPool
        className="block w-full min-w-0"
      />
    );
  }

  if (newText != null) {
    return (
      <MultiFileDiff
        oldFile={null}
        newFile={{ name: path, contents: newText }}
        options={options}
        renderHeaderPrefix={renderHeaderPrefix}
        disableWorkerPool
        className="block w-full min-w-0"
      />
    );
  }

  if (oldText != null) {
    return (
      <MultiFileDiff
        oldFile={{ name: path, contents: oldText }}
        newFile={null}
        options={options}
        renderHeaderPrefix={renderHeaderPrefix}
        disableWorkerPool
        className="block w-full min-w-0"
      />
    );
  }

  if (parsed.error && patch) {
    return (
      <details className="px-3 py-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer hover:text-foreground">
          差异格式无法解析，查看原始文本
        </summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre font-mono text-[11px] text-foreground/90">
          {patch}
        </pre>
      </details>
    );
  }

  return (
    <p className="px-3.5 py-3 text-xs text-muted-foreground">
      当前范围暂无文本差异。
    </p>
  );
}
