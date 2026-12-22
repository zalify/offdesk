import {
  check,
  type VisualAxis,
  type VisualChart,
  type VisualDefinition,
  type VisualFormat,
  type VisualLabel,
  type VisualMark,
  type VisualRow,
  type VisualSources,
  type VisualStat,
  type VisualTable,
  type VisualTone,
} from './visual-definition.ts';
import { escapeSvg as esc, type RenderedVisual } from './visual-svg.ts';

const INK = '#23272d';
const MUTED = '#555f70';
const RULE = '#d8dde3';
const SERIES = ['#2867be', '#427c72', '#855ea5', '#b66b27', '#b94b69', '#616d37', '#427fa0', '#88534b'];
const width = 760;
const num = (n: number) => {
  check(Number.isFinite(n), 'A chart coordinate is out of range.');
  return Number(n.toFixed(2));
};

interface Datum {
  row: VisualRow;
  source: string;
  index: number;
}
const location = (d: Datum, column: string) => ` data-source="${esc(d.source)}" data-column="${esc(column)}" data-row="${d.index}"`;
const textId = (id: string) => ` data-text-id="${id}"`;
const attribute = (name: string, value: string) => ` ${name}="${esc(value)}"`;
const label = (x: number, y: number, value: string, anchor = 'start', size = 13, fill = INK, attrs = '') =>
  `<text x="${num(x)}" y="${num(y)}" text-anchor="${anchor}" font-size="${size}" fill="${fill}"${attrs}>${esc(value)}</text>`;
const rect = (x: number, y: number, w: number, h: number, color: string, attrs = '') =>
  `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${color}"${attrs}/>`;
const line = (x: number, y: number, x2: number, y2: number, stroke: string, attrs = '') =>
  `<line x1="${num(x)}" y1="${num(y)}" x2="${num(x2)}" y2="${num(y2)}" stroke="${stroke}"${attrs}/>`;
