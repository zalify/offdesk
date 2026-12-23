import { hubPrefsStorage } from "./hubPrefs";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { enUS } from "./locales/en-US";
import { zhCN, type LocaleMessages, type MessageKey } from "./locales/zh-CN";

export type { LocaleMessages, MessageKey };

export const SUPPORTED_LOCALES = ["zh-CN", "en-US"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export type LocalePreference = "system" | Locale;
export type TranslationParams = Record<string, string | number>;

export const LOCALE_STORAGE_KEY = "offdesk:locale";

export const MESSAGES: Record<Locale, LocaleMessages> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

function readStorage(key: string): string | null {
  try {
    // The Hub's settings, with a first-paint copy (lib/hubPrefs.ts)
    return hubPrefsStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    hubPrefsStorage.setItem(key, value);
  } catch {
    // Ignore storage errors (private browsing, Node/SSR, quota).
  }
}

function readNavigatorLanguage(): string | undefined {
  try {
    if (typeof navigator === "undefined") return undefined;
    return navigator.language || navigator.languages?.[0];
  } catch {
    return undefined;
  }
}

export function parseLocalePreference(value: unknown): LocalePreference {
  if (value === "zh-CN" || value === "en-US" || value === "system") {
    return value;
  }
  return "system";
}

export function resolveLocale(
  pref: LocalePreference,
  navigatorLang?: string | null,
): Locale {
  if (pref === "zh-CN" || pref === "en-US") {
    return pref;
  }
  const lang = (navigatorLang ?? readNavigatorLanguage() ?? "").trim().toLowerCase();
  if (lang.startsWith("zh")) {
    return "zh-CN";
  }
  return "en-US";
}

export function translate(
  locale: Locale,
  key: MessageKey,
  params?: TranslationParams,
): string {
  const catalog = MESSAGES[locale] ?? MESSAGES["en-US"];
  const template = catalog[key] ?? MESSAGES["en-US"][key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      return String(params[name]);
    }
    return match;
  });
}

export interface I18nContextValue {
  localePreference: LocalePreference;
  locale: Locale;
  setLocalePreference: (next: LocalePreference) => void;
  t: (key: MessageKey, params?: TranslationParams) => string;
}

const defaultLocale: Locale = resolveLocale("system");

const I18nContext = createContext<I18nContextValue>({
  localePreference: "system",
  locale: defaultLocale,
  setLocalePreference: () => {},
  t: (key, params) => translate(defaultLocale, key, params),
});

export function I18nProvider({
  children,
  initialPreference,
}: {
  children: React.ReactNode;
  initialPreference?: LocalePreference;
}) {
  const [localePreference, updateLocalePreference] = useState<LocalePreference>(
    () => initialPreference ?? parseLocalePreference(readStorage(LOCALE_STORAGE_KEY)),
  );
  const [systemLang, setSystemLang] = useState<string | undefined>(readNavigatorLanguage);

  const locale = useMemo(
    () => resolveLocale(localePreference, systemLang),
    [localePreference, systemLang],
  );

  useEffect(() => {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCALE_STORAGE_KEY || event.key === null) {
        updateLocalePreference(parseLocalePreference(readStorage(LOCALE_STORAGE_KEY)));
      }
    };
    const onLanguageChange = () => {
      setSystemLang(readNavigatorLanguage());
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("languagechange", onLanguageChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("languagechange", onLanguageChange);
    };
  }, []);

  const setLocalePreference = useCallback((next: LocalePreference) => {
    const parsed = parseLocalePreference(next);
    updateLocalePreference(parsed);
    writeStorage(LOCALE_STORAGE_KEY, parsed);
  }, []);

  const t = useCallback(
    (key: MessageKey, params?: TranslationParams) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      localePreference,
      locale,
      setLocalePreference,
      t,
    }),
    [localePreference, locale, setLocalePreference, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
