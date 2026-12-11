// Every theme the app offers: the interface tokens (global.css names them;
// lib/theme.tsx writes them onto <html>) and the terminal's colours.
// Graphite is the default dark theme and Paper the default light one;
// global.css carries their values too, for the first paint.

export type ThemeScheme = "light" | "dark";

export interface ThemeTokens {
  bg0: string; bg1: string; bg2: string; bg3: string;
  // line = control edges (buttons, inputs); lineSoft = hairlines.
  line: string; lineSoft: string;
  fg0: string; fg1: string; fg2: string; fg3: string;
  // accent = the active colour's ink (text, icons, edges); primary = the fill
  // behind onPrimary text ("in control", ^C, primary buttons).
  accent: string; onAccent: string;
  primary: string; onPrimary: string;
  // Waiting, danger and errors share one colour, always with a word.
  warn: string; onErr: string;
}

export interface TerminalColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string; red: string; green: string; yellow: string;
  blue: string; magenta: string; cyan: string; white: string;
  brightBlack: string; brightRed: string; brightGreen: string; brightYellow: string;
  brightBlue: string; brightMagenta: string; brightCyan: string; brightWhite: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  // A few words for the picker.
  tag: string;
  scheme: ThemeScheme;
  ui: ThemeTokens;
  terminal: TerminalColors;
}

const graphiteTerminal: TerminalColors = {
  background: "#191917",
  foreground: "#d6d4cd",
  cursor: "#b9d35f",
  cursorAccent: "#191917",
  selectionBackground: "rgba(185, 211, 95, 0.25)",
  black: "#2a2a27", red: "#e3907d", green: "#9ccf6a", yellow: "#e0c068",
  blue: "#7fa8d9", magenta: "#c79ad8", cyan: "#74c2b4", white: "#c3c1ba",
  brightBlack: "#77756f", brightRed: "#eda593", brightGreen: "#b9d35f", brightYellow: "#ecd28a",
  brightBlue: "#9dbde3", brightMagenta: "#d7b3e4", brightCyan: "#94d3c7", brightWhite: "#ecebe6",
};

