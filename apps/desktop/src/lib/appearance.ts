import { useEffect, useState } from "react";

export const PRESET_ACCENTS = [
  { name: "钴蓝", color: "#2563eb" },
  { name: "靛青", color: "#4f46e5" },
  { name: "翠绿", color: "#059669" },
  { name: "琥珀", color: "#d97706" },
  { name: "珊瑚", color: "#e11d48" },
  { name: "青碧", color: "#0891b2" },
];

export const AVATAR_COLORS = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
];

export const AVATAR_SHAPES = [
  { id: "circle", label: "圆形" },
  { id: "square", label: "圆角" },
  { id: "hex", label: "六边" },
  { id: "diamond", label: "菱形" },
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
  const color = accentColor?.trim() || "#2f74ff";
  root.style.setProperty("--ring", color);
  root.style.setProperty("--brand-blue", color);
  // 保持 Trae SOLO 中性通透悬浮底色（--accent / --primary 交由 globals.css 精确色板管理）
  root.style.removeProperty("--primary");
  root.style.removeProperty("--accent");
  root.style.removeProperty("--accent-fg");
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
