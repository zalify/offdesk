/**
 * The editor's schema. Its JSON is the page form of a tab (sync/page.ts): node and mark names, and attrs, are the
 * model's, every block carries its id as `bid`, and a suggestion is a block's `suggestId` / `suggestOp` or the
 * `suggestIns` / `suggestDel` / `suggestFormat` mark.
 */
import { type DOMOutputSpec, type Mark, type Node as PMNode, type NodeSpec, type MarkSpec, Schema } from 'prosemirror-model';
import { type ThemeFill, type ThemeInk, textColorOf, DEVICE_FONTS, type DocFont, footnoteKeyOf, hostedVideoAttrs, hostedVideoOf, isDeviceFont, isDocFont, isFontSize, PARAGRAPH_STYLES, type ParagraphStyle, readFormatChanges, storedBlockStyle, TABLE_STYLES, videoStills, webFontBySlug } from '@openartifactsai/docs-core';
import { isAllowedHref, normalizeHref } from '../selbar/link-url.ts';
import type { EditorView } from 'prosemirror-view';
import { ensureWebFontLoaded } from '../page/web-fonts.ts';
import { MEDIA_ATTRS } from '../sync/page.ts';

const blockAttrs = { bid: { default: null }, suggestId: { default: null }, suggestOp: { default: null } };

const SUGGESTION_MARKS = new Set(['suggestIns', 'suggestDel', 'suggestFormat', 'suggestSetting']);
/** A mark that shows a suggestion, not formatting of the words. */
export const isSuggestionMark = (mark: Mark): boolean => SUGGESTION_MARKS.has(mark.type.name);

/** A text block a suggestion adds that holds words it did not add: a paragraph break, whose words are in the doc. */
export function isBreakNode(node: PMNode): boolean {
  const id = node.attrs.suggestId;
  if (!node.isTextblock || node.attrs.suggestOp !== 'ins' || typeof id !== 'string') return false;
  let held = false;
  node.forEach(child => {
    if (!child.marks.some(mark => mark.type.name === 'suggestIns' && mark.attrs.suggestId === id)) held = true;
  });
  return held;
}

/** The DOM attrs every block writes: its id, and the suggestion it belongs to. */
function blockDom(node: PMNode, extra: Record<string, string | null | undefined> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  if (node.attrs.bid) out['data-bid'] = node.attrs.bid;
  if (node.attrs.suggestId) {
    out['data-suggest-id'] = node.attrs.suggestId;
    out['data-suggest-op'] = node.attrs.suggestOp ?? 'ins';
  }
  for (const [key, value] of Object.entries(extra)) if (value !== null && value !== undefined) out[key] = value;
  return out;
}

const HEADINGS = [1, 2, 3, 4, 5, 6] as const;

const nullAttrs = (keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, { default: null }]));

/** How a paragraph's own styles draw: lengths in points, line spacing as a share of one line. */
const PARAGRAPH_CSS: Record<ParagraphStyle, (value: number | string) => string> = {
  indent: value => `padding-inline-start:min(${value}pt,60%)`,
  lineSpacing: value => `line-height:${Number(value) / 100}`,
  spaceBefore: value => `padding-top:${value}pt`,
  spaceAfter: value => `padding-bottom:${value}pt`,
  align: value => `text-align:${value}`,
};

function paragraphCss(attrs: Record<string, unknown>): string | null {
  const css = PARAGRAPH_STYLES.flatMap(key => {
    const value = storedBlockStyle('paragraph', key, attrs[key]);
    return value === undefined ? [] : [PARAGRAPH_CSS[key](value)];
  });
  return css.length ? css.join(';') : null;
}

/** A pasted paragraph keeps its alignment; the rest of its look is the page's. */
function paragraphFromDom(dom: HTMLElement): Record<string, unknown> {
  const align = dom.style.textAlign === 'start' ? 'left' : dom.style.textAlign === 'end' ? 'right' : dom.style.textAlign;
  return { align: storedBlockStyle('paragraph', 'align', align) ?? null, footnote: footnoteKeyOf(dom.getAttribute('data-footnote')) };
}

