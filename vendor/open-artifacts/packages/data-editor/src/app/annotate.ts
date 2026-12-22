/**
 * Drawing on the dashboard in comment mode: the Data surface of the shared annotation tools
 * (`@openartifactsai/editor-kit`, annotate/surface.ts), and the place every dashboard comment records for the agent.
 *
 * - Space: the page as it is laid out now, in CSS pixels from the top-left corner of `#dash-root`:
 *   `{kind: 'dashboard', unit: 'px', width: <its width now>, at: {file: 'files/index.html', tab, filters,
 *   'data as of', showing}}`, with no height (the page grows). `at` says what the person was looking at: the tab
 *   panel shown (its id), the filters they had changed from the page's defaults (`season=winter; region=EMEA`), when
 *   the data was last loaded, and a past version when one shows (`history/3`). Marks belong where the file, the tab and
 *   the version shown are the same ({@link sameDashboardSpace}): a new width, other filters or fresher data leave them
 *   where their thing is.
 * - Camera: the layer the marks are drawn on fills the window (the comment layer's box), so the camera is where
 *   `#dash-root` is on screen, at zoom 1; it follows the scroll.
 * - Marks always hang on a thing (`anchorOf`): the smallest card, chart, table, value or heading whose box holds them,
 *   or one whose box they match more closely, else the one their centre is in, else the page. The kit draws posted
 *   marks scaled from that thing's box then to its box now, so they ride with it when the grid reflows or a filter
 *   changes the layout, and shows the picture instead once its shape changed by more than a quarter.
 * - Targets: the page's own things with the ids its file gives them (`traffic`, else a selector), and inside a chart
 *   the parts its scripts bound data to (a bar or a point, a series, an axis), and a table's rows and cells, labelled
 *   with their values: `Bicycles per bridge · bridge = Union, bikes = 468`.
 * - Picture: the region of the page as it shows, drawn from its computed HTML (`@openartifactsai/export-kit`), SVG
 *   and canvas charts included. A frame, a video or a canvas drawn from another site cannot be drawn: the picture
 *   fails (the composer offers Try again and Post without picture) rather than leaving a hole.
 */

import { captureHtml, cleanSvg, documentFonts, elementSvg, foreignObjectSvg, rasterize } from '@openartifactsai/export-kit';
import type { AnnotateSurface, AnnotationBox, AnnotationSpace, AnnotationTarget, CommentPlace } from '@openartifactsai/editor-kit';
import { getOldestDatasetUpdate, partitionUsedDatasets } from '../data/status.ts';
import { IDLE_DATASET_RUN } from '../data/query-store.ts';
import { pointAt, pointLabel } from '../page/point.ts';
import { getChangedFilterNames } from '../page/runs.ts';
import { showingOf } from '../page/shown-page.ts';
import { panelsIn } from '../page/tabs.ts';
import { useDatasets } from '../state/datasets.ts';
import { useDocument } from '../state/document.ts';
import { getShownContent, getShownInputs } from '../state/shown.ts';
import type { PageAnchor } from './comments.ts';
import { anchorOf as selectorOf, describeTarget, findTarget, inPage, kindOf, nameOf, PAGE_FILE, pickElement, readTarget, ROOT_ID } from './comment-targets.ts';

/** The space's kind. */
export const DASHBOARD_SPACE = 'dashboard';
/** Labels as long as a target's may be. */
const LABEL_CHARS = 80;
/** Slack (px) when a box is checked to hold the marks. */
const HOLD_SLACK = 2;
/** How closely the marks' box must match what a thing shows (overlap over union) to be about it. */
const AROUND_LEAST_MATCH = 0.4;
/** How far past a box (px) things still count as near it. */
const NEAR_REACH = 24;
/** Most elements looked at for one question about the page. */
const MOST_ELEMENTS = 5000;
/** Most parts of the charts and tables near a box. */
const MOST_PARTS = 200;
/** Web font data one picture carries at most, characters of `data:` URL. */
const PICTURE_FONT_BYTES = 8 * 1024 * 1024;
/** The room kept above the Ask box at the bottom of the page's scroller (the toolbar's gap above it). */
const ASK_GAP = 8;
/** Most characters of the filters in `at`. */
const FILTERS_CHARS = 200;

const SVG_NS = 'http://www.w3.org/2000/svg';
/** The kinds whose words are what a person rings (a heading's box is often the page's width). */
const WORDY = new Set(['Heading', 'Value', 'Text', 'List item']);
/** The shapes a chart draws its data with. */
const SHAPES = 'rect, circle, ellipse, path, line, polygon, polyline, image';
/** What the page cannot be drawn with: frames, videos, plug-ins. */
const UNDRAWABLE = 'iframe, frame, video, embed, object';

