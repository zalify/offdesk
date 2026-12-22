import { uiFormat, uiLocale, uiText } from '../language.ts';
export { uiFormat, uiText };

/** A short "5m ago" style time. */
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 60) return uiText('just now');
  if (seconds < 3600) return uiFormat`${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return uiFormat`${Math.floor(seconds / 3600)}h ago`;
  return new Date(iso).toLocaleDateString(uiLocale('') || undefined);
}
