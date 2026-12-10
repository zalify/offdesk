import React from "react";
import { Check, Globe, Monitor, Moon, Sun, Terminal } from "lucide-react";
import { colors } from "@/lib/colors";
import { useI18n, type LocalePreference, type MessageKey } from "@/lib/i18n";
import { rem } from "@/lib/rem";

export type PrecisionAppearanceMode = "system" | "light" | "dark";
export type PrecisionAccentId =
  | "indigo"
  | "teal"
  | "crimson"
  | "ultramarine"
  | "monochrome";

export interface PrecisionAppearancePanelProps {
  appearance: PrecisionAppearanceMode;
  onAppearanceChange: (mode: PrecisionAppearanceMode) => void;
  accent: PrecisionAccentId;
  onAccentChange: (accent: PrecisionAccentId) => void;
  terminalDark: boolean;
  onTerminalDarkChange: (next: boolean) => void;
  className?: string;
}

interface AccentOption {
  id: PrecisionAccentId;
  labelKey: MessageKey;
  swatch: string;
  swatchSecondary: string;
  duotone?: boolean;
}

const ACCENT_OPTIONS: readonly AccentOption[] = [
  {
    id: "indigo",
    labelKey: "settings.accent.indigo",
    swatch: "#4F46E5",
    swatchSecondary: "#818CF8",
  },
  {
    id: "teal",
    labelKey: "settings.accent.teal",
    swatch: "#0D9488",
    swatchSecondary: "#2DD4BF",
  },
  {
    id: "crimson",
    labelKey: "settings.accent.crimson",
    swatch: "#DC2626",
    swatchSecondary: "#F87171",
  },
  {
    id: "ultramarine",
    labelKey: "settings.accent.ultramarine",
    swatch: "#1D4ED8",
    swatchSecondary: "#60A5FA",
  },
  {
    id: "monochrome",
    labelKey: "settings.accent.monochrome",
    swatch: "#18181B",
    swatchSecondary: "#E4E4E7",
    duotone: true,
  },
];

const LOCALE_OPTIONS: readonly { value: LocalePreference; labelKey: MessageKey }[] = [
  { value: "system", labelKey: "settings.languageFollowSystem" },
  { value: "zh-CN", labelKey: "settings.languageZhCN" },
  { value: "en-US", labelKey: "settings.languageEnUS" },
];

const APPEARANCE_OPTIONS: readonly {
  value: PrecisionAppearanceMode;
  labelKey: MessageKey;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}[] = [
  { value: "system", labelKey: "settings.appearanceSystem", Icon: Monitor },
  { value: "light", labelKey: "settings.appearanceLight", Icon: Sun },
  { value: "dark", labelKey: "settings.appearanceDark", Icon: Moon },
];

