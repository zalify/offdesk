/**
 * Slide model → slide HTML.
 *
 * The serializer writes the same closed subset the compiler reads, in one
 * canonical spelling: two-space indentation, one element per line, attributes
 * in a fixed order and style declarations in `CSS_PROPERTIES` order. Writing a
 * slide the compiler just read therefore changes only spelling (never what is
 * seen), and writing it twice changes nothing — the property the project
 * check verifies as "round-trip stability".
 */

import { escapeAttribute } from '@openartifactsai/dc/html';
import { writeChartAttrs, writeChartTable } from './charts/model.ts';
import { targetValue } from './connectors.ts';
import { formatItemMargin, formatStyle } from './css/properties.ts';
import { formatLineLooks, formatLineSpaces, formatTextColumns, formatTextTabs } from './line-looks.ts';
import { formatClipTrim } from './media-options.ts';
import { formatConnectorTurn, formatHeadSize, formatShapeShades, formatStrokeDash, formatTextInset } from './shape-geometry.ts';
import { formatSlideAdvance, formatStyledTransition, formatTiming } from './timing.ts';
import type {
  BuildSpec,
  ConnectorNode,
  Coord,
  ImageNode,
  ListNode,
  Marks,
  NodeBase,
  Run,
  Slide,
  SlideNode,
  StyleMap,
  TableNode,
  TextBlock,
} from './model.ts';
import { SOURCE_MARK } from './limits.ts';
import { WORDS_LOOK_PROPERTIES } from './model.ts';
import { linkPhrases, normalizeRuns } from './text.ts';

/** Escapes text content; keeps spaces the HTML parser would collapse. */
function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/ /g, '&nbsp;');
}

/**
 * Text of one line of a run list: collapsible spaces at the line edges and
 * every space after another space are written as `&nbsp;` so they survive.
 */
function protectSpaces(html: string, atStart: boolean, atEnd: boolean): string {
  let out = html.replace(/ {2,}/g, (spaces) => ' ' + '&nbsp;'.repeat(spaces.length - 1));
  if (atStart && out.startsWith(' ')) out = `&nbsp;${out.slice(1)}`;
  if (atEnd && out.endsWith(' ')) out = `${out.slice(0, -1)}&nbsp;`;
  return out;
}

/** Wraps escaped words in the tags for their type. Links can span several runs. */
function wrapMarks(html: string, marks: Marks | undefined, gradientText: boolean): string {
  if (!marks) return html;
  let out = html;
  if (marks.u) out = `<u>${out}</u>`;
  if (marks.i) out = `<i>${out}</i>`;
  if (marks.b) out = `<b>${out}</b>`;
  if (marks.sup) out = `<sup>${out}</sup>`;
  else if (marks.sub) out = `<sub>${out}</sub>`;
  const span: string[] = [];
  if (marks.color) {
    span.push(`color:${escapeAttribute(marks.color)}`);
    // Inside gradient-clipped text a colored run must repaint its own fill.
    if (gradientText) span.push('-webkit-text-fill-color:currentcolor');
  }
  if (marks.look || marks.math) {
    const look = marks.look
      ? WORDS_LOOK_PROPERTIES.filter((property) => marks.look?.[property]).map((property) => `${property}:${marks.look![property]}`).join(';')
      : '';
    const wordsAttr = marks.math ? ' data-words="math"' : ' data-words';
    out = `<span${wordsAttr}${look ? ` style="${escapeAttribute(look)}"` : ''}>${out}</span>`;
  }
  if (marks.regular && !marks.b) span.push('font-weight:400');
  if (span.length) out = `<span style="${span.join(';')}">${out}</span>`;
  return out;
}

/** One anchor per contiguous address, for both slide files and editable HTML. */
export function linkedHtml(runs: readonly Run[], inline: (run: Run, index: number) => string): string {
  let index = 0;
  return linkPhrases(runs).map(({ href, runs }) => {
    const html = runs.map(run => inline(run, index++)).join('');
    return href ? `<a href="${escapeAttribute(href)}">${html}</a>` : html;
  }).join('');
}

