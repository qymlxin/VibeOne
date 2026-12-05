import { useEffect, useState } from "react";

export const PRESET_ACCENTS = [
  { name: "钴蓝", color: "#3564f5" },
  { name: "靛青", color: "#4f46e5" },
  { name: "翠绿", color: "#059669" },
  { name: "琥珀", color: "#d97706" },
  { name: "珊瑚", color: "#e11d48" },
  { name: "青碧", color: "#0891b2" },
];

export const AVATAR_COLORS = [
  "#3564f5",
  "#208768",
  "#8055cf",
  "#d96a26",
  "#ea4057",
  "#168c99",
  "#c38a15",
  "#bd4b96",
];

export const AVATAR_SHAPES = [
  { id: "circle", label: "圆形" },
  { id: "square", label: "圆角" },
  { id: "hexagon", label: "六边" },
  { id: "diamond", label: "菱形" },
  { id: "capsule", label: "胶囊" },
  { id: "triangle", label: "三角" },
];

export function resolveEffectiveTheme(mode: string): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function applyThemeAndAccent(themeMode: string, accentColor: string) {
  const effective = resolveEffectiveTheme(themeMode);
  const root = document.documentElement;
  if (effective === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }

  const trimmed = accentColor?.trim();
  const isDefaultBlue =
    !trimmed ||
    trimmed.toLowerCase() === "#2563eb" ||
    trimmed.toLowerCase() === "#3564f5" ||
    trimmed.toLowerCase() === "#2f74ff";

  if (isDefaultBlue) {
    // 使用 Editorial Cobalt 亮/暗双模式精心校准的钴蓝色板
    root.style.removeProperty("--primary");
    root.style.removeProperty("--ring");
    root.style.removeProperty("--brand-blue");
    root.style.removeProperty("--selected");
    root.style.removeProperty("--selected-fg");
  } else {
    root.style.setProperty("--primary", trimmed);
    root.style.setProperty("--ring", trimmed);
    root.style.setProperty("--brand-blue", trimmed);
    root.style.setProperty(
      "--selected",
      `color-mix(in srgb, ${trimmed} ${effective === "dark" ? "18%" : "11%"}, transparent)`
    );
    root.style.setProperty("--selected-fg", trimmed);
  }
}

export function useThemeSync(themeMode: string, accentColor: string) {
  const [effective, setEffective] = useState<"light" | "dark">(() =>
    resolveEffectiveTheme(themeMode)
  );

  useEffect(() => {
    const update = () => {
      setEffective(resolveEffectiveTheme(themeMode));
      applyThemeAndAccent(themeMode, accentColor);
    };
    update();
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener("change", update);
    return () => mq?.removeEventListener("change", update);
  }, [themeMode, accentColor]);

  return effective;
}
