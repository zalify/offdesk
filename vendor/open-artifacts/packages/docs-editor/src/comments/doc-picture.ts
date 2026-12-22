/**
 * The picture kept with a marked comment: the part of the open tab under the marks, drawn from the page as the person
 * sees it (fonts, pictures, tables, charts), without comment highlights, other people's carets or the selection.
 *
 * The doc's own exports (PDF, Word, HTML) lay the text out again on paper, not as it shows here, so the picture is taken
 * from the page itself: only the top-level blocks the box crosses are copied with their computed styles
 * (`captureHtml`), set where they are in the box, and painted through an SVG `<foreignObject>` with the page's fonts. A
 * long doc costs what the box shows, never the whole tab. What cannot be drawn that way (a video frame, a canvas from
 * another site, an embedded frame) makes the picture fail, so the comment asks to try again or to post without it,
 * never a blank or a wrong picture.
 */
import type { AnnotationBox } from '@openartifactsai/editor-kit';
import { type ShownTab, shownTab, toSpace } from './doc-space.ts';

type ExportKit = typeof import('@openartifactsai/export-kit');

let kit: Promise<ExportKit> | null = null;
const exportKit = (): Promise<ExportKit> => (kit ??= import('@openartifactsai/export-kit'));

/** Web font data one picture carries at most, characters of `data:` URL. */
const FONT_BYTES = 12 * 1024 * 1024;

let fonts: Promise<string> | null = null;
/** The page's web fonts as CSS, read once (the fonts a doc uses do not change while it is open). */
function fontCss(): Promise<string> {
  fonts ??= exportKit().then(
    k => k.documentFonts(document, FONT_BYTES).then(found => found.css),
    () => '',
  );
  return fonts;
}

/** Why a block cannot be drawn from the page, or `null` when it can. */
export function undrawable(element: Element): string | null {
  if (element.querySelector('iframe:not(.doc-hosted-frame), object, embed')) return 'An embedded page cannot be drawn into the picture.';
  if (element.querySelector('video, .doc-hosted')) return 'A video cannot be drawn into the picture.';
  for (const canvas of element.querySelectorAll('canvas')) {
    try {
      canvas.toDataURL('image/png');
    } catch {
      return 'A picture from another site cannot be drawn into the picture.';
    }
  }
  return null;
}

/** The page's background under the text (what the picture is painted on). */
function paper(shown: ShownTab): string {
  const page = shown.view.dom.closest('.doc-page') ?? shown.view.dom;
  for (let el: Element | null = page; el; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    if (color && color !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return '#ffffff';
}

/**
 * The part of the open tab in `box` (space units), `scale` pixels per unit, as a PNG. Throws when the tab is not shown
 * or something in the box cannot be drawn.
 */
export async function docPicture(box: AnnotationBox, scale: number): Promise<Blob> {
  const shown = shownTab();
  if (!shown) throw new Error('The doc is not shown.');
  const { view } = shown;
  const parts: Array<{ element: HTMLElement; at: AnnotationBox }> = [];
  for (const child of view.dom.children) {
    if (!(child instanceof HTMLElement)) continue;
    const at = toSpace(shown, child.getBoundingClientRect());
    if (at.y > box.y + box.h || at.y + at.h < box.y || at.x > box.x + box.w || at.x + at.w < box.x) continue;
    const why = undrawable(child);
    if (why) throw new Error(why);
    parts.push({ element: child, at });
  }
  const k = await exportKit();
  // Comment highlights, carets and selected cells leave the copy: the styles are read while the page is so marked,
  // which `captureHtml` does before its first wait.
  const page = view.dom.closest<HTMLElement>('.doc-page') ?? view.dom;
  page.setAttribute('data-doc-capturing', '');
  let copies: Array<Promise<string>>;
  try {
    copies = parts.map(part => k.captureHtml(part.element, 'raster', () => undefined));
  } finally {
    page.removeAttribute('data-doc-capturing');
  }
  const [htmls, css] = await Promise.all([Promise.all(copies), fontCss()]);
  const holder = document.createElement('div');
  holder.style.cssText = `position:relative;width:${box.w}px;height:${box.h}px;overflow:hidden`;
  htmls.forEach((html, index) => {
    const part = parts[index]!;
    const slot = document.createElement('div');
    slot.innerHTML = html;
    const root = slot.firstElementChild as HTMLElement | null;
    if (!root) return;
    Object.assign(root.style, { position: 'absolute', left: `${part.at.x - box.x}px`, top: `${part.at.y - box.y}px`, width: `${part.at.w}px`, margin: '0', inset: 'auto' });
    root.style.left = `${part.at.x - box.x}px`;
    root.style.top = `${part.at.y - box.y}px`;
    holder.append(root);
  });
  const markup = new XMLSerializer().serializeToString(holder);
  const svg = k.foreignObjectSvg(markup, css, { width: box.w, height: box.h, zoom: window.devicePixelRatio || 1 });
  return k.rasterize(svg, box.w, box.h, { scale, background: paper(shown) });
}
