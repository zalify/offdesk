import { uiLabel, type UiLabelValues } from '../i18n/ui-labels.ts';

/** A control's built-in words in the page's language, or `fallback` with its `{values}` put in. */
export function useLabel(key: string, fallback: string, values: UiLabelValues = {}): string {
  return uiLabel(key, values) ?? fallback.replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
}
