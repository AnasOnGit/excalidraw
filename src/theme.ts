import { useState } from "react";

// Dark unless this browser has picked light (menu or Shift+Alt+D in the editor). index.html reads the same key before first paint.
type Theme = "dark" | "light";
const root = document.documentElement;

export function useTheme() {
  const [theme, setTheme] = useState((root.dataset.theme ?? "dark") as Theme);
  const keep = (next: Theme) => {
    if (next === root.dataset.theme) return;
    root.dataset.theme = next;
    setTheme(next);
    try { localStorage.theme = next; } catch { /* storage full or blocked: lasts until reload */ }
  };
  return [theme, keep] as const;
}