const round = (value: number): number => Math.round(value * 10) / 10 || 0;
const asBounds = (box: AnnotationBox): [number, number, number, number] => [round(box.x), round(box.y), round(box.w), round(box.h)];
const squash = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
const cut = (text: string, max = LABEL_CHARS): string => {
  const chars = Array.from(squash(text));
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
};
const area = (box: AnnotationBox): number => Math.max(0, box.w) * Math.max(0, box.h);
const holds = (outer: AnnotationBox, box: AnnotationBox, slack = HOLD_SLACK): boolean =>
  box.x >= outer.x - slack && box.y >= outer.y - slack && box.x + box.w <= outer.x + outer.w + slack && box.y + box.h <= outer.y + outer.h + slack;
const meets = (a: AnnotationBox, b: AnnotationBox): boolean => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
const grow = (box: AnnotationBox, by: number): AnnotationBox => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by });
const union = (a: AnnotationBox, b: AnnotationBox): AnnotationBox => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** How much two boxes overlap, over the area they take together (0 to 1). */
export function overlapShare(a: AnnotationBox, b: AnnotationBox): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const both = w * h;
  const all = area(a) + area(b) - both;
  return all > 0 ? both / all : 0;
}

/* -------------------------------------------------------------------------- */
/* The page now                                                                */
/* -------------------------------------------------------------------------- */

/** `#dash-root` when the dashboard's page shows and may be drawn on (not while it is edited by hand), else null. */
function pageRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const root = document.getElementById(ROOT_ID);
  if (root === null || getShownInputs().editing) return null;
  const rect = root.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? root : null;
}

