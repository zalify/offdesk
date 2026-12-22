/** Loads catalogued Google Web Fonts on demand by injecting deduped stylesheet links into document.head. */
import { type DocFont, type DocTheme, isWebFont, themeWebFonts, webFontCssUrl } from '@openartifactsai/docs-core';
import { useEffect } from 'react';

const loaded = new Set<string>();

/** Ensures the stylesheet for `font` is requested when it is a catalogued web font. Safe in non-DOM test environments. */
export function ensureWebFontLoaded(font: DocFont | null | undefined): void {
  if (!font || !isWebFont(font) || loaded.has(font) || typeof document === 'undefined' || !document.head) return;
  const href = webFontCssUrl(font);
  if (!href) return;
  loaded.add(font);
  const existing = document.head.querySelector(`link[data-doc-webfont="${font}"]`);
  if (existing) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.setAttribute('data-doc-webfont', font);
  document.head.appendChild(link);
}

/** Loads any web fonts currently active on the document's display settings and theme. */
export function useDocumentWebFonts(headingFont: DocFont, textFont: DocFont, theme: DocTheme | null | undefined): void {
  useEffect(() => {
    ensureWebFontLoaded(headingFont);
    ensureWebFontLoaded(textFont);
    for (const slug of themeWebFonts(theme)) ensureWebFontLoaded(slug);
  }, [headingFont, textFont, theme]);
}