/** A font as the page draws it: a named one by its name, else the page's own face for that kind. */
export function fontCss(font: DocFont): string {
  if (isDeviceFont(font)) return DEVICE_FONTS[font].stack;
  const web = webFontBySlug(font);
  if (web) return web.stack;
  return `var(--doc-${font})`;
}

export const TEXT_COLORS = ['grey', 'red', 'orange', 'yellow', 'green', 'teal', 'purple', 'pink'] as const;
/** Highlight colours the menu offers, in its order; yellow is the mark with no colour of its own. */
export const HIGHLIGHT_COLORS = ['grey', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number] | ThemeFill;
export type TextColor = (typeof TEXT_COLORS)[number] | ThemeInk;

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: {
    group: 'block',
    content: 'inline*',
    attrs: { ...blockAttrs, heading: { default: null }, numbered: { default: null }, footnote: { default: null }, ...nullAttrs(PARAGRAPH_STYLES) },
    parseDOM: [
      { tag: 'p', getAttrs: paragraphFromDom },
      ...HEADINGS.map(level => ({
        tag: `h${level}`,
        getAttrs: (dom: HTMLElement) => ({
          ...paragraphFromDom(dom),
          heading: level,
          numbered: dom.getAttribute('data-numbered') === '1' ? 1 : null,
        }),
      })),
    ],
    toDOM: (node): DOMOutputSpec => {
      const level = node.attrs.heading as number | null;
      const note = node.attrs.footnote === null ? null : String(node.attrs.footnote);
      const numbered = level && node.attrs.numbered === 1 ? '1' : null;
      return [level ? `h${level}` : 'p', blockDom(node, { style: paragraphCss(node.attrs), 'data-footnote': note, 'data-numbered': numbered }), 0];
    },
  },
  codeBlock: {
    group: 'block',
    content: 'text*',
    marks: 'suggestIns suggestDel suggestFormat',
    code: true,
    defining: true,
    attrs: { ...blockAttrs, language: { default: null } },
    parseDOM: [
      {
        tag: 'pre',
        preserveWhitespace: 'full',
        getAttrs: dom => {
          const code = dom.querySelector('code');
          const language = (dom.getAttribute('data-language') ?? /language-([\w+-]+)/.exec(code?.className ?? '')?.[1]) || null;
          return { language };
        },
      },
    ],
    toDOM: (node): DOMOutputSpec => ['pre', blockDom(node, { 'data-language': node.attrs.language }), ['code', 0]],
  },
  list: {
    group: 'block',
    content: 'listItem+',
    attrs: { ...blockAttrs, kind: { default: 'bullet' }, start: { default: null }, numbering: { default: null } },
    parseDOM: [
      { tag: 'ul[data-kind="check"]', priority: 60, attrs: { kind: 'check' } },
      { tag: 'ul', getAttrs: dom => ({ kind: dom.querySelector(':scope > li > input[type=checkbox]') ? 'check' : 'bullet' }) },
      { tag: 'ol', getAttrs: dom => ({ kind: 'ordered', start: dom.hasAttribute('start') ? Number(dom.getAttribute('start')) || 1 : null }) },
    ],
    toDOM: (node): DOMOutputSpec => {
      const kind = node.attrs.kind as string;
      if (kind === 'ordered') return ['ol', blockDom(node, { 'data-kind': kind, start: node.attrs.start && node.attrs.start !== 1 ? String(node.attrs.start) : null }), 0];
      return ['ul', blockDom(node, { 'data-kind': kind }), 0];
    },
  },
  listItem: {
    content: 'paragraph block*',
    defining: true,
    attrs: { ...blockAttrs, checked: { default: null }, toggle: { default: false } },
    parseDOM: [
      {
        tag: 'li',
        getAttrs: dom => {
          const box = dom.querySelector(':scope > input[type=checkbox]') as HTMLInputElement | null;
          const marked = dom.getAttribute('data-checked');
          return { checked: marked !== null ? marked === 'true' : box ? box.checked : null, toggle: dom.hasAttribute('data-toggle') };
        },
      },
    ],
    toDOM: (node): DOMOutputSpec => ['li', blockDom(node, { 'data-checked': node.attrs.checked === null ? null : String(node.attrs.checked), 'data-toggle': node.attrs.toggle ? '' : null }), 0],
  },
  blockquote: {
    group: 'block',
    content: 'block+',
    defining: true,
    attrs: blockAttrs,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM: (node): DOMOutputSpec => ['blockquote', blockDom(node), 0],
  },
  figure: {
    group: 'block',
    content: '(paragraph | embed) paragraph*',
    defining: true,
    attrs: blockAttrs,
    parseDOM: [{ tag: 'figure' }],
    toDOM: (node): DOMOutputSpec => ['figure', blockDom(node, { class: 'doc-figure' }), 0],
  },
  table: {
    group: 'block',
    content: 'tableRow+',
    tableRole: 'table',
    isolating: true,
    attrs: { ...blockAttrs, ...nullAttrs(TABLE_STYLES) },
    parseDOM: [{ tag: 'table' }],
    toDOM: (node): DOMOutputSpec => ['table', blockDom(node, tableDom(node.attrs)), ['tbody', 0]],
  },
  tableRow: {
    content: 'cell+',
    tableRole: 'row',
    attrs: blockAttrs,
    parseDOM: [{ tag: 'tr' }],
    toDOM: (node): DOMOutputSpec => ['tr', blockDom(node), 0],
  },
  cell: {
    content: '(paragraph | list)+',
    tableRole: 'cell',
    isolating: true,
    attrs: {
      ...blockAttrs,
      header: { default: false },
      colspan: { default: 1 },
      rowspan: { default: 1 },
      colwidth: { default: null },
      align: { default: null },
      background: { default: null },
    },
    parseDOM: [
      { tag: 'td', getAttrs: dom => cellAttrs(dom, false) },
      { tag: 'th', getAttrs: dom => cellAttrs(dom, true) },
    ],
    toDOM: (node): DOMOutputSpec => {
      const attrs = blockDom(node, {
        colspan: node.attrs.colspan !== 1 ? String(node.attrs.colspan) : null,
        rowspan: node.attrs.rowspan !== 1 ? String(node.attrs.rowspan) : null,
        'data-colwidth': Array.isArray(node.attrs.colwidth) ? node.attrs.colwidth.join(',') : null,
        'data-align': node.attrs.align,
        'data-background': node.attrs.background,
      });
      return [node.attrs.header ? 'th' : 'td', attrs, 0];
    },
  },
  horizontalRule: {
    group: 'block',
    attrs: blockAttrs,
    parseDOM: [{ tag: 'hr' }],
    toDOM: (node): DOMOutputSpec => ['hr', blockDom(node)],
  },
  pending: {
    group: 'block',
    atom: true,
    selectable: true,
    attrs: { ...blockAttrs, intent: { default: '' } },
    toDOM: (node): DOMOutputSpec => ['div', blockDom(node, { class: 'doc-pending', 'data-intent': node.attrs.intent })],
  },
  embed: {
    group: 'block',
    atom: true,
    selectable: true,
    attrs: { ...blockAttrs, data: { default: {} } },
    toDOM: (node): DOMOutputSpec => ['div', blockDom(node, { class: 'doc-embed' })],
  },
  text: { group: 'inline' },
  hardBreak: {
    group: 'inline',
    inline: true,
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM: (): DOMOutputSpec => ['br'],
  },
  mention: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { principal: { default: null }, ref: { default: null }, label: { default: null }, name: { default: null }, email: { default: null } },
    parseDOM: [
      {
        tag: 'span[data-mention]',
        getAttrs: dom => ({
          principal: dom.getAttribute('data-principal'),
          ref: dom.getAttribute('data-ref'),
          label: dom.getAttribute('data-label'),
          name: dom.getAttribute('data-name'),
          email: dom.getAttribute('data-email'),
        }),
      },
    ],
    toDOM: (node): DOMOutputSpec => [
      'span',
      dataAttrs({ mention: '', principal: node.attrs.principal, ref: node.attrs.ref, label: node.attrs.label, name: node.attrs.name, email: node.attrs.email }),
      `@${node.attrs.label ?? node.attrs.name ?? node.attrs.ref ?? ''}`,
    ],
  },
  date: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { ts: { default: null } },
    parseDOM: [{ tag: 'time[data-date]', getAttrs: dom => ({ ts: dom.getAttribute('datetime') }) }],
    toDOM: (node): DOMOutputSpec => ['time', { 'data-date': '', datetime: node.attrs.ts ?? '' }, String(node.attrs.ts ?? '')],
  },
  dropdown: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { enum: { default: '' }, index: { default: null } },
    parseDOM: [{ tag: 'span[data-dropdown]', getAttrs: dom => ({ enum: dom.getAttribute('data-enum') ?? '', index: numberOr(dom.getAttribute('data-index')) }) }],
    toDOM: (node): DOMOutputSpec => ['span', dataAttrs({ dropdown: '', enum: node.attrs.enum, index: node.attrs.index === null ? null : String(node.attrs.index) })],
  },
  /** A footnote's number in the text; the page numbers it, and its note is the paragraphs at the end with its key. */
  footnote: {
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    attrs: { footnote: { default: null } },
    parseDOM: [{ tag: 'sup[data-footnote]', getAttrs: dom => (footnoteKeyOf(dom.getAttribute('data-footnote')) === null ? false : { footnote: footnoteKeyOf(dom.getAttribute('data-footnote')) }) }],
    toDOM: (node): DOMOutputSpec => ['sup', { role: 'doc-noteref', 'data-footnote': String(node.attrs.footnote ?? '') }],
  },
  media: {
    group: 'inline',
    inline: true,
    atom: true,
    draggable: true,
    attrs: Object.fromEntries(MEDIA_ATTRS.map(key => [key, { default: null }])),
    parseDOM: [
      // A YouTube video copied here, or YouTube's player in a page copied from elsewhere.
      {
        tag: 'img[data-video],iframe[src]',
        getAttrs: dom => hostedVideoAttrs(dom.getAttribute('data-video') ?? dom.getAttribute('src') ?? '', dom.getAttribute('alt') ?? '') ?? false,
      },
      {
        tag: 'img[src]',
        getAttrs: dom => {
          const src = dom.getAttribute('src') ?? '';
          const blob = /^blob\/[A-Za-z0-9_-]{1,64}$/.test(dom.getAttribute('data-blob') ?? '') ? dom.getAttribute('data-blob') : null;
          return { blob, src: blob ? null : src, alt: dom.getAttribute('alt') || null };
        },
      },
    ],
    toDOM: (node): DOMOutputSpec => {
      const video = hostedVideoOf(node.attrs);
      if (video) return ['img', { src: videoStills(video.id)[1], alt: video.title, 'data-video': video.url }];
      return ['img', { src: node.attrs.src ?? '', alt: node.attrs.alt ?? '', 'data-blob': node.attrs.blob ?? '' }];
    },
  },
};

