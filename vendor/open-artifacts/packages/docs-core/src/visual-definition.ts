/** The portable form of a chart. Source keys and column names are always literal. */
export type VisualRow = Record<string, number | string | boolean | null>;
export interface VisualSource {
  kind: 'data';
  data: VisualRow[];
}
export type VisualSources = Record<string, VisualSource>;
export type VisualFormat = { kind: 'number'; spec?: string; prefix?: string; suffix?: string } | { kind: 'time'; spec: string };
type Order = { kind: 'list'; values: string[] } | { kind: 'natural' };
type Split = { by: string; order?: Order; title?: string };
export type VisualTone = { column?: string; cutoffs?: number[]; reverse?: boolean };
export type VisualLabel = { kind: 'text'; text: string } | { kind: 'column'; column: string; format?: VisualFormat; tone?: VisualTone };
export type VisualMark = {
  type: 'line' | 'bar' | 'area' | 'point' | 'tile';
  y: string | [string, string];
  source?: string;
  title?: string;
  axis?: 1;
  group?: Split;
  stack?: Split;
  hatch?: Split;
  dash?: Split;
  shade?: string;
  size?: string;
  labels?: VisualLabel[];
  tone?: VisualTone;
  whisker?: [string, string];
};
interface XAxis {
  type: 'band' | 'time' | 'linear' | 'log';
  column: string;
  title?: string;
  format?: VisualFormat;
  order?: Order;
  period?: 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';
  side?: 'before';
}
export interface VisualAxis {
  type?: 'linear' | 'log';
  title?: string;
  format?: VisualFormat;
  min?: number;
  max?: number;
  free?: true;
  side?: 'after';
}
interface AnnotationBase {
  axis: 'x' | 'y';
  source?: string;
  labels?: VisualLabel[];
}
type VisualAnnotation = AnnotationBase & ({ kind: 'rule'; value: string } | { kind: 'span'; range: [string, string] });
interface Base {
  source: string;
  title?: string;
  note?: string;
}
export interface VisualChart extends Base {
  kind: 'chart';
  axes: { x: [XAxis]; y?: VisualAxis[] };
  marks: VisualMark[];
  annotations?: VisualAnnotation[];
  columns?: [Split];
  wrap?: number;
  orient?: 'horizontal';
}
interface Measure {
  column: string;
  format?: VisualFormat;
  tone?: VisualTone;
  labels?: VisualLabel[];
}
export interface VisualStat extends Base, Measure {
  kind: 'stat';
  title: string;
  deltas?: Measure[];
}
export interface VisualTable extends Base {
  kind: 'table';
  rows?: Split[];
  columns?: [Split];
  cells: { kind: 'column'; column: string; title?: string; tone?: VisualTone; format?: VisualFormat }[];
}
export type VisualDefinition = VisualChart | VisualStat | VisualTable;
export type VisualInput = { svg: string } | { definition: VisualDefinition; sources: VisualSources };