/** Rich text → inline HTML (`\n` → `<br>`). */
export function serializeRuns(runs: readonly Run[], gradientText = false): string {
  const clean = normalizeRuns(runs);
  return linkedHtml(clean, (run, index) => {
    const lines = run.text.split('\n');
    return lines.map((line, part) => {
      if (!line) return '';
      const start = part > 0 || index === 0 || clean[index - 1]!.text.endsWith('\n');
      const end = part < lines.length - 1 || index === clean.length - 1 || clean[index + 1]!.text.startsWith('\n');
      return wrapMarks(protectSpaces(escapeText(line), start, end), run.marks, gradientText);
    }).join('<br>');
  });
}

/** ` style="…"` or nothing. */
function styleAttr(style: StyleMap): string {
  const text = formatStyle(style);
  return text ? ` style="${escapeAttribute(text)}"` : '';
}

function attr(name: string, value: string | number | undefined | boolean): string {
  if (value === undefined || value === false) return '';
  if (value === true) return ` ${name}`;
  return ` ${name}="${escapeAttribute(String(value))}"`;
}

function buildValue(build: BuildSpec): string {
  return [build.effect, build.order !== undefined ? String(build.order) : '', build.auto ? 'auto' : ''].filter(Boolean).join(' ');
}

/** `id`, builds, timing, link, keep-ratio, fit, lock and preserved markup: the attributes every element node may carry. */
function commonAttrs(node: NodeBase): string {
  const timing = node.timing !== undefined ? formatTiming(node.timing) : undefined;
  return (
    attr('id', node.id) +
    (node.buildIn ? attr('data-build-in', buildValue(node.buildIn)) : '') +
    (node.buildOut ? attr('data-build-out', buildValue(node.buildOut)) : '') +
    attr('data-timing', timing) +
    attr('data-href', node.link) +
    (node.keepRatio === true ? attr('data-keep-ratio', true) : node.keepRatio === false ? attr('data-keep-ratio', 'false') : '') +
    attr('data-diagram-level', node.diagramLevel) +
    attr('data-fit', node.fit) +
    attr('data-locked', node.locked) +
    attr('data-not-shown', node.notShown)
  );
}

function coord(value: Coord): string {
  const n = Math.round(value.value * 100) / 100;
  return value.unit === '%' ? `${n}%` : String(n);
}

/** True when a text node's own style clips a gradient to its glyphs. */
function isGradientText(style: StyleMap): boolean {
  return style['-webkit-text-fill-color'] === 'transparent';
}

/** Options of {@link serializeSlide}. */
export interface SerializeOptions {
  /**
   * Write each node's source place (`NodeBase.origin`) as `data-open-artifacts-src`: the
   * form `patchSourceSlide` compares, never a file's.
   */
  marks?: boolean;
}

/** Serializes slides as indented lines. */
class Writer {
  readonly lines: string[] = [];
  private readonly marks: boolean;

  constructor(options: SerializeOptions = {}) {
    this.marks = options.marks === true;
  }

  /** The attributes every element node may carry, and its source place when asked. */
  private common(node: NodeBase): string {
    return commonAttrs(node) + (this.marks && node.origin !== undefined ? attr(SOURCE_MARK, node.origin) : '');
  }

  line(depth: number, text: string): void {
    this.lines.push('  '.repeat(depth) + text);
  }

  slide(slide: Slide): string {
    const tStyle = slide.transitionStyle ? formatStyledTransition(slide.transitionStyle) : undefined;
    const adv = slide.advance ? formatSlideAdvance(slide.advance) : undefined;
    this.line(
      0,
      `<section${attr('id', slide.id)}${attr('lang', slide.lang)}${attr('dir', slide.dir)}${attr('data-section', slide.section)}${attr('data-transition', slide.transition)}${attr('data-transition-style', tStyle)}${attr('data-advance', adv)}${attr('data-loop', slide.loop)}${attr('hidden', slide.hidden)}${attr('data-flat', slide.flat)}${attr('data-not-shown', slide.notShown)}${styleAttr(slide.style)}>`,
    );
    for (const child of slide.children) this.node(child, 1);
    if (slide.notes.trim()) {
      const notes = escapeText(slide.notes.trim()).replace(/\n/g, '\n    ');
      this.line(1, '<aside>');
      this.line(2, notes);
      this.line(1, '</aside>');
    }
    this.line(0, '</section>');
    return `${this.lines.join('\n')}\n`;
  }