const fit = (s: string, pixels: number) => {
  const chars = [...s];
  const allowed = Math.max(1, Math.floor(pixels / 7));
  return chars.length > allowed ? chars.slice(0, allowed - 1).join('') + '…' : s;
};
const value = (d: Datum, key: string) => {
  check(Object.hasOwn(d.row, key), `Missing ${key} in ${d.source} row ${d.index}.`);
  return d.row[key]!;
};
const number = (d: Datum, key: string) => {
  const n = value(d, key);
  check(typeof n === 'number', `${key} must hold numbers.`);
  return n;
};
const category = (d: Datum, key: string) => {
  const v = value(d, key);
  check(v !== null, `${key} needs a category.`);
  return String(v);
};
function instant(v: string): number {
  check(/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(v), 'Use ISO dates or timestamps with a time zone.');
  const t = Date.parse(v);
  check(Number.isFinite(t) && (v.length !== 10 || new Date(t).toISOString().startsWith(v)), `Invalid date ${v}.`);
  return t;
}
/** Time buckets retain their empty slots. A missing month is a gap and never shortens the distance between its neighbours. */
function timeSlots(names: string[], period: VisualChart['axes']['x'][0]['period']) {
  const dates = names.map(instant).sort((a, b) => a - b);
  if (!period) return [...names].sort((a, b) => instant(a) - instant(b));
  const slots: string[] = [];
  const labels = new Map(names.map(name => [instant(name), name]));
  const cursor = new Date(dates[0]!);
  const stop = dates.at(-1)!;
  while (cursor.getTime() <= stop) {
    check(slots.length < 5000, 'Choose a wider time period.');
    slots.push(labels.get(cursor.getTime()) ?? cursor.toISOString());
    if (period === 'year') cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else if (period === 'month' || period === 'quarter') cursor.setUTCMonth(cursor.getUTCMonth() + (period === 'month' ? 1 : 3));
    else if (period === 'hour') cursor.setUTCHours(cursor.getUTCHours() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + (period === 'week' ? 7 : 1));
  }
  const seen = new Set(slots);
  check(
    names.every(n => seen.has(n)),
    'Align the dates with the requested time period.',
  );
  return slots;
}
function formatted(value: VisualRow[string], format?: VisualFormat): string {
  if (value === null) return '';
  if (format?.kind === 'time') {
    const date = new Date(instant(String(value)));
    const month = date.getUTCMonth();
    const digits = (n: number) => String(n).padStart(2, '0');
    const codes: Record<string, string> = {
      Y: String(date.getUTCFullYear()),
      y: digits(date.getUTCFullYear() % 100),
      m: digits(month + 1),
      b: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[month]!,
      d: digits(date.getUTCDate()),
      H: digits(date.getUTCHours()),
      M: digits(date.getUTCMinutes()),
      S: digits(date.getUTCSeconds()),
      '%': '%',
    };
    return format.spec.replace(/%(.)/g, (_, key) => codes[key]!);
  }
  if (typeof value !== 'number') return String(value);
  const spec = format?.spec;
  let words = String(Number(value.toPrecision(8)));
  if (spec === '~s') {
    const power = Math.max(0, Math.min(5, Math.floor(Math.log10(Math.abs(value)) / 3)));
    words = String(Number((value / 1000 ** power).toPrecision(3))) + ['', 'k', 'M', 'G', 'T', 'P'][power];
  } else if (spec === ',d') words = Math.round(value).toLocaleString('en-US');
  else if (spec) {
    const percent = spec.endsWith('%');
    words = (value * (percent ? 100 : 1)).toFixed(Number(spec.at(-2))) + (percent ? '%' : '');
    if (spec.startsWith('+') && value >= 0) words = '+' + words;
  }
  return (format?.prefix ?? '') + words + (format?.suffix ?? '');
}
function color(d: Datum, key: string, tone?: VisualTone, fallback = INK) {
  if (!tone) return fallback;
  const n = number(d, tone.column ?? key);
  const [low = 0, high = low] = tone.cutoffs ?? [];
  if (n >= low && n < high) return MUTED;
  return n >= high !== !!tone.reverse ? '#137455' : '#b43a39';
}
function notes(d: Datum, labels: VisualLabel[] = [], format?: VisualFormat): string {
  return labels.map(item => (item.kind === 'text' ? item.text : formatted(value(d, item.column), item.format ?? format))).join(' · ');
}
function ordered(values: string[], order?: NonNullable<VisualMark['group']>['order']): string[] {
  const unique = [...new Set(values)];
  if (order?.kind === 'list') {
    const keys = new Set(order.values);
    check(
      unique.every(v => keys.has(v)),
      'Include all categories in the list order.',
    );
    return order.values;
  }
  if (order?.kind === 'natural') return unique.sort(new Intl.Collator('en', { numeric: true }).compare);
  return unique;
}
const groupKeys = (rows: Datum[], s?: VisualMark['group']) =>
  s
    ? ordered(
        rows.map(d => category(d, s.by)),
        s.order,
      )
    : [''];

function scale(values: number[], axis: VisualAxis, baseline: boolean) {
  const log = axis.type === 'log';
  if (!values.length) values = [axis.min ?? (log ? 1 : 0)];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (log) check(min > 0, 'Log scales need positive values.');
  if (axis.min !== undefined) check(min >= axis.min, 'A value falls below the minimum.');
  if (axis.max !== undefined) check(max <= axis.max, 'A value lies above the maximum.');
  min = axis.min ?? (baseline ? Math.min(0, min) : min);
  max = axis.max ?? (baseline ? Math.max(0, max) : max);
  if (min === max) {
    if (axis.max === undefined) max = log ? max * 10 : max + (Math.abs(max) * 0.1 || 1);
    else if (axis.min === undefined) min = log ? min / 10 : min - (Math.abs(min) * 0.1 || 1);
  }
  check(min < max, 'The y maximum must exceed the minimum.');
  const low = log ? Math.log(min) : min;
  const span = (log ? Math.log(max) : max) - low;
  const pos = (v: number) => ((log ? Math.log(v) : v) - low) / span;
  const ticks = Array.from({ length: 5 }, (_, i) => (log ? Math.exp(low + (span * i) / 4) : min + (span * i) / 4));
  return { pos, ticks, base: Math.min(max, Math.max(0, min)) };
}

