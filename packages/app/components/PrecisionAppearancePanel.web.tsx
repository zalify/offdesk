import React from "react";
import { Check, Globe, Monitor, Moon, MousePointerClick, Sun, Terminal } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n, type LocalePreference, type MessageKey } from "@/lib/i18n";
import {
  useSidebarHoverPreferences,
  writeSidebarHoverPreferences,
} from "@/lib/sidebarHoverPreferences";
import {
  SectionCard,
  SegmentedControl,
  SegmentedControlItem,
  SelectableCard,
  Switch,
} from "@/components/odk-ui";

import type { AccentPreset } from "@/lib/themes";
import { AGENT_AVATARS } from "@/lib/agentAvatars";
import {
  AGENT_AVATAR_SETS,
  BLOUB_MATERIALS,
  BLOUB_PREVIEW_SAMPLES,
  GLASS_AVATARS,
  saveAgentAvatarSet,
  saveBloubDefaultMaterial,
  useAgentAvatarSet,
} from "@/lib/agentAvatarSets";
import { AgentBloub } from "./AgentBloub.web";
import { AgentGlass } from "./AgentGlass.web";
export type PrecisionAppearanceMode = "system" | "light" | "dark";
export type PrecisionAccentId = AccentPreset;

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
    id: "monochrome",
    labelKey: "settings.accent.monochrome",
    swatch: "#111318",
    swatchSecondary: "#F2F4F8",
    duotone: true,
  },
  {
    id: "indigo",
    labelKey: "settings.accent.indigo",
    swatch: "#4F46E5",
    swatchSecondary: "#6366F1",
  },
  {
    id: "blue",
    labelKey: "settings.accent.blue",
    swatch: "#2563EB",
    swatchSecondary: "#3B82F6",
  },
  {
    id: "ultramarine",
    labelKey: "settings.accent.ultramarine",
    swatch: "#2452FF",
    swatchSecondary: "#4D73FF",
  },
  {
    id: "sky",
    labelKey: "settings.accent.sky",
    swatch: "#0284C7",
    swatchSecondary: "#38BDF8",
  },
  {
    id: "teal",
    labelKey: "settings.accent.teal",
    swatch: "#0D9488",
    swatchSecondary: "#2DD4BF",
  },
  {
    id: "emerald",
    labelKey: "settings.accent.emerald",
    swatch: "#059669",
    swatchSecondary: "#34D399",
  },
  {
    id: "amber",
    labelKey: "settings.accent.amber",
    swatch: "#D97706",
    swatchSecondary: "#F59E0B",
  },
  {
    id: "orange",
    labelKey: "settings.accent.orange",
    swatch: "#EA580C",
    swatchSecondary: "#FB923C",
  },
  {
    id: "crimson",
    labelKey: "settings.accent.crimson",
    swatch: "#E11D48",
    swatchSecondary: "#F43F5E",
  },
  {
    id: "violet",
    labelKey: "settings.accent.violet",
    swatch: "#7C3AED",
    swatchSecondary: "#A78BFA",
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
  const { locale, localePreference, setLocalePreference, t } = useI18n();
  const avatarSetChoice = useAgentAvatarSet();
  const avatarSet = avatarSetChoice.set;
  const { hoverSwitch } = useSidebarHoverPreferences();

  return (
    <SectionCard
      role="region"
      data-testid="precision-appearance-panel"
      aria-label={t("settings.appearanceTitle")}
      className={cn("text-foreground", className)}
      title={t("settings.appearanceTitle")}
      description={
        <>
          {t("settings.appearanceMode")} · {t("settings.accentTheme")} ·{" "}
          {t("settings.language")}
        </>
      }
      panelClassName="gap-5"
    >
      {/* Language segmented switcher */}
      <div className="flex flex-col gap-2">
        <span
          id="precision-language-label"
          className="flex items-center gap-1.5 font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
        >
          <Globe size={13} strokeWidth={1.75} aria-hidden="true" />
          {t("settings.language")}
        </span>
        <SegmentedControl
          role="radiogroup"
          aria-labelledby="precision-language-label"
          className="grid w-full grid-cols-3"
        >
          {LOCALE_OPTIONS.map((option) => {
            const selected = localePreference === option.value;
            return (
              <SegmentedControlItem
                key={option.value}
                role="radio"
                aria-checked={selected}
                data-checked={selected ? "" : undefined}
                data-testid={`locale-option-${option.value}`}
                onClick={() => setLocalePreference(option.value)}
                className="min-h-[34px] truncate text-[12.5px]"
              >
                {t(option.labelKey)}
              </SegmentedControlItem>
            );
          })}
        </SegmentedControl>
      </div>

      {/* Appearance mode segmented switcher */}
      <div className="flex flex-col gap-2">
        <span
          id="precision-appearance-mode-label"
          className="flex items-center gap-1.5 font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
        >
          {t("settings.appearanceMode")}
        </span>
        <SegmentedControl
          role="radiogroup"
          aria-labelledby="precision-appearance-mode-label"
          className="grid w-full grid-cols-3"
        >
          {APPEARANCE_OPTIONS.map(({ value, labelKey, Icon }) => {
            const selected = appearance === value;
            return (
              <SegmentedControlItem
                key={value}
                role="radio"
                aria-checked={selected}
                data-checked={selected ? "" : undefined}
                data-testid={`appearance-option-${value}`}
                onClick={() => onAppearanceChange(value)}
                className="min-h-[34px] text-[12.5px]"
              >
                <Icon size={13} strokeWidth={1.8} />
                <span>{t(labelKey)}</span>
              </SegmentedControlItem>
            );
          })}
        </SegmentedControl>
      </div>

      {/* 5 Accent Theme options */}
      <div className="flex flex-col gap-2">
        <span
          id="precision-accent-label"
          className="flex items-center gap-1.5 font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
        >
          {t("settings.accentTheme")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="precision-accent-label"
          className="grid grid-cols-[repeat(auto-fit,minmax(104px,1fr))] gap-2"
        >
          {ACCENT_OPTIONS.map((option) => {
            const selected = accent === option.id;
            const swatchBg = option.duotone
              ? `linear-gradient(135deg, ${option.swatch} 50%, ${option.swatchSecondary} 50%)`
              : `linear-gradient(135deg, ${option.swatch} 0%, ${option.swatchSecondary} 100%)`;

            return (
              <SelectableCard
                key={option.id}
                selected={selected}
                role="radio"
                aria-checked={selected}
                data-testid={`accent-card-${option.id}`}
                onClick={() => onAccentChange(option.id)}
                className="min-h-[44px]"
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border-outline"
                    style={{ background: swatchBg }}
                  />
                  <span
                    className={cn(
                      "truncate font-sans text-[12.5px]",
                      selected ? "font-semibold" : "font-medium",
                    )}
                  >
                    {t(option.labelKey)}
                  </span>
                </span>
                {selected ? (
                  <Check
                    size={14}
                    strokeWidth={2.5}
                    className="shrink-0 text-brand"
                    aria-hidden="true"
                  />
                ) : null}
              </SelectableCard>
            );
          })}
        </div>
      </div>

      {/* Which set of portraits every Agent is drawn in */}
      <div className="flex flex-col gap-2">
        <span
          id="precision-avatar-set-label"
          className="flex items-center gap-1.5 font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
        >
          {t("settings.agentAvatarSet")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="precision-avatar-set-label"
          className="grid grid-cols-1 gap-2 @md:grid-cols-3"
        >
          {AGENT_AVATAR_SETS.map((option) => {
            const selected = avatarSet === option.id;
            return (
              <SelectableCard
                key={option.id}
                selected={selected}
                role="radio"
                aria-checked={selected}
                data-testid={`avatar-set-card-${option.id}`}
                onClick={() => void saveAgentAvatarSet(option.id)}
                className="items-start"
              >
                <span className="flex min-w-0 flex-col gap-2">
                  <span aria-hidden="true" className="flex shrink-0 gap-1">
                    {[0, 1, 2].map((n) => (
                      <span key={n} className="block size-8 overflow-hidden rounded-lg">
                        {option.id === "glass" ? (
                          <AgentGlass def={GLASS_AVATARS[n]} />
                        ) : option.id === "bloub" ? (
                          <AgentBloub def={BLOUB_PREVIEW_SAMPLES[n]!} state="static" />
                        ) : (
                          <img src={AGENT_AVATARS[n].src} alt="" draggable={false} className="block size-full" />
                        )}
                      </span>
                    ))}
                  </span>
                  <span className={cn("truncate font-sans text-sub", selected ? "font-semibold" : "font-medium")}>
                    {locale === "zh-CN" ? option.labelZh : option.labelEn}
                  </span>
                </span>
                {selected ? (
                  <Check size={14} strokeWidth={2.5} className="shrink-0 text-brand" aria-hidden="true" />
                ) : null}
              </SelectableCard>
            );
          })}
        </div>
        {avatarSet === "bloub" ? (
          <div className="flex flex-col gap-1.5 pt-0.5">
            <span className="font-sans text-tiny font-medium text-foreground-muted">
              {locale === "zh-CN" ? "默认材质（未单独指定材质的智能体）" : "Default finish (for agents without a custom finish)"}
            </span>
            <SegmentedControl
              size="sm"
              role="radiogroup"
              aria-label={locale === "zh-CN" ? "默认材质" : "Default finish"}
              data-testid="avatar-set-bloub-material"
              className="w-full"
            >
              {BLOUB_MATERIALS.map((item) => {
                const selected = avatarSetChoice.bloubMaterial === item.id;
                return (
                  <SegmentedControlItem
                    key={item.id}
                    role="radio"
                    aria-checked={selected}
                    data-checked={selected ? "" : undefined}
                    data-testid={`avatar-set-bloub-material-${item.id}`}
                    onClick={() => void saveBloubDefaultMaterial(item.id)}
                    className="flex-1"
                  >
                    {locale === "zh-CN" ? item.labelZh : item.labelEn}
                  </SegmentedControlItem>
                );
              })}
            </SegmentedControl>
          </div>
        ) : null}
        <span className="font-sans text-xs text-foreground-muted">{t("settings.agentAvatarSetHint")}</span>
      </div>

      {/* Terminal dark-surface toggle */}
      <div className="flex items-center justify-between gap-3 border-t border-border-outline pt-3.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden="true"
            className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-outline bg-background-secondary text-foreground"
          >
            <Terminal size={14} strokeWidth={1.8} />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              id="precision-terminal-dark-label"
              className="font-sans text-[13px] font-medium text-foreground"
            >
              {t("settings.terminalAlwaysDark")}
            </span>
            <span className="font-sans text-xs text-foreground-muted">
              {t("settings.terminalAlwaysDarkHint")}
            </span>
          </div>
        </div>

        <Switch
          checked={terminalDark}
          onCheckedChange={onTerminalDarkChange}
          aria-labelledby="precision-terminal-dark-label"
          data-testid="terminal-dark-toggle"
        />
      </div>

      {/* Sidebar hover-to-switch toggle */}
      <div className="flex items-center justify-between gap-3 border-t border-border-outline pt-3.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden="true"
            className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-outline bg-background-secondary text-foreground"
          >
            <MousePointerClick size={14} strokeWidth={1.8} />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              id="precision-sidebar-hover-switch-label"
              className="font-sans text-[13px] font-medium text-foreground"
            >
              {t("settings.sidebarHoverSwitch")}
            </span>
            <span className="font-sans text-xs text-foreground-muted">
              {t("settings.sidebarHoverSwitchHint")}
            </span>
          </div>
        </div>

        <Switch
          checked={hoverSwitch}
          onCheckedChange={(checked) =>
            writeSidebarHoverPreferences({ hoverSwitch: checked })
          }
          aria-labelledby="precision-sidebar-hover-switch-label"
          data-testid="sidebar-hover-switch-toggle"
        />
      </div>
    </SectionCard>
  );
}
