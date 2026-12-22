/** Optional translation callbacks for message delivery, independent of the view layer. */
export interface MessageLabels {
  uiText(key: string): string;
  uiFormat(parts: TemplateStringsArray, ...values: (string | number | null | undefined)[]): string;
}

export const plainLabels: MessageLabels = {
  uiText: String,
  uiFormat: (parts, ...values) => parts.reduce((result, suffix, i) => result + (values[i - 1] ?? '') + suffix),
};