function stat(def: VisualStat, d: Datum) {
  const amount = number(d, def.column);
  const result = [label(24, 52, formatted(amount, def.format), 'start', 40, color(d, def.column, def.tone), location(d, def.column))];
  if (def.labels) result.push(label(24, 80, notes(d, def.labels), 'start', 14, MUTED));
  const top = def.labels ? 111 : 83;
  for (const [i, delta] of (def.deltas ?? []).entries()) {
    const change = number(d, delta.column);
    const n = formatted(change, delta.format);
    result.push(
      label(
        24,
        top + 24 * i,
        (change >= 0 && !n.startsWith('+') ? '+' : '') + n + ' ' + notes(d, delta.labels),
        'start',
        16,
        color(d, delta.column, delta.tone ?? {}),
        location(d, delta.column),
      ),
    );
  }
  return { body: result.join(''), height: top + 24 * (def.deltas?.length ?? 0) - 14 };
}

function table(def: VisualTable, data: Datum[]) {
  const keys = def.rows ?? [];
  const facet = def.columns?.[0];
  const cols = groupKeys(data, facet);
  check(cols.length <= 12 && def.cells.length * cols.length <= 24, 'A table has room for 12 categories and 24 cells across.');
  const groups = new Map<string, Map<string, Datum>>();
  const axes = keys.map(k => groupKeys(data, k));
  for (const d of data) {
    const name = JSON.stringify(keys.map(k => category(d, k.by)));
    const level = facet ? category(d, facet.by) : '';
    const slice = groups.get(name) ?? new Map<string, Datum>();
    check(!slice.has(level), 'Give one row for each table position.');
    slice.set(level, d);
    groups.set(name, slice);
  }
  check(groups.size <= 50, 'A table shows at most 50 rows.');
  const rows = [...groups.values()];
  const first = (r: Map<string, Datum>): Datum => r.values().next().value!;
  rows.sort((a, b) => {
    for (const [i, k] of keys.entries()) {
      const diff = axes[i]!.indexOf(category(first(a), k.by)) - axes[i]!.indexOf(category(first(b), k.by));
      if (diff) return diff;
    }
    return 0;
  });
  const slot = (width - 48) / (keys.length + def.cells.length * cols.length);
  const top = facet ? 52 : 28;
  const out = [line(24, top, 736, top, INK)];
  keys.forEach((k, i) => out.push(label(24 + slot * i, top - 8, fit(k.title ?? k.by, slot - 6))));
  cols.forEach((col, j) => {
    const x = 24 + slot * (keys.length + j * def.cells.length);
    if (facet) out.push(label(x + (slot * def.cells.length) / 2, 19, fit(col, slot * def.cells.length), 'middle', 13, MUTED));
    def.cells.forEach((cell, k) =>
      out.push(
        label(x + slot * (k + 1) - 3, top - 8, fit(cell.title ?? cell.column, slot - 6), 'end', 13, INK, j === 0 && cell.title ? textId('cell-' + k) : ''),
      ),
    );
  });
  rows.forEach((row, i) => {
    const y = top + i * 27 + 19;
    keys.forEach((k, j) => out.push(label(24 + slot * j, y, fit(category(first(row), k.by), slot - 6), 'start', 13, INK, location(first(row), k.by))));
    cols.forEach((col, j) => {
      const d = row.get(col);
      if (!d) return;
      def.cells.forEach((cell, k) =>
        out.push(
          label(
            24 + slot * (keys.length + j * def.cells.length + k + 1) - 3,
            y,
            fit(formatted(value(d, cell.column), cell.format), slot - 6),
            'end',
            13,
            color(d, cell.column, cell.tone),
            location(d, cell.column),
          ),
        ),
      );
    });
    out.push(line(24, y + 8, 736, y + 8, RULE));
  });
  return { body: out.join(''), height: top + rows.length * 27 };
}

