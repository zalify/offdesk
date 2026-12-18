// The strings of each language. Another language adds a file shaped like en.ts (a missing key
// is a type error) and pages under /<lang>/ that render components/pages/ with its lang.
import en from "./en";
import zh from "./zh";

export type Strings = typeof en;
export type Lang = "en" | "zh";

const all: Record<Lang, Strings> = { en, zh };
export const strings = (lang: Lang) => all[lang];

// html lang values, and each language's name in itself
export const LANG_TAGS: Record<Lang, string> = { en: "en", zh: "zh-CN" };
export const LANG_NAMES: Record<Lang, string> = { en: "English", zh: "简体中文" };

// A page of the site in a language: English at the root, Chinese under /zh ("/" is "/zh",
// "/#apps" is "/zh#apps", "/features#agents" is "/zh/features#agents")
export const localePath = (lang: Lang, path: string) => {
  if (lang === "en") return path;
  return path === "/" || path.startsWith("/#") ? `/zh${path.slice(1)}` : `/zh${path}`;
};
