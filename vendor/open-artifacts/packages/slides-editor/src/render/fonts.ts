/**
 * Loads the deck's typefaces (`deck.json` `faces`) into a document: Google
 * Fonts stylesheets as `<link>`s, uploaded or installed files as
 * `@font-face` rules. Idempotent per document; faces that leave the index are
 * removed.
 */

import { isFontHref, type DeckFace, type DeckFaceFile } from '@openartifactsai/slides-core';
import { watchFonts, type FontRequest } from './recover-fonts.ts';

const MARK = 'data-open-artifacts-face';

/** CSS string literal. */
function quote(text: string): string {
  return `"${text.replace(/["\\]/g, '\\$&')}"`;
}

export function localFonts(face: DeckFace): readonly DeckFaceFile[] {
  return face.files?.length ? face.files : face.src ? [{ src: face.src }] : [];
}

/** The `@font-face` rule of a face backed by a file (optional weight/style/stretch descriptors). */
export function fontFaceRule(face: DeckFace, url: string, variant?: Pick<DeckFaceFile, 'weight' | 'style' | 'stretch'>): string {
  const extra: string[] = [];
  if (variant?.weight !== undefined) extra.push(`font-weight:${variant.weight}`);
  if (variant?.style) extra.push(`font-style:${variant.style}`);
  if (variant?.stretch) extra.push(`font-stretch:${variant.stretch}`);
  return `@font-face{font-family:${quote(face.family)};src:url(${quote(url)});${extra.length ? `${extra.join(';')};` : ''}font-display:swap}`;
}

/** Brings a document's face elements in line with the deck's faces. */
export function syncDeckFonts(faces: Readonly<Record<string, DeckFace>>, resolveSrc: (src: string) => string, doc: Document = document): void {
  const requests = new Map<string, FontRequest>();
  const wanted = new Map<string, () => HTMLElement>();
  for (const [key, face] of Object.entries(faces)) {
    if (face.href && isFontHref(face.href)) {
      const href = face.href;
      const id = JSON.stringify([key, face.family, href]);
      requests.set(id, { family: face.family, url: href, sheet: true });
      wanted.set(id, () => {
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        return link;
      });
    } else {
      for (const file of localFonts(face)) {
        const url = resolveSrc(file.src);
        const id = JSON.stringify([key, face.family, url, file.weight, file.style, file.stretch]);
        const descriptors: FontFaceDescriptors = {
          ...(file.weight !== undefined ? { weight: String(file.weight) } : {}),
          ...(file.style ? { style: file.style } : {}),
          ...(file.stretch ? { stretch: file.stretch } : {}),
        };
        requests.set(id, { family: face.family, url, sheet: false, descriptors });
        wanted.set(id, () => {
          const style = doc.createElement('style');
          style.textContent = fontFaceRule(face, url, file);
          return style;
        });
      }
    }
  }
  for (const el of Array.from(doc.head.querySelectorAll<HTMLElement>(`[${MARK}]`))) {
    const id = el.getAttribute(MARK)!;
    if (wanted.has(id)) wanted.delete(id);
    else el.remove();
  }
  for (const [id, make] of wanted) {
    const el = make();
    el.setAttribute(MARK, id);
    doc.head.appendChild(el);
  }
  watchFonts(doc, requests);
}

/** The families of the faces still loading, unquoted, each once. */
export function lateFontFamilies(faces: Iterable<{ family: string; status: string }>): string[] {
  const late = [...faces].filter((face) => face.status === 'loading').map((face) => face.family.replace(/^\s*["']|["']\s*$/g, '').trim());
  return [...new Set(late)].filter(Boolean);
}

/**
 * Resolves once the document's fonts finished loading, or after `timeout` ms
 * with the families still loading then (empty when all are in).
 */
export async function fontsReady(doc: Document = document, timeout = 4000): Promise<string[]> {
  const fonts = doc.fonts;
  if (!fonts) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), timeout);
  });
  const settled = await Promise.race([fonts.ready.then(() => 'ready' as const), late]).finally(() => clearTimeout(timer));
  return settled === 'ready' ? [] : lateFontFamilies(fonts);
}
