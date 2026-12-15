// Color palettes. Each window applies the chosen one as CSS variables, and the
// overlay uses `mark` for what it draws on the screen.

export interface Theme {
  id: string;
  label: string;
  /** Light or dark surfaces. */
  scheme: "dark" | "light";
  colors: {
    /** Panel background, top-left to bottom-right. */
    bg: string;
    bg2: string;
    ink: string;
    muted: string;
    /** Hairline borders. */
    line: string;
    /** Chips and fields on the panel. */
    surface: string;
    /** The orb's three colors; also used for gradients and focus rings. */
    c1: string;
    c2: string;
    c3: string;
    /** Soft halo around the orb. */
    glow: string;
    /** Text on top of the c1→c3 gradient. */
    onAccent: string;
    /** What Glimpse draws on the screen. */
    mark: string;
    ok: string;
    danger: string;
  };
}

export const THEMES: Theme[] = [
  {
    id: "aurora",
    label: "Aurora",
    scheme: "dark",
    colors: {
      bg: "#0b0e1c",
      bg2: "#16102b",
      ink: "#f3f5ff",
      muted: "rgba(214, 222, 255, 0.62)",
      line: "rgba(255, 255, 255, 0.10)",
      surface: "rgba(255, 255, 255, 0.055)",
      c1: "#4de8ff",
      c2: "#8b5cff",
      c3: "#ff5fcf",
      glow: "rgba(139, 92, 255, 0.55)",
      onAccent: "#ffffff",
      mark: "#ff4fd8",
      ok: "#4ade80",
      danger: "#ff6b7a",
    },
  },
  {
    id: "ember",
    label: "Ember",
    scheme: "dark",
    colors: {
      bg: "#140c0a",
      bg2: "#251010",
      ink: "#fff4ee",
      muted: "rgba(255, 226, 212, 0.6)",
      line: "rgba(255, 255, 255, 0.10)",
      surface: "rgba(255, 255, 255, 0.055)",
      c1: "#ffc46b",
      c2: "#ff6a3d",
      c3: "#ff2e74",
      glow: "rgba(255, 106, 61, 0.5)",
      onAccent: "#ffffff",
      mark: "#ff7a2f",
      ok: "#4ade80",
      danger: "#ff6b7a",
    },
  },
  {
    id: "verdant",
    label: "Verdant",
    scheme: "dark",
    colors: {
      bg: "#06130f",
      bg2: "#0a1c22",
      ink: "#effff8",
      muted: "rgba(210, 255, 236, 0.6)",
      line: "rgba(255, 255, 255, 0.10)",
      surface: "rgba(255, 255, 255, 0.055)",
      c1: "#d4ff5c",
      c2: "#2ee6a6",
      c3: "#19a7ff",
      glow: "rgba(46, 230, 166, 0.45)",
      onAccent: "#04120d",
      mark: "#2cf2a2",
      ok: "#4ade80",
      danger: "#ff6b7a",
    },
  },
  {
    id: "graphite",
    label: "Graphite",
    scheme: "dark",
    colors: {
      bg: "#0c0c0e",
      bg2: "#1b1b1f",
      ink: "#fafafa",
      muted: "rgba(240, 240, 245, 0.58)",
      line: "rgba(255, 255, 255, 0.11)",
      surface: "rgba(255, 255, 255, 0.06)",
      c1: "#ffffff",
      c2: "#a1a1aa",
      c3: "#52525b",
      glow: "rgba(255, 255, 255, 0.26)",
      onAccent: "#0c0c0e",
      mark: "#ffd60a",
      ok: "#4ade80",
      danger: "#ff6b7a",
    },
  },
  {
    id: "glacier",
    label: "Glacier",
    scheme: "light",
    colors: {
      bg: "#f7f9fd",
      bg2: "#e6ecf8",
      ink: "#0e1526",
      muted: "rgba(14, 21, 38, 0.58)",
      line: "rgba(14, 21, 38, 0.10)",
      surface: "rgba(14, 21, 38, 0.045)",
      c1: "#5ee0ff",
      c2: "#4b6bff",
      c3: "#a77bff",
      glow: "rgba(75, 107, 255, 0.38)",
      onAccent: "#ffffff",
      mark: "#3355ff",
      ok: "#16a34a",
      danger: "#dc2f45",
    },
  },
  {
    id: "sakura",
    label: "Sakura",
    scheme: "light",
    colors: {
      bg: "#fdf7f8",
      bg2: "#f5e6f0",
      ink: "#2a1420",
      muted: "rgba(42, 20, 32, 0.58)",
      line: "rgba(42, 20, 32, 0.10)",
      surface: "rgba(42, 20, 32, 0.045)",
      c1: "#ffb48a",
      c2: "#ff5f97",
      c3: "#b86bff",
      glow: "rgba(255, 95, 151, 0.38)",
      onAccent: "#ffffff",
      mark: "#e6337a",
      ok: "#16a34a",
      danger: "#dc2f45",
    },
  },
];

export const DEFAULT_THEME = "aurora";

export function getTheme(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME)!;
}