export function PrecisionAppearancePanel({
  appearance,
  onAppearanceChange,
  accent,
  onAccentChange,
  terminalDark,
  onTerminalDarkChange,
  className,
}: PrecisionAppearancePanelProps) {
  const { localePreference, setLocalePreference, t } = useI18n();

  const sectionLabelStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontFamily: "var(--font-display)",
    fontSize: rem(12),
    fontWeight: 600,
    letterSpacing: "0.01em",
    color: colors.fg2,
  };

  const segmentedTrackStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: 3,
    padding: 3,
    borderRadius: 8,
    background: colors.bg1,
    border: `1px solid ${colors.lineSoft}`,
  };

  return (
    <section
      data-testid="precision-appearance-panel"
      aria-label={t("settings.appearanceTitle")}
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 18,
        padding: 16,
        borderRadius: 12,
        background: colors.bg2,
        border: `1px solid ${colors.lineSoft}`,
        color: colors.fg0,
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h3
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontSize: rem(15),
            fontWeight: 600,
            letterSpacing: "-0.015em",
            color: colors.fg0,
          }}
        >
          {t("settings.appearanceTitle")}
        </h3>
      </div>

      {/* Language segmented switcher */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span id="precision-language-label" style={sectionLabelStyle}>
          <Globe size={13} strokeWidth={1.75} aria-hidden="true" />
          {t("settings.language")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="precision-language-label"
          style={segmentedTrackStyle}
        >
          {LOCALE_OPTIONS.map((option) => {
            const selected = localePreference === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`locale-option-${option.value}`}
                onClick={() => setLocalePreference(option.value)}
                style={{
                  minHeight: 34,
                  padding: "0 10px",
                  borderRadius: 6,
                  border: selected ? `1px solid ${colors.line}` : "1px solid transparent",
                  background: selected ? colors.bg2 : "transparent",
                  color: selected ? colors.fg0 : colors.fg2,
                  fontFamily: "var(--font-sans)",
                  fontSize: rem(12.5),
                  fontWeight: selected ? 600 : 500,
                  cursor: "pointer",
                  boxShadow: selected ? "0 1px 2px rgb(0 0 0 / 0.08)" : "none",
                  transition: "background 120ms ease, color 120ms ease, border-color 120ms ease",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {t(option.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Appearance mode segmented switcher */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span id="precision-appearance-mode-label" style={sectionLabelStyle}>
          {t("settings.appearanceMode")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="precision-appearance-mode-label"
          style={segmentedTrackStyle}
        >
          {APPEARANCE_OPTIONS.map(({ value, labelKey, Icon }) => {
            const selected = appearance === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`appearance-option-${value}`}
                onClick={() => onAppearanceChange(value)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  minHeight: 34,
                  padding: "0 10px",
                  borderRadius: 6,
                  border: selected ? `1px solid ${colors.line}` : "1px solid transparent",
                  background: selected ? colors.bg2 : "transparent",
                  color: selected ? colors.fg0 : colors.fg2,
                  fontFamily: "var(--font-sans)",
                  fontSize: rem(12.5),
                  fontWeight: selected ? 600 : 500,
                  cursor: "pointer",
                  boxShadow: selected ? "0 1px 2px rgb(0 0 0 / 0.08)" : "none",
                  transition: "background 120ms ease, color 120ms ease, border-color 120ms ease",
                  whiteSpace: "nowrap",
                }}
              >
                <Icon size={13} strokeWidth={1.8} />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 5 Accent Theme cards */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span id="precision-accent-label" style={sectionLabelStyle}>
          {t("settings.accentTheme")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="precision-accent-label"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(104px, 1fr))",
            gap: 8,
          }}
        >
          {ACCENT_OPTIONS.map((option) => {
            const selected = accent === option.id;
            const swatchBg = option.duotone
              ? `linear-gradient(135deg, ${option.swatch} 50%, ${option.swatchSecondary} 50%)`
              : `linear-gradient(135deg, ${option.swatch} 0%, ${option.swatchSecondary} 100%)`;

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`accent-card-${option.id}`}
                onClick={() => onAccentChange(option.id)}
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  minHeight: 44,
                  padding: "8px 10px",
                  borderRadius: 8,
                  cursor: "pointer",
                  textAlign: "left",
                  background: selected ? colors.bg3 : colors.bg1,
                  border: `1px solid ${selected ? option.swatch : colors.lineSoft}`,
                  boxShadow: selected ? `0 0 0 1px ${option.swatch}` : "none",
                  color: selected ? colors.fg0 : colors.fg1,
                  transition: "border-color 120ms ease, background 120ms ease, box-shadow 120ms ease",
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: "50%",
                    flexShrink: 0,
                    background: swatchBg,
                    border: `1px solid ${colors.line}`,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#FFFFFF",
                  }}
                >
                  {selected && (
                    <Check
                      size={12}
                      strokeWidth={2.75}
                      color={option.duotone ? "#FFFFFF" : "#FFFFFF"}
                      style={{ filter: "drop-shadow(0 1px 1px rgb(0 0 0 / 0.45))" }}
                    />
                  )}
                </span>
                <span
                  style={{
                    fontFamily: "var(--font-sans)",
                    fontSize: rem(12.5),
                    fontWeight: selected ? 600 : 500,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {t(option.labelKey)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Terminal dark-surface toggle */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingTop: 14,
          borderTop: `1px solid ${colors.lineSoft}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: colors.termBg,
              color: colors.termFg,
              border: `1px solid ${colors.line}`,
              marginTop: 1,
            }}
          >
            <Terminal size={14} strokeWidth={1.8} />
          </span>
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span
              id="precision-terminal-dark-label"
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: rem(13),
                fontWeight: 500,
                color: colors.fg0,
              }}
            >
              {t("settings.terminalAlwaysDark")}
            </span>
            <span
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: rem(12),
                color: colors.fg3,
              }}
            >
              {t("settings.terminalAlwaysDarkHint")}
            </span>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={terminalDark}
          aria-labelledby="precision-terminal-dark-label"
          data-testid="terminal-dark-toggle"
          onClick={() => onTerminalDarkChange(!terminalDark)}
          style={{
            position: "relative",
            width: 42,
            height: 24,
            borderRadius: 999,
            border: `1px solid ${terminalDark ? colors.accent : colors.line}`,
            background: terminalDark ? colors.accent : colors.bg3,
            padding: 0,
            flexShrink: 0,
            cursor: "pointer",
            transition: "background 150ms ease, border-color 150ms ease",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 2,
              left: terminalDark ? 20 : 2,
              width: 18,
              height: 18,
              borderRadius: "50%",
              background: terminalDark ? colors.onAccent : colors.fg0,
              boxShadow: "0 1px 2px rgb(0 0 0 / 0.25)",
              transition: "left 150ms cubic-bezier(0.16, 1, 0.3, 1)",
            }}
          />
        </button>
      </div>
    </section>
  );
}
