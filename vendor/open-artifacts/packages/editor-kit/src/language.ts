type Slot = string | number | null | undefined;

export interface KitLanguage {
  uiText(text: string): string;
  uiFormat(parts: TemplateStringsArray, ...values: Slot[]): string;
  uiLocale(fallback?: string): string;
}

// Each editor has its own document. Install the editor's formatter before importing the kit's views and
// controllers, some of which prepare labels when their modules load.
let language: KitLanguage | undefined;

export function setKitLanguage(adapter: KitLanguage | undefined): void {
  language = adapter;
}

export const uiText = (text: string): string => language?.uiText(text) ?? text;
export const uiLocale = (fallback = 'en-US'): string => language?.uiLocale(fallback) ?? fallback;

export function uiFormat(parts: TemplateStringsArray, ...values: Slot[]): string {
  if (language) return language.uiFormat(parts, ...values);
  return values.reduce<string>((text, value, index) => text + (value ?? '') + parts[index + 1], parts[0]);
}
