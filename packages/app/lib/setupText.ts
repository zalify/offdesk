// The desktop app's first run, in the person's language. Its text sits beside the
// markup as `tr(English, 简体中文)`; both are read together when a step changes.

import { useCallback } from "react";
import { useI18n } from "./i18n";

export type SetupText = (en: string, zh: string) => string;

export const setupText = (isZh: boolean): SetupText => (en, zh) => (isZh ? zh : en);

export function useSetupText(): SetupText {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return useCallback((en: string, zh: string) => (isZh ? zh : en), [isZh]);
}