export const THEME_IDS = [
  "graphite", "midnight", "slate", "ember",
  "tokyo", "mocha", "forest", "gruvbox",
  "paper", "sepia", "sage",
  "linen", "latte", "solarized", "mist", "dawn",
] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  // Softer than Midnight: a lifted black and a quieter lime, for long sessions.
  graphite: {
    id: "graphite", name: "Graphite", tag: "default", scheme: "dark",
    ui: {
      bg0: "#191917", bg1: "#1d1d1b", bg2: "#21211f", bg3: "#2a2a27",
      line: "#474641", lineSoft: "#31302d",
      fg0: "#dcdad3", fg1: "#c3c1ba", fg2: "#a29f98", fg3: "#87857e",
      accent: "#b9d35f", onAccent: "#191917", primary: "#a9c64b", onPrimary: "#191917",
      warn: "#e3907d", onErr: "#191917",
    },
    terminal: graphiteTerminal,
  },
  // Direction B as it first shipped: true black and full lime.
  midnight: {
    id: "midnight", name: "Midnight", tag: "contrast", scheme: "dark",
    ui: {
      bg0: "#0c0c0b", bg1: "#111110", bg2: "#141413", bg3: "#1c1c1a",
      line: "#3a3936", lineSoft: "#2a2927",
      fg0: "#ecebe6", fg1: "#cfcdc7", fg2: "#aeaca6", fg3: "#8f8d87",
      accent: "#d4ff3a", onAccent: "#0c0c0b", primary: "#d4ff3a", onPrimary: "#0c0c0b",
      warn: "#ff8a75", onErr: "#0c0c0b",
    },
    terminal: {
      background: "#0c0c0b", foreground: "#ecebe6", cursor: "#d4ff3a", cursorAccent: "#0c0c0b",
      selectionBackground: "rgba(212, 255, 58, 0.28)",
      black: "#1c1c1a", red: "#ff8a75", green: "#a6e36a", yellow: "#f2cc60",
      blue: "#7cb7ff", magenta: "#d39bf5", cyan: "#6fd6c6", white: "#cfcdc7",
      brightBlack: "#8f8d87", brightRed: "#ffa392", brightGreen: "#d4ff3a", brightYellow: "#ffe08a",
      brightBlue: "#a3cdff", brightMagenta: "#e4b8ff", brightCyan: "#93e6d8", brightWhite: "#ffffff",
    },
  },
  // Blue-grey and low contrast, in the spirit of Nord.
  slate: {
    id: "slate", name: "Slate", tag: "cool", scheme: "dark",
    ui: {
      bg0: "#2b303a", bg1: "#2f3540", bg2: "#343a46", bg3: "#3b4250",
      line: "#566072", lineSoft: "#3f4654",
      fg0: "#d8dee9", fg1: "#c4cbd7", fg2: "#a7b0bf", fg3: "#8f99aa",
      accent: "#a3be8c", onAccent: "#2b303a", primary: "#a3be8c", onPrimary: "#2b303a",
      warn: "#d08770", onErr: "#2b303a",
    },
    terminal: {
      background: "#2b303a", foreground: "#d8dee9", cursor: "#a3be8c", cursorAccent: "#2b303a",
      selectionBackground: "rgba(136, 192, 208, 0.25)",
      black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b",
      blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0",
      brightBlack: "#6c7689", brightRed: "#d4777f", brightGreen: "#b4cf9c", brightYellow: "#f0d7a1",
      brightBlue: "#93b3d3", brightMagenta: "#c6a0c0", brightCyan: "#8fbcbb", brightWhite: "#eceff4",
    },
  },
  // Warm and low in blue light, for late nights.
  ember: {
    id: "ember", name: "Ember", tag: "night", scheme: "dark",
    ui: {
      bg0: "#1c1814", bg1: "#201b17", bg2: "#241f1a", bg3: "#2d2620",
      line: "#4d4237", lineSoft: "#342c25",
      fg0: "#e6d9c3", fg1: "#cfc2ad", fg2: "#ab9f8b", fg3: "#928671",
      accent: "#e0a65a", onAccent: "#1c1814", primary: "#d99e50", onPrimary: "#1c1814",
      warn: "#e57f6b", onErr: "#1c1814",
    },
    terminal: {
      background: "#1c1814", foreground: "#e0d3bd", cursor: "#e0a65a", cursorAccent: "#1c1814",
      selectionBackground: "rgba(224, 166, 90, 0.25)",
      black: "#2d2620", red: "#e57f6b", green: "#a9c27a", yellow: "#e0b768",
      blue: "#8fa9c4", magenta: "#c99bb0", cyan: "#8fbfae", white: "#cfc2ad",
      brightBlack: "#807563", brightRed: "#ee9a86", brightGreen: "#bfd496", brightYellow: "#ecca8a",
      brightBlue: "#a9bfd4", brightMagenta: "#dab3c4", brightCyan: "#a8d0c2", brightWhite: "#f0e6d4",
    },
  },
  // Deep storm navy and crisp periwinkle, inspired by Tokyo Night.
  tokyo: {
    id: "tokyo", name: "Tokyo", tag: "indigo", scheme: "dark",
    ui: {
      bg0: "#1a1b26", bg1: "#1f2335", bg2: "#24283b", bg3: "#2f3549",
      line: "#414868", lineSoft: "#2d3247",
      fg0: "#d5ddf5", fg1: "#c0caf5", fg2: "#9aa5ce", fg3: "#7e88ad",
      accent: "#7aa2f7", onAccent: "#161822", primary: "#7aa2f7", onPrimary: "#161822",
      warn: "#f7768e", onErr: "#161822",
    },
    terminal: {
      background: "#1a1b26", foreground: "#c0caf5", cursor: "#7aa2f7", cursorAccent: "#1a1b26",
      selectionBackground: "rgba(122, 162, 247, 0.25)",
      black: "#24283b", red: "#f7768e", green: "#9ece6a", yellow: "#e0af68",
      blue: "#7aa2f7", magenta: "#bb9af7", cyan: "#7dcfff", white: "#a9b1d6",
      brightBlack: "#6e779c", brightRed: "#ff8da3", brightGreen: "#b3de81", brightYellow: "#ecc380",
      brightBlue: "#93b6ff", brightMagenta: "#ccb1ff", brightCyan: "#9ae0ff", brightWhite: "#d5ddf5",
    },
  },
  // Velvety slate-plum and soft lavender, inspired by Catppuccin Mocha.
  mocha: {
    id: "mocha", name: "Mocha", tag: "pastel", scheme: "dark",
    ui: {
      bg0: "#1e1e2e", bg1: "#242437", bg2: "#2a2b3f", bg3: "#34364c",
      line: "#4b4e68", lineSoft: "#33354a",
      fg0: "#dde4fc", fg1: "#cdd6f4", fg2: "#a6adc8", fg3: "#8991ad",
      accent: "#b4befe", onAccent: "#181825", primary: "#b4befe", onPrimary: "#181825",
      warn: "#f38ba8", onErr: "#181825",
    },
    terminal: {
      background: "#1e1e2e", foreground: "#cdd6f4", cursor: "#f5e0dc", cursorAccent: "#1e1e2e",
      selectionBackground: "rgba(180, 190, 254, 0.25)",
      black: "#313244", red: "#f38ba8", green: "#a6e3a1", yellow: "#f9e2af",
      blue: "#89b4fa", magenta: "#cba6f7", cyan: "#94e2d5", white: "#bac2de",
      brightBlack: "#79809c", brightRed: "#f7a3bc", brightGreen: "#bdf0b9", brightYellow: "#fcecc6",
      brightBlue: "#a4c7fc", brightMagenta: "#dabefa", brightCyan: "#aeece1", brightWhite: "#eceff9",
    },
  },
  // Muted deep pine and warm moss, inspired by Everforest Dark.
  forest: {
    id: "forest", name: "Forest", tag: "eye care", scheme: "dark",
    ui: {
      bg0: "#272e33", bg1: "#2d353b", bg2: "#333c43", bg3: "#3c474d",
      line: "#536066", lineSoft: "#3c464d",
      fg0: "#ddd3ba", fg1: "#d3c6aa", fg2: "#b0b8a4", fg3: "#929c8b",
      accent: "#a7c080", onAccent: "#1f2529", primary: "#a7c080", onPrimary: "#1f2529",
      warn: "#f08f90", onErr: "#1f2529",
    },
    terminal: {
      background: "#272e33", foreground: "#d3c6aa", cursor: "#a7c080", cursorAccent: "#272e33",
      selectionBackground: "rgba(167, 192, 128, 0.24)",
      black: "#374145", red: "#e67e80", green: "#a7c080", yellow: "#dbbc7f",
      blue: "#7fbbb3", magenta: "#d699b6", cyan: "#83c092", white: "#d3c6aa",
      brightBlack: "#7f8c87", brightRed: "#ee989a", brightGreen: "#bcd397", brightYellow: "#e7ce99",
      brightBlue: "#9ad0c9", brightMagenta: "#e3b2c9", brightCyan: "#9dd4ab", brightWhite: "#ece3cf",
    },
  },
  // Warm umber and golden amber, inspired by Gruvbox Dark.
  gruvbox: {
    id: "gruvbox", name: "Gruvbox", tag: "retro", scheme: "dark",
    ui: {
      bg0: "#282828", bg1: "#2e2c2a", bg2: "#353230", bg3: "#3f3b38",
      line: "#5c554e", lineSoft: "#423d38",
      fg0: "#f2e5bc", fg1: "#ebdbb2", fg2: "#c2b399", fg3: "#a3947d",
      accent: "#fabd2f", onAccent: "#1d1c1b", primary: "#e6b42c", onPrimary: "#1d1c1b",
      warn: "#fc7a66", onErr: "#1d1c1b",
    },
    terminal: {
      background: "#282828", foreground: "#ebdbb2", cursor: "#fabd2f", cursorAccent: "#282828",
      selectionBackground: "rgba(250, 189, 47, 0.24)",
      black: "#3c3836", red: "#fb4934", green: "#b8bb26", yellow: "#fabd2f",
      blue: "#83a598", magenta: "#d3869b", cyan: "#8ec07c", white: "#d5c4a1",
      brightBlack: "#857a6e", brightRed: "#fc6e5c", brightGreen: "#ccd049", brightYellow: "#fcd05c",
      brightBlue: "#9dbdb0", brightMagenta: "#e2a2b4", brightCyan: "#a8d398", brightWhite: "#fbf1c7",
    },
  },
  // Ink on white. The terminal stays dark (Graphite's).
  paper: {
    id: "paper", name: "Paper", tag: "light", scheme: "light",
    ui: {
      bg0: "#f5f5f3", bg1: "#fbfbfa", bg2: "#ffffff", bg3: "#ebebe7",
      line: "#c4c2bb", lineSoft: "#e2e1dc",
      fg0: "#111111", fg1: "#2b2a27", fg2: "#4f4d48", fg3: "#65635d",
      accent: "#4a6000", onAccent: "#ffffff", primary: "#c6e26a", onPrimary: "#111111",
      warn: "#b4381f", onErr: "#ffffff",
    },
    terminal: graphiteTerminal,
  },
  // Warm paper and brown ink, terminal included.
  sepia: {
    id: "sepia", name: "Sepia", tag: "eye care", scheme: "light",
    ui: {
      bg0: "#f1e7d0", bg1: "#f5ecd8", bg2: "#f9f2e2", bg3: "#e8dcc1",
      line: "#bfae8c", lineSoft: "#ddd0b3",
      fg0: "#3a2f22", fg1: "#4a3d2d", fg2: "#5f513c", fg3: "#75654d",
      accent: "#7a5a14", onAccent: "#f9f2e2", primary: "#e3c36f", onPrimary: "#3a2f22",
      warn: "#a8432a", onErr: "#f9f2e2",
    },
    terminal: {
      background: "#f4ead3", foreground: "#3a2f22", cursor: "#7a5a14", cursorAccent: "#f4ead3",
      selectionBackground: "rgba(122, 90, 20, 0.22)",
      black: "#3a2f22", red: "#a33d24", green: "#466316", yellow: "#7d5700",
      blue: "#295782", magenta: "#7d3f68", cyan: "#24635b", white: "#6b5d47",
      brightBlack: "#6d5f49", brightRed: "#ad4128", brightGreen: "#4f6d1b", brightYellow: "#855c00",
      brightBlue: "#32628e", brightMagenta: "#8a4874", brightCyan: "#2b6c64", brightWhite: "#4e412f",
    },
  },
  // The classic pale green eye-care page.
  sage: {
    id: "sage", name: "Sage", tag: "eye care", scheme: "light",
    ui: {
      bg0: "#c7e6cb", bg1: "#cdeacf", bg2: "#d6eed7", bg3: "#b9dabd",
      line: "#8fb395", lineSoft: "#b2d3b6",
      fg0: "#1f3326", fg1: "#2b4232", fg2: "#3a5441", fg3: "#4a6550",
      accent: "#22613a", onAccent: "#eaf6eb", primary: "#2f6f45", onPrimary: "#eaf6eb",
      warn: "#9c3b2a", onErr: "#eaf6eb",
    },
    terminal: {
      background: "#d0ead3", foreground: "#1f3326", cursor: "#22613a", cursorAccent: "#d0ead3",
      selectionBackground: "rgba(34, 97, 58, 0.2)",
      black: "#1f3326", red: "#9c3b2a", green: "#2c6b2f", yellow: "#6f5500",
      blue: "#24557f", magenta: "#7a3f6b", cyan: "#1f6863", white: "#4f6b56",
      brightBlack: "#4f6b56", brightRed: "#a8412e", brightGreen: "#2f7032", brightYellow: "#735800",
      brightBlue: "#2a5d8a", brightMagenta: "#844575", brightCyan: "#22706a", brightWhite: "#2b4232",
    },
  },
  // Warm editorial alabaster and muted terracotta.
  linen: {
    id: "linen", name: "Linen", tag: "warm", scheme: "light",
    ui: {
      bg0: "#f4efe6", bg1: "#f9f6f0", bg2: "#fdfbf7", bg3: "#eae3d7",
      line: "#c7bca9", lineSoft: "#e2d9c9",
      fg0: "#2c241e", fg1: "#42372e", fg2: "#5c4f44", fg3: "#736558",
      accent: "#9e4829", onAccent: "#fdfbf7", primary: "#a64f2f", onPrimary: "#fdfbf7",
      warn: "#a8382b", onErr: "#fdfbf7",
    },
    terminal: {
      background: "#f7f3eb", foreground: "#2c241e", cursor: "#9e4829", cursorAccent: "#f7f3eb",
      selectionBackground: "rgba(158, 72, 41, 0.2)",
      black: "#2c241e", red: "#a8382b", green: "#466929", yellow: "#85560c",
      blue: "#2c5a82", magenta: "#84446b", cyan: "#246965", white: "#6b5e51",
      brightBlack: "#736659", brightRed: "#b53f31", brightGreen: "#4f7430", brightYellow: "#8e5d10",
      brightBlue: "#346490", brightMagenta: "#914d76", brightCyan: "#2a736f", brightWhite: "#4e4238",
    },
  },
  // Airy soft cream and crisp sapphire, inspired by Catppuccin Latte.
  latte: {
    id: "latte", name: "Latte", tag: "pastel", scheme: "light",
    ui: {
      bg0: "#eff1f5", bg1: "#f5f7fa", bg2: "#ffffff", bg3: "#e4e7ee",
      line: "#bcc0cc", lineSoft: "#dce0e8",
      fg0: "#2e3142", fg1: "#4c4f69", fg2: "#5c5f77", fg3: "#6c6f85",
      accent: "#1a5ce0", onAccent: "#ffffff", primary: "#1a5ce0", onPrimary: "#ffffff",
      warn: "#c01c3d", onErr: "#ffffff",
    },
    terminal: {
      background: "#f3f5f9", foreground: "#2e3142", cursor: "#1a5ce0", cursorAccent: "#f3f5f9",
      selectionBackground: "rgba(26, 92, 224, 0.2)",
      black: "#2e3142", red: "#c01c3d", green: "#2f7220", yellow: "#875a05",
      blue: "#1b5bd6", magenta: "#7c32c8", cyan: "#106e7a", white: "#64677c",
      brightBlack: "#696c82", brightRed: "#c92445", brightGreen: "#357c25", brightYellow: "#916108",
      brightBlue: "#2264df", brightMagenta: "#873cd1", brightCyan: "#147683", brightWhite: "#4c4f69",
    },
  },
  // Classic Solarized Light ivory and deep slate ink.
  solarized: {
    id: "solarized", name: "Solarized", tag: "eye care", scheme: "light",
    ui: {
      bg0: "#eee8d5", bg1: "#f6f0de", bg2: "#fdf6e3", bg3: "#e4ddc8",
      line: "#bdb59f", lineSoft: "#dcd5c0",
      fg0: "#073642", fg1: "#264d57", fg2: "#475c63", fg3: "#586e75",
      accent: "#1a689e", onAccent: "#fdf6e3", primary: "#1a689e", onPrimary: "#fdf6e3",
      warn: "#b82a27", onErr: "#fdf6e3",
    },
    terminal: {
      background: "#fdf6e3", foreground: "#073642", cursor: "#1a689e", cursorAccent: "#fdf6e3",
      selectionBackground: "rgba(26, 104, 158, 0.2)",
      black: "#073642", red: "#c02925", green: "#566c00", yellow: "#876100",
      blue: "#1b6b9f", magenta: "#a82d6a", cyan: "#19726a", white: "#617175",
      brightBlack: "#667476", brightRed: "#c9361e", brightGreen: "#5e7500", brightYellow: "#8f6800",
      brightBlue: "#2072a8", brightMagenta: "#5d62b0", brightCyan: "#1e7971", brightWhite: "#38565f",
    },
  },
  // Nordic cool ice-mist and fjord slate-blue.
  mist: {
    id: "mist", name: "Mist", tag: "cool", scheme: "light",
    ui: {
      bg0: "#edf1f5", bg1: "#f4f7fa", bg2: "#fafcfe", bg3: "#e1e7ee",
      line: "#b8c3d0", lineSoft: "#d7e0ea",
      fg0: "#202a36", fg1: "#334152", fg2: "#4b5c70", fg3: "#5f7186",
      accent: "#2f5f91", onAccent: "#fafcfe", primary: "#2f5f91", onPrimary: "#fafcfe",
      warn: "#b33942", onErr: "#fafcfe",
    },
    terminal: {
      background: "#f2f5f8", foreground: "#202a36", cursor: "#2f5f91", cursorAccent: "#f2f5f8",
      selectionBackground: "rgba(47, 95, 145, 0.2)",
      black: "#202a36", red: "#b33942", green: "#356d42", yellow: "#845d12",
      blue: "#2d5d8e", magenta: "#7e4884", cyan: "#1d6b75", white: "#5d6e80",
      brightBlack: "#5f7082", brightRed: "#bf424b", brightGreen: "#3c7749", brightYellow: "#8c6416",
      brightBlue: "#35679b", brightMagenta: "#8a5291", brightCyan: "#22747e", brightWhite: "#3d4d60",
    },
  },
  // Warm rose-ivory and muted rosewood, inspired by Rosé Pine Dawn.
  dawn: {
    id: "dawn", name: "Dawn", tag: "soft", scheme: "light",
    ui: {
      bg0: "#f2eae1", bg1: "#f7f1ea", bg2: "#faf4ed", bg3: "#e8ded3",
      line: "#c7b8ab", lineSoft: "#e0d5ca",
      fg0: "#352e4a", fg1: "#4a4263", fg2: "#5c5375", fg3: "#6f6687",
      accent: "#99455e", onAccent: "#faf4ed", primary: "#286983", onPrimary: "#faf4ed",
      warn: "#a83b58", onErr: "#faf4ed",
    },
    terminal: {
      background: "#faf4ed", foreground: "#352e4a", cursor: "#99455e", cursorAccent: "#faf4ed",
      selectionBackground: "rgba(153, 69, 94, 0.2)",
      black: "#352e4a", red: "#a83b58", green: "#266680", yellow: "#8c5812",
      blue: "#3a6684", magenta: "#785399", cyan: "#944950", white: "#6d6482",
      brightBlack: "#726987", brightRed: "#b54461", brightGreen: "#2d708b", brightYellow: "#945f18",
      brightBlue: "#42708f", brightMagenta: "#845ea6", brightCyan: "#a1545b", brightWhite: "#575279",
    },
  },
};

