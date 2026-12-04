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
  const color = accentColor?.trim() || "#2563eb";
  root.style.setProperty("--primary", color);
  root.style.setProperty("--ring", color);
  // 为浅色与深色模式计算柔和强调色背景
  root.style.setProperty(
    "--accent",
    effective === "dark" ? `color-mix(in srgb, ${color} 18%, transparent)` : `color-mix(in srgb, ${color} 12%, white)`
  );
  root.style.setProperty(
    "--accent-fg",
    effective === "dark" ? `color-mix(in srgb, ${color} 55%, white)` : color
  );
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