  private textLayoutAttrs(node: { lineSpaces?: readonly number[]; lineLooks?: readonly (import('./line-looks.ts').LineLook | null)[]; columns?: import('./line-looks.ts').TextColumns; tabs?: readonly import('./line-looks.ts').TextTabStop[] }): string {
    return (
      attr('data-space', formatLineSpaces(node.lineSpaces)) +
      attr('data-lines', formatLineLooks(node.lineLooks)) +
      attr('data-columns', formatTextColumns(node.columns)) +
      attr('data-tabs', formatTextTabs(node.tabs))
    );
  }

  node(node: SlideNode, depth: number): void {
    switch (node.kind) {
      case 'text':
        this.line(depth, `<${node.tag}${this.common(node)}${attr('lang', node.lang)}${attr('dir', node.dir)}${this.textLayoutAttrs(node)}${attr('data-starter', node.starter)}${styleAttr(node.style)}>${serializeRuns(node.runs, isGradientText(node.style))}</${node.tag}>`);
        return;
      case 'list':
        this.list(node, depth, `${this.common(node)}${attr('lang', node.lang)}${attr('start', node.start)}${attr('reversed', node.reversed)}${this.textLayoutAttrs(node)}${styleAttr(node.style)}`);
        return;
      case 'textbox':
        this.line(depth, `<div${this.common(node)} data-text${node.indent !== undefined ? `="${node.indent}"` : ''}${attr('lang', node.lang)}${attr('dir', node.dir)}${this.textLayoutAttrs(node)}${styleAttr(node.style)}>`);
        for (const block of node.blocks) this.block(block, depth + 1, isGradientText(node.style));
        this.line(depth, '</div>');
        return;
      case 'box': {
        const open = `<div${this.common(node)}${attr('data-group', node.group)}${attr('data-diagram', node.diagram)}${attr('data-artifact', node.artifact?.href)}${attr('data-live', node.artifact?.live)}${attr('data-call', node.artifact?.call)}${attr('data-card-size', node.artifact?.size?.join(' '))}${styleAttr(node.style)}>`;
        if (node.children.length === 0) {
          this.line(depth, `${open}</div>`);
          return;
        }
        this.line(depth, open);
        for (const child of node.children) this.node(child, depth + 1);
        this.line(depth, '</div>');
        return;
      }
      case 'image':
        this.line(depth, `<img${imageAttrs(node)}${this.common(node)}${styleAttr(node.style)}>`);
        return;
      case 'table':
        this.table(node, depth);
        return;
      case 'svg': {
        const extra = this.common(node) + svgDescription(node) + styleAttr(node.style);
        const markup = node.markup.replace(/^<svg\b/i, (m) => m + extra);
        for (const [i, text] of markup.split('\n').entries()) this.lines.push(i === 0 ? '  '.repeat(depth) + text : text);
        return;
      }
      case 'shape': {
        const shapeExtra =
          attr('outline', node.outline) +
          attr('lines', node.lines?.length ? node.lines.join('|') : undefined) +
          attr('shades', formatShapeShades(node.shades)) +
          attr('dash', node.dash?.length ? formatStrokeDash(node.dash) : undefined) +
          attr('text-inset', node.textInset ? formatTextInset(node.textInset) : undefined) +
          attr('aria-label', node.ariaLabel);
        const start = `<x-shape${attr('kind', node.shape)}${shapeExtra}${this.common(node)}${styleAttr(node.style)}>`;
        if (!node.label) this.line(depth, start + '</x-shape>');
        else {
          this.line(depth, start);
          const label = node.label;
          const ink = label.style.color ? '' : ' data-ink';
          const attrs = attr('lang', label.lang) + styleAttr(label.style) + ink;
          if (label.kind === 'text') {
            this.line(depth + 1, `<${label.tag}${attr('dir', label.dir)}${attrs}>${serializeRuns(label.runs)}</${label.tag}>`);
          } else this.list(label, depth + 1, attrs + attr('start', label.start) + attr('reversed', label.reversed));
          this.line(depth, '</x-shape>');
        }
        return;
      }
      case 'icon':
        this.line(depth, `<x-icon${attr('name', node.name)}${this.common(node)}${styleAttr(node.style)}></x-icon>`);
        return;
      case 'connector':
        this.line(depth, `<x-connector${connectorAttrs(node)}${this.common(node)}${styleAttr(node.style)}></x-connector>`);
        return;
      case 'chart': {
        const chartAttrs = writeChartAttrs(node.chart)
          .map(([k, v]: [string, string]) => attr(k, v))
          .join('');
        this.line(depth, `<x-chart${chartAttrs}${this.common(node)}${styleAttr(node.style)}>${writeChartTable(node.chart)}</x-chart>`);
        return;
      }
      case 'embed':
        // The page is kept byte for byte: it is opaque to the editor.
        this.lines.push(`${'  '.repeat(depth)}<x-embed${attr('aria-label', node.ariaLabel)}${this.common(node)}${styleAttr(node.style)}>${node.html}</x-embed>`);
        return;
      case 'rule':
        this.line(depth, `<hr${this.common(node)}${styleAttr(node.style)}>`);
        return;
    }
  }