export const DEFAULT_DARK_THEME: ThemeId = "graphite";
export const DEFAULT_LIGHT_THEME: ThemeId = "paper";

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

// "#c6e26a" -> "198 226 106", the triplet form global.css uses so
// `rgb(var(--x) / <alpha>)` works in Tailwind and inline styles.
export function hexToTriplet(hex: string): string {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16)).join(" ");
}

// The CSS custom properties a theme sets. The legacy aliases in global.css
// point at these, so they follow.
export function themeCssVariables(theme: ThemeDefinition): Record<string, string> {
  const ui = theme.ui;
  const triplets: Record<string, string> = {
    "--color-bg-0": ui.bg0, "--color-bg-1": ui.bg1, "--color-bg-2": ui.bg2, "--color-bg-3": ui.bg3,
    "--color-line": ui.line, "--color-line-soft": ui.lineSoft,
    "--color-fg-0": ui.fg0, "--color-fg-1": ui.fg1, "--color-fg-2": ui.fg2, "--color-fg-3": ui.fg3,
    "--color-accent": ui.accent, "--color-on-accent": ui.onAccent,
    "--color-primary": ui.primary, "--color-on-primary": ui.onPrimary,
    "--color-focus": ui.accent, "--color-ok": ui.accent, "--color-info": ui.accent,
    "--color-warn": ui.warn, "--color-err": ui.warn, "--color-on-err": ui.onErr,
    "--color-violet": ui.fg2,
    "--color-term-bg": theme.terminal.background, "--color-term-fg": theme.terminal.foreground,
    "--color-term-accent": theme.terminal.cursor,
  };
  return Object.fromEntries(Object.entries(triplets).map(([name, hex]) => [name, hexToTriplet(hex)]));
}

