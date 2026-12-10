import { describe, expect, it } from "vitest";
import {
  MESSAGES,
  SUPPORTED_LOCALES,
  parseLocalePreference,
  resolveLocale,
  translate,
  type MessageKey,
} from "./i18n";
import { enUS } from "./locales/en-US";
import { zhCN } from "./locales/zh-CN";

describe("locale catalogs", () => {
  it("keeps exact key parity between zh-CN and en-US", () => {
    const zhKeys = Object.keys(zhCN).sort();
    const enKeys = Object.keys(enUS).sort();
    expect(zhKeys).toEqual(enKeys);
    expect(zhKeys.length).toBeGreaterThan(0);
  });

  it("has non-empty translations and matching interpolation placeholders across locales", () => {
    const placeholderRe = /\{(\w+)\}/g;
    const extractPlaceholders = (text: string) =>
      [...text.matchAll(placeholderRe)].map((m) => m[1]).sort();

    for (const key of Object.keys(zhCN) as MessageKey[]) {
      for (const locale of SUPPORTED_LOCALES) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale}:${key}`).toBeTruthy();
        expect(value.trim().length, `${locale}:${key} trimmed`).toBeGreaterThan(0);
      }
      expect(
        extractPlaceholders(zhCN[key]),
        `placeholders for ${key}`,
      ).toEqual(extractPlaceholders(enUS[key]));
    }
  });

  it("includes all required domain keys", () => {
    const requiredKeys: MessageKey[] = [
      "nav.chat",
      "nav.tasks",
      "nav.docsCanvas",
      "nav.files",
      "nav.settings",
      "nav.searchPlaceholder",
      "stage.canvas",
      "stage.doc",
      "stage.task",
      "stage.files",
      "stage.terminal",
      "confirm.approvalRequired",
      "confirm.runCommand",
      "confirm.approve",
      "confirm.decline",
      "confirm.allowSession",
      "tasks.all",
      "tasks.personalLocal",
      "tasks.moveToCloud",
      "tasks.startChat",
      "tasks.openChat",
      "tasks.defaultRefHint",
      "relay.direct",
      "relay.encrypted",
      "relay.autoSwitch",
      "relay.remoteApproval",
      "relay.notConnected",
      "files.filterPlaceholder",
      "files.referenceInChat",
      "files.startAgentHere",
      "files.openInTerminal",
      "settings.appearanceTitle",
      "settings.language",
      "settings.languageFollowSystem",
      "settings.appearanceMode",
      "settings.accentTheme",
      "settings.terminalAlwaysDark",
      "settings.accent.indigo",
      "settings.accent.teal",
      "settings.accent.crimson",
      "settings.accent.ultramarine",
      "settings.accent.monochrome",
    ];
    for (const key of requiredKeys) {
      expect(zhCN[key], `zh-CN:${key}`).toBeTruthy();
      expect(enUS[key], `en-US:${key}`).toBeTruthy();
    }
  });
});

describe("resolveLocale & parseLocalePreference", () => {
  it("parses stored preferences safely", () => {
    expect(parseLocalePreference("zh-CN")).toBe("zh-CN");
    expect(parseLocalePreference("en-US")).toBe("en-US");
    expect(parseLocalePreference("system")).toBe("system");
    expect(parseLocalePreference(null)).toBe("system");
    expect(parseLocalePreference(undefined)).toBe("system");
    expect(parseLocalePreference("fr-FR")).toBe("system");
  });

  it("honors explicit locale preferences regardless of navigator language", () => {
    expect(resolveLocale("zh-CN", "en-US")).toBe("zh-CN");
    expect(resolveLocale("en-US", "zh-CN")).toBe("en-US");
  });

  it("resolves system preference from navigator language", () => {
    expect(resolveLocale("system", "zh-CN")).toBe("zh-CN");
    expect(resolveLocale("system", "zh-Hans")).toBe("zh-CN");
    expect(resolveLocale("system", "zh-TW")).toBe("zh-CN");
    expect(resolveLocale("system", "ZH")).toBe("zh-CN");
    expect(resolveLocale("system", "en-US")).toBe("en-US");
    expect(resolveLocale("system", "en-GB")).toBe("en-US");
    expect(resolveLocale("system", "ja-JP")).toBe("en-US");
    expect(resolveLocale("system", "")).toBe("en-US");
    expect(resolveLocale("system", null)).toBe("en-US");
  });
});

describe("translate", () => {
  it("returns localized strings for zh-CN and en-US", () => {
    expect(translate("zh-CN", "nav.chat")).toBe("对话");
    expect(translate("en-US", "nav.chat")).toBe("Chat");
    expect(translate("zh-CN", "settings.languageFollowSystem")).toBe("跟随系统");
    expect(translate("en-US", "settings.languageFollowSystem")).toBe("Follow System");
  });

  it("interpolates string and numeric parameters", () => {
    expect(
      translate("zh-CN", "confirm.runCommandPrompt", { command: "rm -rf dist" }),
    ).toBe("允许运行命令「rm -rf dist」？");
    expect(
      translate("en-US", "confirm.runCommandPrompt", { command: "rm -rf dist" }),
    ).toBe("Allow running “rm -rf dist”?");
    expect(translate("zh-CN", "tasks.count", { count: 12 })).toBe("12 项任务");
    expect(translate("en-US", "tasks.count", { count: 12 })).toBe("12 tasks");
    expect(translate("en-US", "tasks.count", { count: 0 })).toBe("0 tasks");
  });

  it("preserves unresolved placeholders when params are missing or partial", () => {
    expect(translate("en-US", "tasks.count")).toBe("{count} tasks");
    expect(translate("en-US", "tasks.count", {})).toBe("{count} tasks");
  });
});