/** Reject an oversized chart while laying it out, before allocating all its repeated labels. */
class Drawing {
  private readonly parts: string[] = [];
  size = 0;
  push(...items: string[]) {
    for (const item of items) {
      this.size += item.length;
      check(this.size <= 4_000_000, 'Summarize the rows or draw fewer labels.');
      this.parts.push(item);
    }
  }
  toString() {
    return this.parts.join('');
  }
}

interface Point {
  d: Datum;
  key: string;
  slot: number;
  group: number;
  panel: number;
  y: number;
  from?: number;
  whisker?: [number, number];
}

function chart(def: VisualChart, get: (key?: string) => Datum[]) {
  const x = def.axes.x[0];
  const ys = def.axes.y ?? [{}];
  const horizontal = !!def.orient;
  const facet = def.columns?.[0];
  const panels = groupKeys(get(), facet);
  check(panels.length <= 24, 'Use at most 24 panels.');
  const wrap = Math.min(panels.length, def.wrap ?? 2);
  const tile = def.marks[0]?.type === 'tile';
  const tileKeys = tile ? ordered(get(def.marks[0]!.source).map(d => category(d, String(def.marks[0]!.y)))) : [];
  const xValue = (d: Datum, key: string) => (x.type === 'time' ? instant(category(d, key)) : number(d, key));
  const band = x.type === 'band' || !!x.period;
  const allRows = def.marks.flatMap(m => get(m.source));
  check(allRows.length <= 16000, 'Use fewer marks or summarize the rows.');
  let names = ordered(
    allRows.map(d => category(d, x.column)),
    x.order,
  );
  if (x.type === 'time') names = timeSlots(names, x.period);
  const slotByName = new Map(names.map((name, i) => [name, i]));
  const slot = (d: Datum, key: string) => (band ? slotByName.get(category(d, key))! : xValue(d, key));
  const categoryRow = new Map(allRows.map(d => [category(d, x.column), d]));
  if (tile) check(names.length <= 60 && tileKeys.length <= 40, 'A tile grid fits 60 columns by 40 rows.');
  const panelWidth = width / wrap;
  const yKeys = new Map(tileKeys.map((s, i) => [s, i]));
  const panelHeight = tile ? Math.max(240, tileKeys.length * 24) : horizontal ? Math.max(230, names.length * 29) : 240;
  const out = new Drawing();
  let legendX = 24;
  let legendY = 16;
  let series = 0;
  let bars = 0;
  function legend(text: string, fill: string, id?: string) {
    const w = Math.min(710, 28 + text.length * 7);
    if (legendX + w > 736) {
      legendX = 24;
      legendY += 20;
    }
    check(legendY <= 256, 'Use shorter legend labels or fewer series.');
    out.push(rect(legendX, legendY - 10, 10, 10, fill), label(legendX + 15, legendY, fit(text, w - 18), 'start', 12, MUTED, id ? textId(id) : ''));
    legendX += w;
  }
  const prepared = def.marks.map((mark, index) => {
    const records = get(mark.source);
    const split = mark.group ?? mark.stack;
    const categories = groupKeys(records, split);
    check(categories.length <= 32, 'Use at most 32 series on one mark.');
    const styles = groupKeys(records, mark.hatch ?? mark.dash);
    check(styles.length <= 3, 'Use at most three hatch or dash styles.');
    const colors = categories.map(() => SERIES[series++ % SERIES.length]!);
    if (split) categories.forEach((name, i) => legend(name, colors[i]!));
    else if (mark.title) legend(mark.title, colors[0]!, `mark-${index}`);
    const start = bars;
    if (mark.type === 'bar') bars += mark.group ? categories.length : 1;
    const col = Array.isArray(mark.y) ? mark.y[1] : mark.y;
    const key = mark.shade ?? col;
    const axis = mark.axis ?? 0;
    const radius = mark.size ? Math.max(1, ...records.map(d => number(d, mark.size!))) : 1;
    const points: Point[] = [];
    for (const d of records) {
      if (value(d, key) === null) continue;
      const panel = facet ? panels.indexOf(category(d, facet.by)) : 0;
      check(panel >= 0, 'The source needs a matching panel.');
      if (mark.size) check(number(d, mark.size) >= 0, 'Point sizes must be nonnegative.');
      const p: Point = { d, key, panel, slot: slot(d, x.column), group: split ? categories.indexOf(category(d, split.by)) : 0, y: number(d, key) };
      if (Array.isArray(mark.y)) p.from = number(d, mark.y[0]);
      if (mark.whisker) p.whisker = [number(d, mark.whisker[0]), number(d, mark.whisker[1])];
      points.push(p);
    }
    points.sort((a, b) => a.group - b.group || a.slot - b.slot);
    if (mark.stack) {
      const totals = new Map<string, number>();
      for (const p of points) {
        const id = `${p.panel}:${p.slot}:${p.y < 0}`;
        p.from = totals.get(id) ?? 0;
        p.y += p.from;
        totals.set(id, p.y);
      }
    }
    return { mark, points, col, axis, start, radius, colors, styles };
  });
  const ranges = (def.annotations ?? []).flatMap(item => {
    const data = get(item.source);
    check(data.length <= 8, 'Use at most eight rows per annotation.');
    return data.map(d => {
      const columns = item.kind === 'rule' ? [item.value] : item.range;
      const values = columns.map(key => (item.axis === 'x' ? slot(d, key) : number(d, key)));
      check(values.every(Number.isFinite), 'Name a category that the axis includes.');
      return { item, d, columns, values };
    });
  });
  const xScale = band
    ? null
    : scale(
        [...allRows.map(d => xValue(d, x.column)), ...ranges.flatMap(r => (r.item.axis === 'x' ? r.values : []))],
        { type: x.type === 'log' ? 'log' : 'linear' },
        false,
      );
  const offset = (out.size ? legendY + 16 : 0) + (facet ? 30 : 0) + (ys.some(a => a.title) ? 22 : 0) + (x.side ? 32 : 0) + 15;
  const rowHeight = panelHeight + 84;
  const height = offset + Math.ceil(panels.length / wrap) * rowHeight - 20;
  check(height <= 7200, 'Use fewer rows or panels.');
  for (const [panel, name] of panels.entries()) {
    const left = (panel % wrap) * panelWidth + (horizontal || tile ? 130 : 68);
    const top = offset + Math.floor(panel / wrap) * rowHeight;
    const right = ((panel % wrap) + 1) * panelWidth - (ys.length > 1 ? 65 : 26);
    const bottom = top + panelHeight;
    const w = right - left;
    const h = bottom - top;
    check(w >= 25, 'Use fewer panels across.');
    const scales = ys.map((axis, i) => {
      const selected = prepared.filter(m => m.axis === i);
      const samples = selected.flatMap(m => m.points.filter(p => !axis.free || p.panel === panel).flatMap(p => [p.y, p.from ?? p.y, ...(p.whisker ?? [])]));
      if (!i) samples.push(...ranges.flatMap(r => (r.item.axis === 'y' ? r.values : [])));
      return scale(
        samples,
        axis,
        selected.some(m => m.mark.type === 'bar' || m.mark.type === 'area'),
      );
    });
    const span = (horizontal ? h : w) / names.length;
    const along = (n: number) => (horizontal ? top : left) + (xScale ? w * xScale.pos(n) : span * (n + 0.5));
    const up = (n: number, i = 0) => (horizontal ? left + w * scales[i]!.pos(n) : bottom - h * scales[i]!.pos(n));
    out.push(`<g data-anchor="panel-${panel}">`);
    if (facet) out.push(label(left, top - 22 - (ys.some(a => a.title) ? 20 : 0) - (x.side ? 30 : 0), fit(name, w)));
    const tickCount = Math.max(1, Math.floor((horizontal ? h : w) / (horizontal ? 22 : 70)));
    if (band || x.type === 'time') {
      const step = Math.ceil(names.length / tickCount);
      for (let i = 0; i < names.length; i += step) {
        const at = along(band ? i : instant(names[i]!));
        const entry = categoryRow.get(names[i]!);
        const cell = entry ? location(entry, x.column) : '';
        const display = formatted(names[i]!, x.format);
        out.push(
          horizontal
            ? label(left - 8, at + 4, fit(display, 114), 'end', 12, MUTED, cell)
            : label(at, x.side ? top - 9 : bottom + 21, fit(display, Math.max(40, span * step - 6)), 'middle', 12, MUTED, cell),
        );
      }
    } else for (const tick of xScale!.ticks) out.push(label(along(tick), x.side ? top - 9 : bottom + 21, formatted(tick, x.format), 'middle', 12, MUTED));
    if (x.title) out.push(label((right + left) / 2, bottom + 44, x.title, 'middle', 13, INK, !panel ? textId('x-title') : ''));
    ys.forEach((axis, i) => {
      if (axis.title)
        out.push(
          label(i ? right : left, top - 13 - (x.side ? 22 : 0), axis.title, i ? 'end' : 'start', 13, MUTED, !panel ? textId(i ? 'y2-title' : 'y-title') : ''),
        );
      if (tile) {
        tileKeys.forEach((key, j) => out.push(label(left - 7, top + (h * (j + 0.5)) / tileKeys.length + 4, fit(key, 116), 'end', 12, MUTED)));
        return;
      }
      for (const tick of scales[i]!.ticks) {
        const pos = up(tick, i);
        const words = formatted(tick, axis.format);
        if (!i) out.push(horizontal ? line(pos, top, pos, bottom, RULE) : line(left, pos, right, pos, RULE));
        out.push(
          horizontal ? label(pos, bottom + 21, words, 'middle', 12, MUTED) : label(i ? right + 7 : left - 7, pos + 4, words, i ? 'start' : 'end', 12, MUTED),
        );
      }
    });
    for (const { item, d, columns, values } of ranges) {
      const vertical = (item.axis === 'x') !== horizontal;
      const [a, b] = values.map(v => (item.axis === 'x' ? along(v) : up(v)));
      const attr = location(d, columns[0]!);
      if (b === undefined)
        out.push(line(vertical ? a! : left, vertical ? top : a!, vertical ? a! : right, vertical ? bottom : a!, MUTED, attr + ' stroke-dasharray="5 3"'));
      else {
        const lo = Math.min(a!, b),
          size = Math.abs(a! - b);
        out.push(rect(vertical ? lo : left, vertical ? top : lo, vertical ? size : w, vertical ? h : size, MUTED, attr + ' opacity="0.12"'));
      }
      if (item.labels)
        out.push(label(vertical ? a! + 5 : right, vertical ? top + 15 : a! - 6, notes(d, item.labels), vertical ? 'start' : 'end', 12, MUTED, attr));
    }
    for (const { mark, points, col, axis, start, radius, colors, styles } of prepared) {
      const bar = (span * 0.77) / Math.max(1, bars);
      let prev: Point | undefined;
      for (const p of points) {
        if (p.panel !== panel) continue;
        const { d, group, y, key } = p;
        const fill = color(d, key, mark.tone, colors[group]!);
        const attr = location(d, key) + attribute('aria-label', category(d, x.column) + ', ' + key + ' ' + formatted(value(d, key), ys[axis]?.format));
        let a = along(p.slot);
        let b = up(y, axis);
        const base = up(p.from ?? scales[axis]!.base, axis);
        if (mark.type === 'tile') {
          const size = h / tileKeys.length;
          b = top + (yKeys.get(category(d, col))! + 0.5) * size;
          const shade = scales[axis]!.pos(y);
          out.push(rect(a - span / 2 + 1, b - size / 2 + 1, Math.max(1, span - 2), size - 2, fill, attr + ` opacity="${num(0.11 + shade * 0.88)}"`));
        } else if (mark.type === 'bar') {
          a += bar * (start + (mark.group ? group : 0) + 0.5 - bars / 2);
          const edge = Math.min(base, b);
          const length = Math.abs(base - b);
          const style = mark.hatch ? styles.indexOf(category(d, mark.hatch.by)) : 0;
          out.push(
            rect(
              horizontal ? edge : a - bar / 2,
              horizontal ? a - bar / 2 : edge,
              horizontal ? length : bar,
              horizontal ? bar : length,
              fill,
              attr + (style ? ` fill-opacity="${style === 1 ? 0.62 : 0.33}" stroke="${fill}"` : ''),
            ),
          );
          if (style && length > 1) {
            const x0 = horizontal ? edge : a - bar / 2,
              y0 = horizontal ? a - bar / 2 : edge;
            const rw = horizontal ? length : bar,
              rh = horizontal ? bar : length;
            for (let dx = 0; dx < rw + rh; dx += 8) {
              const x1 = Math.max(0, dx - rh),
                x2 = Math.min(rw, dx);
              const point = (u: number) => (style === 1 ? x0 + u : x0 + rw - u);
              out.push(line(point(x1), y0 + dx - x1, point(x2), y0 + dx - x2, fill, ' pointer-events="none"'));
            }
          }
        } else {
          if (prev?.group === group && mark.type !== 'point' && (!band || p.slot - prev.slot <= 1)) {
            const px = along(prev.slot),
              py = up(prev.y, axis);
            if (mark.type === 'area') {
              const startY = up(prev.from ?? scales[axis]!.base, axis);
              out.push(`<polygon points="${[px, py, a, b, a, base, px, startY].map(num).join(' ')}" fill="${fill}" fill-opacity="0.28"${attr}/>`);
            }
            const style = mark.dash ? styles.indexOf(category(d, mark.dash.by)) : 0;
            out.push(line(px, py, a, b, fill, attr + ' stroke-width="2"' + (style ? ` stroke-dasharray="${style === 1 ? '6 3' : '2 3'}"` : '')));
          }
          const r = mark.size ? 13 * Math.sqrt(number(d, mark.size) / radius) : mark.type === 'point' ? 4 : 2.7;
          out.push(`<circle cx="${num(horizontal ? b : a)}" cy="${num(horizontal ? a : b)}" r="${num(r)}" fill="${fill}"${attr}/>`);
        }
        if (p.whisker) {
          const [lo, hi] = p.whisker.map(v => up(v, axis));
          out.push(line(horizontal ? lo! : a, horizontal ? a : lo!, horizontal ? hi! : a, horizontal ? a : hi!, INK, attr));
        }
        for (const [i, l] of (mark.labels ?? []).entries()) {
          const c = l.kind === 'text' ? key : l.column;
          const ink = l.kind === 'column' ? color(d, c, l.tone) : INK;
          const words = notes(d, [l], c === key ? ys[axis]?.format : undefined);
          out.push(
            label(
              horizontal ? b + 6 : a,
              horizontal ? a + 4 + 14 * i : mark.type === 'tile' ? b + 4 : b - 8 - 14 * i,
              words,
              horizontal ? 'start' : 'middle',
              12,
              ink,
              location(d, c),
            ),
          );
        }
        prev = p;
      }
    }
    out.push('</g>');
  }
  return { body: out.toString(), height };
}