// Light terminals: programs that assume a dark background print pale
// colours and SGR 2 dim text (which xterm divides by 2 -> 3.0:1 at ratio 6).
// Lifting to 6 keeps normal truecolor razor-sharp and dim text clearly legible.
export function terminalMinimumContrast(theme: ThemeDefinition): number {
  return relativeLuminance(theme.terminal.background) > 0.5 ? 6 : 1;
}

// WCAG 2 relative luminance and contrast ratio, for the picker's checks and tests.
export function relativeLuminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.replace("#", "").slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The saved choice: a theme, or "system", where the device's light or dark
// setting picks one of a pair (Paper and Graphite unless changed).
export type Theme = ThemeId | "system";
export type SystemThemes = { light: ThemeId; dark: ThemeId };
export const DEFAULT_SYSTEM_THEMES: SystemThemes = { light: DEFAULT_LIGHT_THEME, dark: DEFAULT_DARK_THEME };

// Before there were themes the choice was "light" or "dark".
export function parseTheme(value: unknown): Theme {
  if (value === "light") return DEFAULT_LIGHT_THEME;
  if (value === "dark") return DEFAULT_DARK_THEME;
  return value === "system" || isThemeId(value) ? value : "system";
}

export function parseSystemThemes(value: string | null): SystemThemes {
  try {
    const parsed = value ? JSON.parse(value) : null;
    return {
      light: isThemeId(parsed?.light) ? parsed.light : DEFAULT_SYSTEM_THEMES.light,
      dark: isThemeId(parsed?.dark) ? parsed.dark : DEFAULT_SYSTEM_THEMES.dark,
    };
  } catch {
    return DEFAULT_SYSTEM_THEMES;
  }
}

