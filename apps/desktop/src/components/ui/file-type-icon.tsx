import {
  Atom,
  Braces,
  Cog,
  FileCode,
  FileImage,
  FileText,
  Globe,
} from "lucide-react";

/**
 * 1:1 复刻原版 `FileTypeIcon` 彩色文件类型微标，用于文件头、Diff 卡片与时间线探索列表。
 */
export function FileTypeIcon({
  path = "",
  size = 14,
}: {
  path?: string;
  size?: number;
}) {
  const ext = path.split(".").at(-1)?.toLowerCase() ?? "";

  if (ext === "jsx" || ext === "tsx") {
    return (
      <Atom
        size={size}
        className="shrink-0 text-[#55c7e8]"
        aria-hidden="true"
      />
    );
  }

  if (["js", "mjs", "cjs", "ts", "css", "scss"].includes(ext)) {
    const isCss = ext === "css" || ext === "scss";
    const isTs = ext === "ts";
    return (
      <span
        style={{ width: size, height: size }}
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center rounded-[4px] font-bold leading-none ${
          isCss
            ? "bg-[#57327b] text-[#ceadff] text-[6px]"
            : isTs
              ? "bg-[#21476a] text-[#83c8ff] text-[7.5px]"
              : "bg-[#6c5928] text-[#f7dc65] text-[7.5px]"
        }`}
      >
        {isCss ? "CSS" : isTs ? "TS" : "JS"}
      </span>
    );
  }

  if (ext === "rs") {
    return (
      <span
        style={{ width: size, height: size }}
        aria-hidden="true"
        className="relative inline-flex shrink-0 items-center justify-center text-[#f3a15e]"
      >
        <Cog size={size} />
        <b className="absolute text-[7.5px] font-bold leading-none">R</b>
      </span>
    );
  }

  if (ext === "svg" || ["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) {
    return (
      <FileImage
        size={size}
        className="shrink-0 text-[#e2b93b]"
        aria-hidden="true"
      />
    );
  }

  if (ext === "html" || ext === "htm") {
    return (
      <Globe
        size={size}
        className="shrink-0 text-[#f97316]"
        aria-hidden="true"
      />
    );
  }

  if (ext === "json" || ext === "toml" || ext === "yaml" || ext === "yml") {
    return (
      <Braces
        size={size}
        className="shrink-0 text-[#d6b963]"
        aria-hidden="true"
      />
    );
  }

  if (ext === "md" || ext === "mdx" || ext === "txt") {
    return (
      <FileText
        size={size}
        className="shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    );
  }

  return (
    <FileCode
      size={size}
      className="shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );
}