/** Laid out and not under a hidden tab panel or `[hidden]`. */
function shows(el: Element): boolean {
  if (el.closest('[hidden]') !== null || el.getClientRects().length === 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

/** A screen rectangle in page pixels. */
function inPagePx(rect: DOMRect | { left: number; top: number; right: number; bottom: number }, origin: DOMRect): AnnotationBox {
  return { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.right - rect.left, h: rect.bottom - rect.top };
}

/** The box an element shows, page px: for words (a heading, a value, a line of text), the words; else its box. */
function shownBox(el: Element, root: Element, kind?: string): AnnotationBox {
  const origin = root.getBoundingClientRect();
  const box = inPagePx(el.getBoundingClientRect(), origin);
  if (!kind || !WORDY.has(kind) || !el.textContent?.trim()) return box;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  const words = range.getBoundingClientRect();
  if (words.width <= 0 || words.height <= 0) return box;
  const shown = inPagePx(words, origin);
  const x = Math.max(box.x, shown.x);
  const y = Math.max(box.y, shown.y);
  const right = Math.min(box.x + box.w, shown.x + shown.w);
  const bottom = Math.min(box.y + box.h, shown.y + shown.h);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : box;
}

/** The tab panel showing now (its id), or the one holding `el`; undefined on a page without tabs. */
function tabOf(root: Element, el?: Element): string | undefined {
  const panels = panelsIn(root);
  const panel = el !== undefined ? panels.find((p) => p.contains(el)) : panels.find((p) => !p.hidden);
  return panel?.id || undefined;
}

/** A filter's value in a few words. */
function valueText(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  return Array.isArray(value) ? value.map(String).join(', ') : String(value);
}

/**
 * The filters this viewer changed from the page's defaults, `season=winter; region=EMEA`, or '' for none: the page's
 * own filters and its sources', and any other the page set (`dash.setParams`), which it shows the same.
 */
export function filtersNow(): string {
  const { params } = useDatasets.getState();
  const { content } = getShownContent();
  const declared = getChangedFilterNames(content, params);
  const others = Object.keys(params).filter((name) => !Object.hasOwn(content.params, name) && !declared.includes(name) && params[name] !== null && params[name] !== undefined);
  const names = [...declared, ...others].sort();
  return cut(names.map((name) => `${name}=${valueText(params[name])}`).join('; '), FILTERS_CHARS);
}

/** When the data the page shows was loaded (its oldest source), to the minute, UTC; undefined when unknown. */
function dataAsOf(): string | undefined {
  const { datasets, requested, runs, now } = useDatasets.getState();
  const used = partitionUsedDatasets([...datasets], requested).used;
  const { at } = getOldestDatasetUpdate(used, (id) => runs.get(id) ?? IDLE_DATASET_RUN, now);
  return at === null || !Number.isFinite(at) ? undefined : `${new Date(at).toISOString().slice(0, 16)}Z`;
}

/** The dashboard's space now: its width, and the tab, filters, data time and version showing (the tab `el` is in). */
export function dashboardSpace(root: Element, el?: Element): AnnotationSpace {
  const at: Record<string, string> = { file: PAGE_FILE };
  const tab = tabOf(root, el);
  if (tab) at.tab = tab;
  const filters = filtersNow();
  if (filters) at.filters = filters;
  const asOf = dataAsOf();
  if (asOf) at['data as of'] = asOf;
  const showing = showingOf(getShownContent());
  if (showing) at.showing = showing;
  return { kind: DASHBOARD_SPACE, unit: 'px', width: Math.round(root.getBoundingClientRect().width), at };
}

/** Marks drawn in `a` belong where the page is in `b`: the same file, tab and version shown (any width, filters or data). */
export function sameDashboardSpace(a: AnnotationSpace, b: AnnotationSpace): boolean {
  const key = (s: AnnotationSpace, name: string): unknown => s.at?.[name] ?? null;
  return a.kind === b.kind && a.unit === b.unit && ['file', 'tab', 'showing'].every((name) => key(a, name) === key(b, name));
}

/* -------------------------------------------------------------------------- */
/* Things on the page                                                          */
/* -------------------------------------------------------------------------- */

/** An element as the agent finds it in the page's file: its id when it has a unique one, else a selector. */
function idOf(el: Element): string {
  if (el.id && el.ownerDocument.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return el.id;
  return selectorOf(el, el.ownerDocument);
}

interface Thing {
  el: Element;
  kind: string;
  box: AnnotationBox;
}

/** What a click could comment on (the elements a press picks), shown now, each with its box. */
function things(root: Element): Thing[] {
  const found = new Set<Element>();
  const all = root.querySelectorAll('*');
  for (let i = 0; i < all.length && i < MOST_ELEMENTS; i++) {
    const el = all[i]!;
    // Inside a drawing or a table, the press picks the chart or the table (their parts are targets of their own).
    if ((el.namespaceURI === SVG_NS && el.localName !== 'svg') || (el.closest('table') !== null && el.localName !== 'table')) continue;
    if (!inPage(el, root)) continue;
    const picked = pickElement(el, window);
    if (picked !== null && picked !== root) found.add(picked);
  }
  return [...found].filter(shows).map((el) => {
    const kind = kindOf(el, root, window);
    return { el, kind, box: shownBox(el, root, kind) };
  });
}

/** An element as a target: its id, its kind, its name or shown value, and its box. */
function elementTarget(el: Element, root: Element, kind = kindOf(el, root, window)): AnnotationTarget {
  const name = nameOf(el, kind);
  const label = cut(name || (kind === 'Page' ? (root.querySelector('h1')?.textContent ?? '') : ''));
  const box = shows(el) ? shownBox(el, root, kind) : null;
  return {
    id: el === root ? ROOT_ID : idOf(el),
    kind: kind.toLowerCase(),
    ...(label ? { label } : {}),
    ...(box ? { bounds: asBounds(box) } : {}),
  };
}

/** A datum's own value (`__data__`, which D3 sets), read without running a getter. */
function datumOf(node: Element): unknown {
  return Object.getOwnPropertyDescriptor(node, '__data__')?.value;
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
};

/** A row's key for an id: its first text (or date) field, `bridge=Union`. */
function rowKey(row: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'string' && value.trim()) return `${key}=${cut(value, 40)}`;
    if (value instanceof Date) return `${key}=${Date.prototype.toISOString.call(value).slice(0, 10)}`;
  }
  return null;
}

/** The fields every row of a series shares (`region = EMEA`), or how many rows it has. */
function seriesWords(rows: readonly unknown[]): string {
  const records = rows.filter(isRecord);
  if (records.length === 0) return `${rows.length} values`;
  const first = records[0]!;
  const same = Object.keys(first).filter((key) => {
    const value = first[key];
    return (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') && records.every((row) => row[key] === value);
  });
  return same.length ? same.map((key) => `${key} = ${String(first[key])}`).join(', ') : `${records.length} points`;
}

/** A primitive tick value in a few words. */
function tickText(value: unknown): string | null {
  if (value instanceof Date) return Date.prototype.toISOString.call(value).slice(0, 10);
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return null;
}

/**
 * The parts of a chart its scripts bound data to, near `near` (page px): each bar or point (`point`, labelled by its
 * row), each line of rows (`series`), each axis (`axis`, labelled by its first and last ticks).
 */
function chartParts(chart: Element, root: Element, near: AnnotationBox): AnnotationTarget[] {
  const chartId = idOf(chart);
  const chartName = nameOf(chart, 'Chart') || chartId;
  const parts = new Map<string, { kind: string; label: string; box: AnnotationBox }>();
  const add = (id: string, kind: string, label: string, box: AnnotationBox): void => {
    if (box.w <= 0 && box.h <= 0) return;
    const had = parts.get(id);
    parts.set(id, had ? { ...had, box: union(had.box, box) } : { kind, label, box });
  };
  const origin = root.getBoundingClientRect();
  const shapes = chart.querySelectorAll(SHAPES);
  for (let i = 0; i < shapes.length && parts.size < MOST_PARTS; i++) {
    const node = shapes[i]!;
    if (node.closest('defs, clipPath, mask, marker, pattern') !== null) continue;
    const box = inPagePx(node.getBoundingClientRect(), origin);
    if (!meets(box, near)) continue;
    const datum = datumOf(node);
    if (Array.isArray(datum) && datum.length > 1) {
      // A line or an area through a series of rows (or D3's `[key, rows]` pair from a grouping).
      const pair = datum.length === 2 && (typeof datum[0] === 'string' || typeof datum[0] === 'number') && Array.isArray(datum[1]);
      const words = pair ? `${String(datum[0])}` : seriesWords(datum);
      add(`${chartId} series ${cut(words, 60)}`, 'series', cut(`${chartName} · ${words}`), box);
      continue;
    }
    const row = pointAt(node, chart) || (isRecord(datum) ? pointLabel(datum) : '');
    if (!row) continue;
    const record = isRecord(datum) ? (isRecord(datum.data) ? datum.data : datum) : null;
    const key = record ? rowKey(record) : null;
    add(`${chartId}[${key ?? cut(row, 60)}]`, 'point', cut(`${chartName} · ${row}`), box);
  }
  // An axis: a group of ticks (what D3's axes draw), named by its ends.
  for (const group of chart.querySelectorAll('g')) {
    const ticks = [...group.children].filter((child) => child.localName === 'g' && child.classList.contains('tick'));
    if (ticks.length < 2) continue;
    const box = inPagePx(group.getBoundingClientRect(), origin);
    if (!meets(box, near)) continue;
    const values = ticks.map((tick) => tickText(datumOf(tick)) ?? squash(tick.textContent)).filter(Boolean);
    const named = squash(group.getAttribute('aria-label')) || [...group.classList].find((name) => /axis/i.test(name)) || 'axis';
    const span = values.length ? `${values[0]} to ${values.at(-1)}` : '';
    add(`${chartId} ${named}`, 'axis', cut(`${chartName} · ${named}${span ? ` ${span}` : ''}`), box);
  }
  return [...parts].map(([id, part]) => ({ id, kind: part.kind, label: part.label, bounds: asBounds(part.box) }));
}

/** A table's rows and cells near `near` (page px): `counts[bridge=Union]` and `counts[bridge=Union].bikes`. */
function tableParts(table: HTMLTableElement, root: Element, near: AnnotationBox): AnnotationTarget[] {
  const tableId = idOf(table);
  const tableName = nameOf(table, 'Table') || tableId;
  const origin = root.getBoundingClientRect();
  const header = table.tHead?.rows[0];
  const columnOf = (index: number): string => {
    const th = header?.cells[index];
    return squash(th?.getAttribute('data-field')) || squash(th?.textContent) || `column ${index + 1}`;
  };
  const keyField = table.getAttribute('data-row-key');
  const keyIndex = keyField && header ? Math.max(0, [...header.cells].findIndex((th) => th.getAttribute('data-field') === keyField)) : 0;
  const out: AnnotationTarget[] = [];
  const rows = [...table.tBodies].flatMap((body) => [...body.rows]);
  rows.forEach((row, index) => {
    if (out.length >= MOST_PARTS) return;
    const box = inPagePx(row.getBoundingClientRect(), origin);
    if (!meets(box, near) || !shows(row)) return;
    const value = squash(row.getAttribute('data-key')) || squash(row.cells[keyIndex]?.textContent);
    const id = value ? `${tableId}[${keyField ?? columnOf(keyIndex)}=${cut(value, 40)}]` : `${tableId} row ${index + 1}`;
    const named = value || `row ${index + 1}`;
    out.push({ id, kind: 'row', label: cut(`${tableName} · ${named}`), bounds: asBounds(box) });
    [...row.cells].forEach((cell, column) => {
      const cellBox = inPagePx(cell.getBoundingClientRect(), origin);
      if (!meets(cellBox, near)) return;
      const field = columnOf(column);
      out.push({ id: `${id}.${field}`, kind: 'cell', label: cut(`${tableName} · ${named} · ${field} ${squash(cell.textContent)}`), bounds: asBounds(cellBox) });
    });
  });
  return out;
}

/** The anchor of a comment on an element: its selector, with the words people and the agent read. */
function anchorFor(el: Element): PageAnchor {
  const target = readTarget(el, window);
  if (target === null) return { selector: `#${ROOT_ID}`, label: 'Page' };
  const { label, detail } = describeTarget(target);
  return { selector: target.anchor, label, detail };
}

/**
 * The thing marks drawn round `box` (page px) are about: the smallest thing whose box holds them, or a smaller one
 * whose shown box they match (overlap over union at least 0.4: a box drawn round a card a little outside it), else the
 * smallest thing their centre is in, else the page.
 */
export function holderOf<T extends { box: AnnotationBox }>(list: readonly T[], box: AnnotationBox): T | null {
  let holder: T | null = null;
  let around: { thing: T; share: number } | null = null;
  for (const thing of list) {
    if (area(thing.box) <= 0) continue;
    if (holds(thing.box, box) && (!holder || area(thing.box) < area(holder.box))) holder = thing;
    const share = overlapShare(box, thing.box);
    if (share >= AROUND_LEAST_MATCH && (!around || share > around.share)) around = { thing, share };
  }
  if (around && (!holder || area(around.thing.box) < area(holder.box))) return around.thing;
  if (holder) return holder;
  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2, w: 0, h: 0 };
  let inside: T | null = null;
  for (const thing of list) if (area(thing.box) > 0 && holds(thing.box, centre, 0) && (!inside || area(thing.box) < area(inside.box))) inside = thing;
  return inside;
}

/* -------------------------------------------------------------------------- */
/* The picture                                                                 */
/* -------------------------------------------------------------------------- */

/** The colour behind the page: the first one set on it or an element round it, else white. */
function pageBackground(root: Element): string {
  for (let el: Element | null = root; el !== null; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    if (color && color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return '#ffffff';
}

/** Refuses a region showing what cannot be drawn: a frame, a video, a plug-in, or a canvas drawn from another site. */
function checkDrawable(root: Element, area: AnnotationBox): void {
  const origin = root.getBoundingClientRect();
  for (const el of root.querySelectorAll(`${UNDRAWABLE}, canvas`)) {
    if (!shows(el) || !meets(inPagePx(el.getBoundingClientRect(), origin), area)) continue;
    if (el.localName !== 'canvas') throw new Error(`The ${el.localName} here cannot be drawn in a picture.`);
    try {
      (el as HTMLCanvasElement).toDataURL('image/png');
    } catch {
      throw new Error('A chart here is drawn from another site and cannot be drawn in a picture.');
    }
  }
}

/** Pictures addressed elsewhere that showed in the region and could not be read. */
function foreignPictures(root: Element, area: AnnotationBox): boolean {
  const origin = root.getBoundingClientRect();
  return [...root.querySelectorAll('img')].some((img) => {
    const src = img.currentSrc || img.src;
    return shows(img) && meets(inPagePx(img.getBoundingClientRect(), origin), area) && !/^(data|blob):/.test(src) && new URL(src, location.href).origin !== location.origin;
  });
}

/** A box of the page (page px) as a PNG at `scale` pixels per px: the page's computed HTML, painted by the browser. */
async function pagePicture(root: HTMLElement, box: AnnotationBox, scale: number): Promise<Blob> {
  checkDrawable(root, box);
  const background = pageBackground(root);
  const fonts = await documentFonts(document, PICTURE_FONT_BYTES);
  const width = Math.max(1, box.w);
  const height = Math.max(1, box.h);
  try {
    let missing = 0;
    const html = await captureHtml(root, 'raster', (count) => {
      missing += count;
    });
    if (missing > 0 && foreignPictures(root, box)) throw new Error('A picture here could not be read.');
    const holder = document.createElement('div');
    holder.innerHTML = html;
    const copy = holder.firstElementChild as HTMLElement | null;
    if (copy) Object.assign(copy.style, { position: 'relative', inset: 'auto', margin: '0' });
    holder.style.marginLeft = `${-box.x}px`;
    holder.style.marginTop = `${-box.y}px`;
    const svg = foreignObjectSvg(new XMLSerializer().serializeToString(holder), fonts.css, { width, height, zoom: window.devicePixelRatio || 1 });
    return await rasterize(svg, width, height, { scale, background });
  } catch (error) {
    // A browser that will not read back a canvas the page's HTML was painted on: the page rebuilt as SVG shapes.
    if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
    const origin = root.getBoundingClientRect();
    const doc = await elementSvg(root, { x: origin.left + box.x, y: origin.top + box.y, width, height }, { fontCss: fonts.css });
    cleanSvg(doc.documentElement);
    doc.documentElement.setAttribute('width', String(width));
    doc.documentElement.setAttribute('height', String(height));
    return rasterize(new XMLSerializer().serializeToString(doc), width, height, { scale, background });
  }
}

/* -------------------------------------------------------------------------- */
/* The surface                                                                 */
/* -------------------------------------------------------------------------- */

/** The Data surface of the annotation tools. */
export const dashboardAnnotate: AnnotateSurface<PageAnchor> = {
  // A press in comment mode picks the thing under it; a drag across the page makes no area comment.
  areas: false,
  shownLayer() {
    // The layer spans the window, cut to the page's scroller: what shows is the scroller less the Ask box's room.
    const layer = document.querySelector('.dash-annotate-marks')?.getBoundingClientRect();
    const content = document.querySelector<HTMLElement>('[data-dash-content]');
    if (!layer || content === null) return null;
    const rect = content.getBoundingClientRect();
    const top = rect.top + content.clientTop;
    const ask = document.querySelector('.dash-ask-box')?.getBoundingClientRect();
    const bottom = ask && ask.height > 0 ? Math.min(top + content.clientHeight, ask.top - ASK_GAP) : top + content.clientHeight;
    return { x: rect.left + content.clientLeft - layer.left, y: top - layer.top, w: content.clientWidth, h: Math.max(0, bottom - top) };
  },
  space() {
    const root = pageRoot();
    return root ? dashboardSpace(root) : null;
  },
  sameSpace: sameDashboardSpace,
  camera() {
    const root = pageRoot();
    const rect = root?.getBoundingClientRect();
    return rect ? { x: rect.left, y: rect.top, zoom: 1 } : { x: 0, y: 0, zoom: 1 };
  },
  anchorOf(box) {
    const root = pageRoot();
    if (!root) return { selector: `#${ROOT_ID}`, label: 'Page' };
    const thing = holderOf(things(root), box);
    return thing ? anchorFor(thing.el) : anchorFor(root);
  },
  boxOf(anchor) {
    const root = pageRoot();
    if (!root || !anchor.selector) return null;
    const el = findTarget(document, anchor.selector);
    if (el === null) return null;
    if (el === root) return inPagePx(root.getBoundingClientRect(), root.getBoundingClientRect());
    return shows(el) ? shownBox(el, root, kindOf(el, root, window)) : null;
  },
  targets(box) {
    const root = pageRoot();
    if (!root) return [];
    const near = grow(box, NEAR_REACH);
    const list = things(root).filter((thing) => meets(thing.box, near));
    const parts = list.flatMap((thing) =>
      thing.kind === 'Chart' ? chartParts(thing.el, root, near) : thing.el.localName === 'table' ? tableParts(thing.el as HTMLTableElement, root, near) : [],
    );
    return [...list.map((thing) => elementTarget(thing.el, root, thing.kind)), ...parts];
  },
  async picture(box, scale) {
    const root = pageRoot();
    if (!root) throw new Error('The dashboard is not shown.');
    return pagePicture(root, box, scale);
  },
};

/** Where a comment on `anchor` is, for the agent: the thing it is on (or the page) and the dashboard's space. */
export function dashboardPlace(anchor: PageAnchor): CommentPlace {
  const root = typeof document === 'undefined' ? null : document.getElementById(ROOT_ID);
  if (root === null) return {};
  if (!anchor.selector) {
    const title = squash(useDocument.getState().title) || squash(root.querySelector('h1')?.textContent);
    return { target: { id: PAGE_FILE, kind: 'dashboard', ...(title ? { label: cut(title) } : {}) }, space: dashboardSpace(root) };
  }
  const el = findTarget(document, anchor.selector);
  if (el === null) return { space: dashboardSpace(root) };
  return { target: elementTarget(el, root), space: dashboardSpace(root, el) };
}