export function renderDefinition(def: VisualDefinition, sources: VisualSources): RenderedVisual {
  const data = new Map(Object.entries(sources).map(([source, s]) => [source, s.data.map((row, index) => ({ row, index, source }))]));
  const get = (source = def.source) => {
    const rows = data.get(source);
    check(rows, `Missing source ${source}.`);
    return rows;
  };
  const part = def.kind === 'stat' ? stat(def, get()[0]!) : def.kind === 'table' ? table(def, get()) : chart(def, get);
  const caption = def.title ?? (def.kind === 'chart' ? def.marks.map(m => m.title ?? String(m.y)).join(', ') : 'Table');
  const y = def.title ? 46 : 16;
  const height = Math.ceil(part.height + y + (def.note ? 44 : 20));
  const head = def.title ? label(24, 29, def.title, 'start', 19, INK, textId('title') + ' font-weight="600"') : '';
  const foot = def.note ? label(24, height - 15, def.note, 'start', 12, MUTED, textId('note')) : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(caption)}" font-family="sans-serif"><rect width="${width}" height="${height}" fill="#fff"/>${head}<g transform="translate(0 ${y})">${part.body}</g>${foot}</svg>`;
  check(svg.length <= 4_000_000, 'The chart has too many marks or labels. Summarize the rows.');
  return { svg, width, height, title: caption };
}
