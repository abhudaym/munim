import { useSyncExternalStore } from "react";

export type Mode = "dark" | "light";
export type Accent = "teal" | "blue" | "violet" | "orange";
export const ACCENTS: { id: Accent; label: string; dot: string }[] = [
  { id: "teal", label: "Teal", dot: "#2fb8a2" },
  { id: "blue", label: "Blue", dot: "#4c8dff" },
  { id: "violet", label: "Violet", dot: "#8b7bff" },
  { id: "orange", label: "Orange", dot: "#f0a23c" },
];

const KEY = "munim.theme";
type Theme = { mode: Mode; accent: Accent };
const read = (): Theme => {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (t && (t.mode === "dark" || t.mode === "light") && ACCENTS.some((a) => a.id === t.accent)) return t;
  } catch { /* private mode etc. */ }
  const light = window.matchMedia?.("(prefers-color-scheme: light)").matches;
  return { mode: light ? "light" : "dark", accent: "teal" };
};

let current = read();
const listeners = new Set<() => void>();
const apply = () => {
  document.documentElement.dataset.theme = current.mode;
  document.documentElement.dataset.accent = current.accent;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", current.mode === "dark" ? "#0f0f12" : "#f3f4f6");
};
apply();

export const setTheme = (patch: Partial<Theme>) => {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
  apply();
  listeners.forEach((l) => l());
};
export const useTheme = () =>
  useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => current);