/** A table's own alignment and borders, as data attributes its styles key on. */
export function tableDom(attrs: Record<string, unknown>): Record<string, string | null> {
  const value = (key: 'align' | 'borders') => storedBlockStyle('table', key, attrs[key]);
  return { 'data-align': (value('align') as string | undefined) ?? null, 'data-borders': (value('borders') as string | undefined) ?? null };
}

function cellAttrs(dom: HTMLElement, header: boolean): Record<string, unknown> {
  const widths = dom.getAttribute('data-colwidth');
  const colwidth = widths && /^\d+(,\d+)*$/.test(widths) ? widths.split(',').map(Number) : null;
  return {
    header,
    colspan: Number(dom.getAttribute('colspan') ?? 1) || 1,
    rowspan: Number(dom.getAttribute('rowspan') ?? 1) || 1,
    colwidth,
    align: dom.getAttribute('data-align') ?? (dom.style.textAlign || null),
    background: dom.getAttribute('data-background'),
  };
}

const numberOr = (value: string | null) => (value === null || value === '' || Number.isNaN(Number(value)) ? null : Number(value));

function dataAttrs(values: Record<string, string | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) if (value !== null && value !== undefined) out[`data-${key}`] = value;
  return out;
}

const marks: Record<string, MarkSpec> = {
  bold: {
    parseDOM: [
      { tag: 'strong' },
      { tag: 'b', getAttrs: dom => (dom.style.fontWeight !== 'normal' ? null : false) },
      { style: 'font-weight', getAttrs: value => (/^(bold(er)?|[6-9]\d{2,})$/.test(value) ? null : false) },
    ],
    toDOM: () => ['strong', 0],
  },
  italic: {
    parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
    toDOM: () => ['em', 0],
  },
  strike: {
    parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, { style: 'text-decoration=line-through' }],
    toDOM: () => ['s', 0],
  },
  code: {
    parseDOM: [{ tag: 'code' }],
    toDOM: () => ['code', 0],
  },
  underline: {
    parseDOM: [{ tag: 'u' }, { style: 'text-decoration=underline' }],
    toDOM: () => ['u', 0],
  },
  highlight: {
    attrs: { color: { default: null } },
    parseDOM: [{ tag: 'mark', getAttrs: dom => ({ color: dom.getAttribute('data-color') || null }) }],
    toDOM: (mark: Mark) => ['mark', mark.attrs.color ? { 'data-color': mark.attrs.color } : {}, 0],
  },
  link: {
    attrs: { href: {} },
    inclusive: false,
    // A pasted or dropped link keeps only an address a link may open; one stored with anything else is drawn
    // without its href, so a read-only page (a version, a deleted tab) can't follow it.
    parseDOM: [{
      tag: 'a[href]',
      getAttrs: dom => {
        const href = normalizeHref(dom.getAttribute('href') ?? '');
        return href && isAllowedHref(href) ? { href } : false;
      },
    }],
    toDOM: (mark: Mark) => ['a', { ...(isAllowedHref(mark.attrs.href) ? { href: mark.attrs.href } : {}), rel: 'noopener noreferrer nofollow' }, 0],
  },
  textColor: {
    attrs: { color: {} },
    parseDOM: [
      {
        tag: 'span[data-text-color]',
        getAttrs: dom => {
          const color = textColorOf(dom.getAttribute('data-text-color'));
          return color ? { color } : false;
        },
      },
    ],
    toDOM: (mark: Mark) => ['span', { 'data-text-color': mark.attrs.color }, 0],
  },
  fontSize: {
    attrs: { size: {} },
    parseDOM: [{ tag: 'span[data-font-size]', getAttrs: dom => (isFontSize(dom.getAttribute('data-font-size')) ? { size: dom.getAttribute('data-font-size') } : false) }],
    toDOM: (mark: Mark) => ['span', { 'data-font-size': mark.attrs.size, style: `font-size:${mark.attrs.size}pt` }, 0],
  },
  fontFamily: {
    attrs: { font: {} },
    parseDOM: [{ tag: 'span[data-font]', getAttrs: dom => (isDocFont(dom.getAttribute('data-font')) ? { font: dom.getAttribute('data-font') } : false) }],
    toDOM(mark: Mark): DOMOutputSpec {
      const font = mark.attrs.font;
      if (!isDocFont(font)) return ['span', 0];
      ensureWebFontLoaded(font);
      return ['span', { 'data-font': font, style: `font-family:${fontCss(font)}` }, 0];
    },
  },
  baseline: {
    attrs: { shift: {} },
    excludes: 'baseline',
    parseDOM: [
      { tag: 'sup', attrs: { shift: 'super' } },
      { tag: 'sub', attrs: { shift: 'sub' } },
    ],
    toDOM: (mark: Mark) => [mark.attrs.shift === 'sub' ? 'sub' : 'sup', 0],
  },
  suggestIns: {
    attrs: { suggestId: {} },
    inclusive: true,
    excludes: 'suggestDel suggestFormat suggestSetting',
    toDOM: (mark: Mark) => ['ins', { class: 'doc-suggest doc-suggest-ins', 'data-suggest-id': mark.attrs.suggestId }, 0],
  },
  suggestDel: {
    attrs: { suggestId: {} },
    inclusive: false,
    excludes: 'suggestIns suggestFormat suggestSetting',
    toDOM: (mark: Mark) => ['del', { class: 'doc-suggest doc-suggest-del', 'data-suggest-id': mark.attrs.suggestId }, 0],
  },
  /** Words whose look a suggestion changes (`change` as the model spells it: `+bold -italic`): drawn as they would look. */
  suggestFormat: {
    attrs: { suggestId: {}, change: {} },
    inclusive: false,
    excludes: 'suggestIns suggestDel suggestSetting',
    toDOM: (mark: Mark) => ['span', { class: 'doc-suggest doc-suggest-fmt', 'data-suggest-id': mark.attrs.suggestId, ...formatPreviewAttrs(String(mark.attrs.change)) }, 0],
  },
  /** A picture whose crop, size or alignment a suggestion changes (`change` as the model spells it): drawn as it is. */
  suggestSetting: {
    attrs: { suggestId: {}, change: {} },
    inclusive: false,
    excludes: 'suggestIns suggestDel suggestFormat',
    toDOM: (mark: Mark) => ['span', { class: 'doc-suggest doc-suggest-set', 'data-suggest-id': mark.attrs.suggestId }, 0],
  },
};