export function resolveThemeId(theme: Theme, system: ThemeScheme, pair: SystemThemes): ThemeId {
  return theme === "system" ? pair[system] : theme;
}

// Offdesk Precision v3 customizable brand accent presets (applied via
// `data-accent` on <html> and consumed via `--color-brand` / `--color-brand-rgb`).
export const ACCENT_PRESETS = [
  "monochrome",
  "indigo",
  "blue",
  "ultramarine",
  "sky",
  "teal",
  "emerald",
  "amber",
  "orange",
  "crimson",
  "violet",
] as const;
export type AccentPreset = (typeof ACCENT_PRESETS)[number];

export const DEFAULT_ACCENT_PRESET: AccentPreset = "monochrome";

export interface AccentDefinition {
  id: AccentPreset;
  name: string;
  light: string;
  dark: string;
  onLight: string;
  onDark: string;
}

export const ACCENT_DEFINITIONS: Record<AccentPreset, AccentDefinition> = {
  monochrome: {
    id: "monochrome",
    name: "Monochrome",
    light: "#111318",
    dark: "#F2F4F8",
    onLight: "#FFFFFF",
    onDark: "#111318",
  },
  indigo: {
    id: "indigo",
    name: "Indigo",
    light: "#4F46E5",
    dark: "#6366F1",
    onLight: "#FFFFFF",
    onDark: "#FFFFFF",
  },
  blue: {
    id: "blue",
    name: "Blue",
    light: "#2563EB",
    dark: "#3B82F6",
    onLight: "#FFFFFF",
    onDark: "#FFFFFF",
  },
  ultramarine: {
    id: "ultramarine",
    name: "Ultramarine",
    light: "#2452FF",
    dark: "#4D73FF",
    onLight: "#FFFFFF",
    onDark: "#FFFFFF",
  },
  sky: {
    id: "sky",
    name: "Sky",
    light: "#0284C7",
    dark: "#38BDF8",
    onLight: "#FFFFFF",
    onDark: "#0B1114",
  },
  teal: {
    id: "teal",
    name: "Teal",
    light: "#0D9488",
    dark: "#2DD4BF",
    onLight: "#FFFFFF",
    onDark: "#0B1114",
  },
  emerald: {
    id: "emerald",
    name: "Emerald",
    light: "#059669",
    dark: "#34D399",
    onLight: "#FFFFFF",
    onDark: "#0B1114",
  },
  amber: {
    id: "amber",
    name: "Amber",
    light: "#D97706",
    dark: "#F59E0B",
    onLight: "#FFFFFF",
    onDark: "#111318",
  },
  orange: {
    id: "orange",
    name: "Orange",
    light: "#EA580C",
    dark: "#FB923C",
    onLight: "#FFFFFF",
    onDark: "#111318",
  },
  crimson: {
    id: "crimson",
    name: "Crimson",
    light: "#E11D48",
    dark: "#F43F5E",
    onLight: "#FFFFFF",
    onDark: "#FFFFFF",
  },
  violet: {
    id: "violet",
    name: "Violet",
    light: "#7C3AED",
    dark: "#A78BFA",
    onLight: "#FFFFFF",
    onDark: "#111318",
  },
};

export function isAccentPreset(value: unknown): value is AccentPreset {
  return typeof value === "string" && (ACCENT_PRESETS as readonly string[]).includes(value);
}

export function parseAccentPreset(value: unknown): AccentPreset {
  return isAccentPreset(value) ? value : DEFAULT_ACCENT_PRESET;
}
