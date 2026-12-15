// Applies the chosen palette as CSS variables (--bg, --c1, --mark, …) and keeps
// it in step when it changes in settings.
import "@fontsource-variable/inter/opsz.css";
import "./base.css";
import { getTheme, type Theme } from "../../shared/themes";

export function applyTheme(id: string | undefined): Theme {
  const t = getTheme(id);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(t.colors)) {
    root.style.setProperty(`--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, v);
  }
  root.style.colorScheme = t.scheme;
  root.dataset.theme = t.id;
  root.dataset.scheme = t.scheme;
  return t;
}

/** Apply the current palette now, and again whenever it changes. */
export function followTheme(onChange?: (t: Theme) => void) {
  const first = applyTheme(window.glimpse.themeAtStart);
  onChange?.(first);
  window.glimpse.onTheme((id) => {
    const t = applyTheme(id);
    onChange?.(t);
  });
}