export function check(ok: unknown, issue: string): asserts ok {
  if (!ok) throw new Error(issue);
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function fields(value: unknown, keys: string, context: string): asserts value is Record<string, unknown> {
  check(record(value), `Give ${context} an object.`);
  const allowed = keys.split(' ');
  for (const key of Object.keys(value)) check(allowed.includes(key), `Unknown ${context} field ${key}. Expected ${keys}.`);
}

const word = (v: unknown, max = 120): v is string => typeof v === 'string' && v.length <= max && v.trim() !== '';
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e100;
const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(s => word(s));
function count(value: unknown, key: string, min: number, max: number): asserts value is unknown[] {
  check(Array.isArray(value) && value.length >= min && value.length <= max, `${key} needs ${min}–${max} entries.`);
}

function format(value: unknown): void {
  if (value === undefined) return;
  fields(value, 'kind spec prefix suffix', 'format');
  if (value.kind === 'time') {
    check(
      word(value.spec, 32) && !/%(?![YymbdHMS%])/u.test(value.spec) && value.prefix === undefined && value.suffix === undefined,
      'Use %Y, %y, %m, %b, %d, %H, %M or %S in a time format.',
    );
  } else {
    check(value.kind === 'number', 'Use a number or time format.');
    check(
      value.spec === undefined || (typeof value.spec === 'string' && /^(?:~s|,d|\+?\.[0-6][f%])$/.test(value.spec)),
      'Use ~s, ,d or fixed decimals such as .1f or +.1%.',
    );
    for (const part of [value.prefix, value.suffix]) check(part === undefined || word(part, 4), 'A numeric prefix or suffix has up to four characters.');
  }
}

function tone(value: unknown): void {
  if (value === undefined) return;
  fields(value, 'column cutoffs reverse', 'tone');
  if (value.cutoffs !== undefined) {
    count(value.cutoffs, 'cutoffs', 1, 2);
    check(
      value.cutoffs.every(finite) && (value.cutoffs.length === 1 || Number(value.cutoffs[0]) < Number(value.cutoffs[1])),
      'Order the cutoffs from low to high.',
    );
  }
  check(value.column === undefined || word(value.column), 'Name a tone column.');
  check(value.reverse === undefined || typeof value.reverse === 'boolean', 'reverse is a boolean.');
}

function labels(value: unknown): void {
  if (value === undefined) return;
  count(value, 'labels', 1, 2);
  for (const item of value) {
    fields(item, 'kind text column format tone', 'label');
    if (item.kind === 'text') check(word(item.text) && Object.keys(item).length === 2, 'Give a text label only its text.');
    else {
      check(item.kind === 'column' && word(item.column) && item.text === undefined, 'Name a column for each value label.');
      format(item.format);
      tone(item.tone);
    }
  }
}

function order(value: unknown): void {
  if (value === undefined) return;
  fields(value, 'kind values', 'order');
  if (value.kind === 'natural' && value.values === undefined) return;
  check(value.kind === 'list', 'Use a natural or list order.');
  count(value.values, 'order.values', 1, 5000);
  check(value.values.every(item => word(item)) && new Set(value.values).size === value.values.length, 'Order values are distinct strings.');
}

function split(value: unknown): void {
  fields(value, 'by order title', 'split');
  check(word(value.by) && (value.title === undefined || word(value.title)), 'A split names a column in by.');
  order(value.order);
}

function axes(chart: VisualChart): void {
  fields(chart.axes, 'x y', 'axes');
  count(chart.axes.x, 'axes.x', 1, 1);
  const x = chart.axes.x[0];
  fields(x, 'type column period title format order side', 'x axis');
  check(word(x.column) && ['time', 'band', 'linear', 'log'].includes(x.type), 'Name an x column with a time, band, linear or log axis.');
  check((x.title === undefined || word(x.title)) && (x.side === undefined || x.side === 'before'), 'An x axis may have a title and side before.');
  if (x.period !== undefined)
    check(x.type === 'time' && ['hour', 'day', 'week', 'month', 'quarter', 'year'].includes(x.period), 'Choose a period for a time axis.');
  check(x.type === 'band' ? !x.format : !x.order, 'Only a band axis takes order. Put its labels in the data itself.');
  format(x.format);
  order(x.order);
  const y = chart.axes.y === undefined ? [{}] : chart.axes.y;
  count(y, 'axes.y', 1, 2);
  for (const [i, axis] of y.entries()) {
    fields(axis, 'type title format min max free side', 'y axis');
    check(axis.title === undefined || word(axis.title), 'Use a text y title.');
    check(axis.type === undefined || axis.type === 'linear' || axis.type === 'log', 'Use a linear or log y axis.');
    check(i ? axis.side === 'after' : axis.side === undefined, 'Put side after on the second y axis only.');
    for (const limit of [axis.min, axis.max]) check(limit === undefined || (finite(limit) && (axis.type !== 'log' || Number(limit) > 0)), 'Invalid y limit.');
    check(axis.free === undefined || (axis.free === true && axis.min === undefined && axis.max === undefined), 'A free scale cannot use min or max.');
    format(axis.format);
  }
  if (y.length === 2)
    check(
      !chart.columns && !chart.orient && y.every(axis => axis.title) && JSON.stringify(y[0]!.format) !== JSON.stringify(y[1]!.format),
      'Use two distinct y formats and titles in a single upright chart.',
    );
}

function chartRules(chart: VisualChart): void {
  fields(chart, 'kind source title note axes marks annotations orient columns wrap', 'chart');
  axes(chart);
  const x = chart.axes.x[0];
  const y = chart.axes.y ?? [{}];
  count(chart.marks, 'marks', 1, 8);
  if (chart.orient !== undefined)
    check(chart.orient === 'horizontal' && x.type === 'band' && !chart.columns, 'Horizontal charts need one panel and a band x axis.');
  if (chart.wrap !== undefined)
    check(chart.columns && Number.isInteger(chart.wrap) && chart.wrap >= 1 && chart.wrap <= 6, 'wrap takes 1–6 panels when columns are given.');
  const used = new Set<string>();
  for (const mark of chart.marks) {
    fields(mark, 'type y source title axis group stack hatch dash shade size labels tone whisker', 'mark');
    const kind = mark.type;
    check(['bar', 'line', 'area', 'point', 'tile'].includes(kind), 'Choose bar, line, area, point or tile.');
    if (chart.orient) check(kind === 'bar' || kind === 'point', 'Use bars or points horizontally.');
    check(word(mark.y) || ((kind === 'area' || kind === 'bar') && pair(mark.y)), 'Use a y column or a pair for a bar or area.');
    check(mark.source === undefined || word(mark.source), 'Name a mark source.');
    check(mark.axis === undefined || (mark.axis === 1 && y.length === 2), 'axis 1 requires a second y axis.');
    if (y[mark.axis ?? 0]?.type === 'log') check(kind === 'line' || kind === 'point', 'Use a line or points for log y.');
    if (kind === 'bar' || kind === 'tile' || mark.stack) check(x.type === 'band' || x.period, 'Bars, tiles and stacks need a band or time periods.');
    if (kind === 'tile') {
      fields(mark, 'type y shade labels source', 'tile');
      check(
        chart.marks.length === 1 && word(mark.shade) && y.length === 1 && Object.keys(y[0]!).every(key => key === 'title'),
        'Use one tile mark, a shade column and only a title on the y axis.',
      );
    } else check(mark.shade === undefined, 'Only tiles take shade.');
    if (mark.whisker !== undefined) check(kind !== 'area' && pair(mark.whisker), 'Use two whisker columns on a line, point or bar.');
    if (mark.size !== undefined) check(kind === 'point' && word(mark.size) && !used.has('size'), 'Use size on a single point mark.');
    if (mark.stack !== undefined) check((kind === 'bar' || kind === 'area') && !mark.group && !Array.isArray(mark.y), 'Stack a single bar or area measure.');
    if (mark.hatch !== undefined) check(kind === 'bar', 'Only bars take hatch.');
    if (mark.dash !== undefined) check(kind === 'line', 'Only lines take dash.');
    for (const key of ['size', 'stack', 'hatch', 'dash'] as const)
      if (mark[key] !== undefined) {
        check(!used.has(key), `Use ${key} on one mark.`);
        used.add(key);
      }
    if (mark.title !== undefined) check(word(mark.title), 'Use a short mark title.');
    for (const s of [mark.stack, mark.group, mark.hatch, mark.dash])
      if (s !== undefined) {
        split(s);
        check(!mark.tone && !mark.title, 'Name a split on the split itself and leave tone off.');
        check(chart.columns?.[0]?.by !== s.by, 'Choose a different column for the series and the panels.');
      }
    labels(mark.labels);
    if (kind === 'tile' && mark.labels) check(mark.labels.length === 1 && mark.labels[0]?.kind === 'column', 'A tile takes one column label.');
    tone(mark.tone);
  }
  if (chart.annotations !== undefined) {
    count(chart.annotations, 'annotations', 0, 8);
    for (const item of chart.annotations) {
      fields(item, item?.kind === 'rule' ? 'kind axis value labels source' : 'kind axis range labels source', 'annotation');
      check(item.axis === 'x' || item.axis === 'y', 'Annotate on x or y.');
      check(item.kind === 'rule' ? word(item.value) : item.kind === 'span' && pair(item.range), 'Give a rule a value column, or a span two range columns.');
      check(item.source === undefined || word(item.source), 'Name an annotation source.');
      labels(item.labels);
    }
  }
}

export function assertVisual(input: unknown): asserts input is VisualInput {
  check(record(input), 'A drawing needs svg, or a definition with sources.');
  if (Object.hasOwn(input, 'svg')) {
    fields(input, 'svg', 'drawing');
    check(typeof input.svg === 'string', 'svg holds a string.');
    return;
  }
  fields(input, 'definition sources', 'visual');
  const { sources, definition: def } = input;
  check(record(sources) && record(def) && word(def.source) && Object.hasOwn(sources, def.source), 'Name the chart’s row source.');
  let total = 0;
  let bytes = 0;
  count(Object.keys(sources), 'sources', 1, 32);
  for (const [name, source] of Object.entries(sources)) {
    fields(source, 'kind data', 'source');
    check(word(name, 64) && source.kind === 'data', 'Use named inline data.');
    count(source.data, 'source.data', 1, 5000);
    total += source.data.length;
    check(total <= 5000, 'Reduce the data to 5000 rows.');
    for (const row of source.data) {
      check(record(row), 'Each row needs named columns.');
      count(Object.keys(row), 'columns per row', 1, 128);
      for (const [key, cell] of Object.entries(row)) {
        check(
          word(key) && (cell === null || typeof cell === 'boolean' || finite(cell) || (typeof cell === 'string' && cell.length <= 1024)),
          'Use text, numbers, booleans or null as values.',
        );
        bytes += key.length + (typeof cell === 'string' ? cell.length : 8);
        check(bytes <= 1000000, 'Reduce the data to one million characters.');
      }
    }
  }
  check(def.title === undefined || word(def.title, 40), 'Use a title of up to 40 characters.');
  check(def.note === undefined || word(def.note, 160), 'A note may have up to 160 characters.');
  if (def.columns !== undefined) {
    count(def.columns, 'columns', 1, 1);
    split(def.columns[0]);
  }
  if (def.kind === 'chart') {
    chartRules(def as VisualChart & Record<string, unknown>);
  } else if (def.kind === 'stat') {
    fields(def, 'kind source title note column format tone labels deltas', 'stat');
    check(word(def.title) && word(def.column) && (sources[def.source] as VisualSource).data.length === 1, 'A stat uses one row, one column and a title.');
    format(def.format);
    labels(def.labels);
    tone(def.tone);
    if (def.deltas !== undefined) {
      count(def.deltas, 'deltas', 0, 3);
      for (const delta of def.deltas) {
        fields(delta, 'column format tone labels', 'delta');
        check(word(delta.column), 'Name a delta column.');
        format(delta.format);
        labels(delta.labels);
        tone(delta.tone);
      }
    }
  } else {
    check(def.kind === 'table', 'Choose chart, stat or table.');
    fields(def, 'kind title source note rows columns cells', 'table');
    check(def.rows !== undefined || def.columns !== undefined, 'Name rows or columns for a table.');
    if (def.rows !== undefined) {
      count(def.rows, 'rows', 1, 2);
      def.rows.forEach(split);
    }
    count(def.cells, 'cells', 1, 10);
    for (const cell of def.cells) {
      fields(cell, 'kind column title format tone', 'table cell');
      check(cell.kind === 'column' && word(cell.column) && (cell.title === undefined || word(cell.title)), 'Use named column cells.');
      tone(cell.tone);
      format(cell.format);
    }
  }
}
