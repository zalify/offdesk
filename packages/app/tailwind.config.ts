import type { Config } from "tailwindcss";

const colorVar = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

export default {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./components/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  darkMode: "class",
  important: "html",
  theme: {
    extend: {
      colors: {
        background: colorVar("--color-background"),
        "background-secondary": colorVar("--color-background-secondary"),
        surface: colorVar("--color-surface"),
        "surface-hover": colorVar("--color-surface-hover"),
        foreground: colorVar("--color-foreground"),
        "foreground-secondary": colorVar("--color-foreground-secondary"),
        "foreground-muted": colorVar("--color-foreground-muted"),
        accent: colorVar("--color-accent"),
        "accent-dim": colorVar("--color-accent-dim"),
        danger: colorVar("--color-danger"),
        warning: colorVar("--color-warning"),
        success: colorVar("--color-success"),
        border: colorVar("--color-border"),
        "border-active": colorVar("--color-border-active"),
        "on-accent": colorVar("--color-on-accent"),
        primary: colorVar("--color-primary"),
        "on-primary": colorVar("--color-on-primary"),
        brand: colorVar("--color-brand-rgb"),
        "on-brand": colorVar("--color-on-brand-rgb"),
        "brand-soft": "rgb(var(--color-brand-rgb) / 0.10)",
        "border-outline": colorVar("--color-line-soft"),
        white: "#ffffff",
      },
      fontFamily: {
        display: [
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Text",
          "PingFang SC",
          "Hiragino Sans GB",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        sans: [
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Text",
          "PingFang SC",
          "Hiragino Sans GB",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        mono: ["Geist Mono", "JetBrains Mono", "Offdesk Terminal Symbols", "ui-monospace", "monospace"],
      },
      boxShadow: {
        // Exact Coss UI whisper-light shadow scale (overrides heavier NativeWind defaults)
        xs: "0 1px 2px 0 rgb(0 0 0 / 0.03)",
        sm: "0 1px 2px 0 rgb(0 0 0 / 0.04)",
        DEFAULT: "0 1px 3px 0 rgb(0 0 0 / 0.05), 0 1px 2px -1px rgb(0 0 0 / 0.03)",
        md: "0 4px 12px -2px rgb(0 0 0 / 0.06), 0 1px 2px 0 rgb(0 0 0 / 0.03)",
        lg: "0 10px 24px -4px rgb(0 0 0 / 0.08), 0 2px 6px -2px rgb(0 0 0 / 0.04)",
        xl: "0 16px 36px -6px rgb(0 0 0 / 0.12), 0 4px 10px -4px rgb(0 0 0 / 0.05)",
        "2xl": "0 24px 56px -8px rgb(0 0 0 / 0.16), 0 4px 12px -4px rgb(0 0 0 / 0.06)",
      },
    },
  },
  plugins: [],
} satisfies Config;