  /** An unstyled block inside a text box. */
  block(block: TextBlock, depth: number, gradientText: boolean): void {
    if (block.kind === 'text') this.line(depth, `<${block.tag}>${serializeRuns(block.runs, gradientText)}</${block.tag}>`);
    else this.list(block, depth, styleAttr(block.style), gradientText);
  }

  list(node: ListNode, depth: number, attrs: string, gradientText = isGradientText(node.style)): void {
    this.line(depth, `<${node.tag}${attrs}${attr('data-marker-color', node.markerColors?.[0])}>`);
    this.items(node, 0, 0, depth + 1, gradientText);
    this.line(depth, `</${node.tag}>`);
  }

  /**
   * Writes the items from `start` that sit at `level` or further in, and
   * returns the index of the first one it did not write. An item followed by
   * items further in holds them as a nested list of the same tag; an item
   * more than one level past its list carries `data-indent`.
   */
  private items(node: ListNode, start: number, level: number, depth: number, gradientText: boolean): number {
    const levelOf = (i: number): number => node.items[i]?.level ?? 0;
    let i = start;
    while (i < node.items.length && levelOf(i) >= level) {
      const item = node.items[i]!;
      const own = levelOf(i);
      const gap = node.levelMargins?.[own] ?? node.itemMargin;
      const spaced = gap && (gap.top || gap.bottom) ? ` style="margin:${formatItemMargin(gap)}"` : '';
      const open = `<li${own > level ? attr('data-indent', own - level) : ''}${spaced}>${serializeRuns(item.runs, gradientText)}`;
      if (i + 1 < node.items.length && levelOf(i + 1) > own) {
        this.line(depth, open);
        const tag = node.levelTags?.[own + 1] ?? node.tag;
        this.line(depth + 1, `<${tag}${styleAttr(node.levels?.[own + 1] ?? {})}${attr('data-marker-color', node.markerColors?.[own + 1])}>`);
        i = this.items(node, i + 1, own + 1, depth + 2, gradientText);
        this.line(depth + 1, `</${tag}>`);
        this.line(depth, '</li>');
      } else {
        this.line(depth, `${open}</li>`);
        i++;
      }
    }
    return i;
  }

  table(node: TableNode, depth: number): void {
    this.line(depth, `<table${attr('data-cells', node.ownCells)}${this.common(node)}${styleAttr(node.style)}>`);
    if (node.colWidths?.length) {
      const cols = node.colWidths.map((w) => `<col style="width:${escapeAttribute(w)}">`).join('');
      this.line(depth + 1, `<colgroup>${cols}</colgroup>`);
    }
    for (const row of node.rows) {
      const cells = row.cells
        .filter((cell) => !cell.covered)
        .map(
          (cell) =>
            `<${cell.tag}${attr('colspan', cell.colspan && cell.colspan > 1 ? cell.colspan : undefined)}${attr('rowspan', cell.rowspan && cell.rowspan > 1 ? cell.rowspan : undefined)}${attr('data-lines', formatLineLooks(cell.lineLooks))}${styleAttr(cell.style)}>${serializeRuns(cell.runs)}</${cell.tag}>`,
        )
        .join('');
      this.line(depth + 1, `<tr${attr('height', row.height)}${styleAttr(row.style)}>${cells}</tr>`);
    }
    this.line(depth, '</table>');
  }
}