/**
 * The look a format suggestion would give, as attributes the stylesheet reads: `data-fmt-on` and `data-fmt-off` name
 * the marks put on and taken off, `data-fmt-highlight` the highlight put on, and a text colour put on is drawn as one.
 */
export function formatPreviewAttrs(change: string): Record<string, string> {
  const on: string[] = [];
  const off: string[] = [];
  const out: Record<string, string> = {};
  for (const { mark, on: adds, value } of readFormatChanges(`fmt:${change}`) ?? []) {
    (adds ? on : off).push(mark);
    if (adds && mark === 'highlight') out['data-fmt-highlight'] = value ?? 'yellow';
    if (adds && mark === 'textColor' && value) out['data-text-color'] = value;
  }
  if (on.length) out['data-fmt-on'] = on.join(' ');
  if (off.length) out['data-fmt-off'] = off.join(' ');
  return out;
}

export const isTable = (node: PMNode): boolean => node.type.spec.tableRole === 'table';

/** Whether the table being dragged would land in a table at `pos`: such a drop is refused. */
export function droppingTableInTable(view: EditorView, pos: number): boolean {
  const content = view.dragging?.slice.content;
  if (!content || content.childCount !== 1 || !isTable(content.firstChild!)) return false;
  const $pos = view.state.doc.resolve(Math.min(Math.max(pos, 0), view.state.doc.content.size));
  for (let depth = $pos.depth; depth > 0; depth--) if (isTable($pos.node(depth))) return true;
  return false;
}

// No drop cursor in a table while a table is dragged.
for (const spec of Object.values(nodes)) spec.disableDropCursor ??= (view: EditorView, pos: { pos: number }) => droppingTableInTable(view, pos.pos);

export const schema = new Schema({ nodes, marks });

export type NodeName = keyof typeof nodes;
export type MarkName = keyof typeof marks;
