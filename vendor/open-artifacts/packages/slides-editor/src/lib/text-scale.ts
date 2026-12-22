/**
 * On Android, a page follows the system text size only when it says so with
 * `<meta name="text-scale" content="scale">`; the editor page and exported
 * decks add it there, and nowhere else.
 */

/** Whether a browser with this user agent reads the text-scale meta (Android's). */
export function readsTextScale(userAgent: string): boolean {
  return /\bAndroid\b/i.test(userAgent);
}

/** Adds the text-scale meta to `page` when the browser reads it. */
export function addTextScaleMeta(page: Document, userAgent: string): void {
  if (!readsTextScale(userAgent)) return;
  const meta = page.createElement('meta');
  meta.name = 'text-scale';
  meta.content = 'scale';
  page.head.append(meta);
}

/** The same, as a script for the head of an exported page. */
export const TEXT_SCALE_SCRIPT = `/\\bAndroid\\b/i.test(navigator.userAgent)&&document.head.appendChild(Object.assign(document.createElement('meta'),{name:'text-scale',content:'scale'}))`;