/** The media attributes of an `<img>`. */
function decoration(kept: string | undefined): string {
  return attr('data-alt', 'decorative') + attr('data-alt-kept', kept);
}

export function svgDescription(node: Extract<SlideNode, { kind: 'svg' }>, render = false): string {
  if (node.decorative) return render ? ' aria-hidden="true"' : decoration(node.altKept);
  if (node.alt) return attr('aria-label', node.alt);
  return !render && node.missingAlt ? attr('data-alt', 'none') : '';
}

function imageAttrs(node: ImageNode): string {
  const decorative = node.decorative && !node.video;
  let out = attr('src', node.src) + attr('alt', decorative ? '' : node.alt);
  if (decorative) out += decoration(node.altKept);
  if (node.crop) {
    out += attr(
      'data-crop',
      node.crop.down !== undefined
        ? `${round(node.crop.zoom)} ${round(node.crop.down)} ${round(node.crop.x)}% ${round(node.crop.y)}%`
        : `${round(node.crop.zoom)} ${round(node.crop.x)}% ${round(node.crop.y)}%`,
    );
  }
  if (node.flip) out += attr('data-flip', node.flip);
  if (node.outline) out += attr('data-outline', node.outline);
  if (node.reflection !== undefined) out += attr('data-reflection', node.reflection);
  if (node.contactShadow !== undefined) out += attr('data-contact-shadow', node.contactShadow);
  if (node.unloaded) out += attr('data-unloaded', node.unloaded);
  const video = node.video;
  if (video) {
    if (video.src) {
      out += attr('data-video', video.src);
      if (video.sound) out += attr('data-video-sound', 'on');
      if (video.loop === false) out += attr('data-video-loop', 'off');
      if (video.startOnClick) out += attr('data-video-start', 'click');
      if (video.delay) out += attr('data-video-delay', video.delay);
      if (video.hidden) out += attr('data-video-hidden', true);
      if (video.after !== undefined) out += attr('data-video-after', video.after);
      if (video.trim) out += attr('data-video-trim', formatClipTrim(video.trim));
    } else if (video.link) {
      out += attr(`data-video-${video.link.provider}`, video.link.id);
      if (video.link.start) out += attr('data-video-at', video.link.start);
    }
    if (video.still) out += attr('data-video-still', video.still);
  }
  return out;
}

function connectorAttrs(node: ConnectorNode): string {
  let out = '';
  if (node.points) {
    out += attr('x1', coord(node.points.x1)) + attr('y1', coord(node.points.y1)) + attr('x2', coord(node.points.x2)) + attr('y2', coord(node.points.y2));
    if (node.startTarget) out += attr('from', targetValue(node.startTarget));
    if (node.endTarget) out += attr('to', targetValue(node.endTarget));
  } else if (node.from && node.from !== 'tl') out += attr('from', node.from);
  const { headStart, headEnd } = node;
  if (headStart === 'none' && headEnd === 'filled') {
    // The default (head="end").
  } else if (headStart === 'filled' && headEnd === 'filled') out += attr('head', 'both');
  else if (headStart === 'none' && headEnd === 'none') out += attr('head', 'none');
  else {
    out += attr('head', 'none');
    if (headStart !== 'none') out += attr('head-start', headStart);
    if (headEnd !== 'none') out += attr('head-end', headEnd);
  }
  if (node.headSize) out += attr('head-size', formatHeadSize(node.headSize));
  if (node.dash?.length) out += attr('dash', formatStrokeDash(node.dash));
  if (node.turn) out += attr('turn', formatConnectorTurn(node.turn));
  if (node.route !== 'straight') out += attr('route', node.route);
  else if (node.bend) out += attr('bend', `${node.bend.along} ${node.bend.across}`);
  if (node.wasLine) out += attr('was', 'line');
  return out;
}

function round(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** Writes a slide file. */
export function serializeSlide(slide: Slide, options: SerializeOptions = {}): string {
  return new Writer(options).slide(slide);
}

/** Writes one node (and its subtree) as HTML at depth 0: the clipboard and agent-context form. */
export function serializeNode(node: SlideNode, options: SerializeOptions = {}): string {
  const writer = new Writer(options);
  writer.node(node, 0);
  return writer.lines.join('\n');
}
