/** UI text for controls, including number validation outside React. */
export interface ControlLabels {
  lang?: string;
  uiText(key: string): string;
  uiFormat(parts: TemplateStringsArray, ...args: (string | number | null | undefined)[]): string;
}

export const plainControlLabels: ControlLabels = {
  uiText: (key) => key,
  uiFormat: (parts, ...args) => parts.reduce((text, part, i) => text + String(args[i - 1] ?? '') + part),
};
