/**
 * Native slide chart model (`<x-chart>`): normalization, compact row encoding,
 * Excel serial-date and number formatting, spreadsheet grid editing, and
 * HTML attribute serialization. Pure TypeScript with zero UI dependencies.
 */

import { escapeAttribute, type HtmlElement, type HtmlNode } from '@openartifactsai/dc/html';
import { LIMITS } from '../limits.ts';

export const DEFAULT_CHART_GAP = 60;
export const DEFAULT_CHART_HOLE = 60;

export type ChartKind = 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut' | 'scatter';
export type ChartComboKind = 'column' | 'line' | 'area';
export type ChartLabelMode = 'none' | 'value' | 'percent' | 'name' | 'name value' | 'name percent';
export type ChartLabelPlace = 'outside' | 'inside' | 'center' | 'below' | 'left' | 'right' | 'fit';
export type ChartLegendPosition = 'none' | 'top' | 'bottom' | 'left' | 'right' | 'end';
export type ChartSymbolKind = 'square' | 'diamond' | 'triangle' | 'plus' | 'x' | 'star' | 'dash';
export type ChartTrendKind = 'exp' | 'log' | 'power' | 'poly' | 'average';

export const CHART_KINDS: readonly ChartKind[] = ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter'];
export const CHART_COMBO_KINDS: readonly ChartComboKind[] = ['column', 'line', 'area'];
export const CHART_LABEL_MODES: readonly ChartLabelMode[] = ['none', 'value', 'percent', 'name', 'name value', 'name percent'];
export const CHART_LABEL_PLACES: readonly ChartLabelPlace[] = ['outside', 'inside', 'center', 'below', 'left', 'right', 'fit'];
export const CHART_LEGEND_POSITIONS: readonly ChartLegendPosition[] = ['none', 'top', 'bottom', 'left', 'right', 'end'];

/** Default 8-swatch series cycle used when a series omits an explicit color. */
export const CHART_PALETTE: readonly string[] = Object.freeze([
  '#257de0', '#f47230', '#00b894', '#f2a600',
  '#ee7fac', '#008a17', '#6a4ce2', '#ec4647',
]);

export interface ChartPointSpec {
  color?: string;
  pull?: number;
  edgeColor?: string;
  labelColor?: string;
  labelBackColor?: string;
  labelSize?: number;
  labelBold?: boolean;
  labelRoom?: number;
  labelAt?: ChartLabelPlace;
  shift?: string;
  error?: string;
}

export interface ChartSeriesSpec {
  name: string;
  values: Array<number | null>;
  color?: string;
  kind?: ChartComboKind;
  axis?: 'right';
  labels?: ChartLabelMode;
  labelsAt?: ChartLabelPlace;
  labelsColor?: string;
  labelsBackColor?: string;
  labelsEdgeColor?: string;
  labelsFormat?: string;
  line?: boolean;
  width?: number;
  dashed?: boolean;
  dotted?: boolean;
  smooth?: boolean;
  markers?: boolean;
  markerSize?: number;
  symbol?: ChartSymbolKind;
  markerColor?: string;
  leaderColor?: string;
  edgeColor?: string;
  fadeColor?: string;
  fadeAcross?: boolean;
  key?: boolean;
  total?: boolean;
  sizes?: boolean;
  trend?: boolean;
  trendKind?: ChartTrendKind;
  trendOrder?: number;
  trendBefore?: number;
  trendAfter?: number;
  trendFrom?: number;
  trendName?: string;
  trendColor?: string;
  trendWidth?: number;
  trendDashed?: boolean;
  error?: string;
  errorColor?: string;
  errorWidth?: number;
  points?: Record<number, ChartPointSpec>;
}

export interface ChartSpec {
  kind: ChartKind;
  title?: string;
  corner?: string;
  categories: string[];
  series: ChartSeriesSpec[];
  stack?: 'stacked' | 'percent';
  totals?: boolean;
  waterfall?: 'joined' | 'apart';
  funnel?: boolean;
  radar?: 'lines' | 'filled';
  legend?: ChartLegendPosition;
  align?: 'center';
  format?: string;
  labels?: ChartLabelMode;
  labelsAt?: ChartLabelPlace;
  labelsColor?: string;
  labelsBackColor?: string;
  labelsEdgeColor?: string;
  labelsFormat?: string;
  labelsSize?: number;
  labelsBold?: boolean;
  labelsUpright?: boolean;
  labelsJoin?: ',' | ';' | '.' | 'space';
  legendSize?: number;
  legendOver?: boolean;
  legendColor?: string;
  legendBold?: boolean;
  legendBackColor?: string;
  legendEdgeColor?: string;
  ySize?: number;
  yColor?: string;
  yBold?: boolean;
  y2Color?: string;
  y2TitleColor?: string;
  axisTitlesSize?: number;
  axisTitlesColor?: string;
  plotColor?: string;
  plotEdgeColor?: string;
  minorGridColor?: string;
  xMinorGridColor?: string;
  minorSteps?: number;
  xAt?: 'axis' | 'far';
  yCross?: number;
  titleSize?: number;
  titleColor?: string;
  titleBold?: boolean;
  xTitle?: string;
  xTitleAt?: string;
  xMin?: number;
  xMax?: number;
  xStep?: number;
  xFormat?: string;
  xLabels?: boolean;
  xGrid?: boolean;
  xReverse?: boolean;
  xLog?: boolean;
  yTitle?: string;
  yTitleAt?: string;
  yMin?: number;
  yMax?: number;
  yStep?: number;
  yFormat?: string;
  yLabels?: boolean;
  yGrid?: boolean;
  yReverse?: boolean;
  yLog?: boolean;
  y2Title?: string;
  y2TitleAt?: string;
  y2Min?: number;
  y2Max?: number;
  y2Step?: number;
  y2Format?: string;
  y2Labels?: boolean;
  y2Grid?: boolean;
  y2Reverse?: boolean;
  y2Log?: boolean;
  gridColor?: string;
  axisColor?: string;
  gridWidth?: number;
  axisWidth?: number;
  ticks?: boolean;
  axisTitlesBold?: boolean;
  xTurn?: boolean;
  xUpright?: boolean;
  xEdge?: boolean;
  xEvery?: number;
  plot?: string;
  titleAt?: string;
  legendAt?: string;
  table?: boolean;
  xDates?: boolean;
  buildWipe?: 'left' | 'right' | 'top' | 'bottom';
  yLine?: boolean;
  y2Line?: boolean;
  yLineColor?: string;
  ySide?: 'far';
  edges?: boolean;
  gap?: number;
  overlap?: number;
  hole?: number;
  angle?: number;
  tilt?: number;
  bubbleScale?: number;
  bubbleBy?: 'width';
  blanks?: 'zero' | 'join';
  build?: 'series' | 'category';
  buildAxes?: 'shown';
}

export type ChartDisplayKind =
  | 'column'
  | 'stacked-column'
  | 'bar'
  | 'stacked-bar'
  | 'line'
  | 'area'
  | 'combo'
  | 'pie'
  | 'doughnut'
  | 'scatter'
  | 'bubble'
  | 'radar'
  | 'waterfall'
  | 'funnel';

const MAX_CELLS = LIMITS.chartKb * 200;
const MAX_SERIES = 200;
const MAX_TEXT = 200;
const MAX_NUM = 1e15;
const COMPACT_MIN_CELLS = 300;

function isHexDigits(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
    if (!ok) return false;
  }
  return true;
}

export function normalizeChartColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('#')) return undefined;
  const digits = trimmed.slice(1);
  if (!isHexDigits(digits)) return undefined;
  if (digits.length === 6 || digits.length === 8) return `#${digits.toLowerCase()}`;
  if (digits.length === 3) {
    const [r, g, b] = digits.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return undefined;
}

const optText = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const s = raw.replace(/\r\n?/g, '\n').trim().slice(0, MAX_TEXT);
  return s === '' ? undefined : s;
};

const boolOption = (raw: unknown): boolean | undefined => {
  if (raw === true || raw === 'on' || raw === 'true' || raw === '') return true;
  if (raw === false || raw === 'off' || raw === 'false') return false;
  return undefined;
};

const numOption = (lo: number, hi: number) => (raw: unknown): number | undefined => {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw.replace(/px$/, '')) : NaN;
  return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
};

const enumOption = <T extends string>(allowed: readonly T[]) => (raw: unknown): T | undefined =>
  typeof raw === 'string' ? allowed.find((item) => item === raw) : undefined;

const coordsOption = (...lengths: number[]) => (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const parts = raw.trim().split(/\s+/);
  return lengths.includes(parts.length) && parts.every((p) => /^(?:0(?:\.\d{1,6})?|1)$/.test(p)) ? parts.join(' ') : undefined;
};

type OptionParser = (raw: unknown) => unknown;

function axisOptionParsers(prefix: 'x' | 'y' | 'y2'): Record<string, OptionParser> {
  return {
    [`${prefix}Title`]: optText,
    [`${prefix}TitleAt`]: coordsOption(2),
    [`${prefix}Min`]: numOption(-MAX_NUM, MAX_NUM),
    [`${prefix}Max`]: numOption(-MAX_NUM, MAX_NUM),
    [`${prefix}Step`]: numOption(1e-12, MAX_NUM),
    [`${prefix}Format`]: optText,
    [`${prefix}Labels`]: boolOption,
    [`${prefix}Grid`]: boolOption,
    [`${prefix}Reverse`]: boolOption,
    [`${prefix}Log`]: boolOption,
  };
}

const LABEL_OPTION_PARSERS: Record<string, OptionParser> = {
  labels: (v) => (v === '' ? 'value' : enumOption(CHART_LABEL_MODES)(v)),
  labelsAt: enumOption(CHART_LABEL_PLACES),
  labelsColor: normalizeChartColor,
  labelsBackColor: normalizeChartColor,
  labelsEdgeColor: normalizeChartColor,
  labelsFormat: optText,
};

export const CHART_OPTION_PARSERS: Readonly<Record<string, OptionParser>> = {
  stack: enumOption(['stacked', 'percent'] as const),
  totals: boolOption,
  waterfall: enumOption(['joined', 'apart'] as const),
  funnel: boolOption,
  radar: enumOption(['lines', 'filled'] as const),
  legend: enumOption(CHART_LEGEND_POSITIONS),
  align: enumOption(['center'] as const),
  format: optText,
  ...LABEL_OPTION_PARSERS,
  labelsSize: numOption(4, 200),
  labelsBold: boolOption,
  labelsUpright: boolOption,
  labelsJoin: enumOption([',', ';', '.', 'space'] as const),
  legendSize: numOption(4, 200),
  legendOver: boolOption,
  legendColor: normalizeChartColor,
  legendBold: boolOption,
  legendBackColor: normalizeChartColor,
  legendEdgeColor: normalizeChartColor,
  ySize: numOption(4, 200),
  yColor: normalizeChartColor,
  yBold: boolOption,
  y2Color: normalizeChartColor,
  y2TitleColor: normalizeChartColor,
  axisTitlesSize: numOption(4, 200),
  axisTitlesColor: normalizeChartColor,
  plotColor: normalizeChartColor,
  plotEdgeColor: normalizeChartColor,
  minorGridColor: normalizeChartColor,
  xMinorGridColor: normalizeChartColor,
  minorSteps: numOption(2, 50),
  xAt: enumOption(['axis', 'far'] as const),
  yCross: numOption(-MAX_NUM, MAX_NUM),
  titleSize: numOption(4, 200),
  titleColor: normalizeChartColor,
  titleBold: boolOption,
  ...axisOptionParsers('x'),
  ...axisOptionParsers('y'),
  ...axisOptionParsers('y2'),
  gridColor: normalizeChartColor,
  axisColor: normalizeChartColor,
  gridWidth: numOption(0.5, 32),
  axisWidth: numOption(0.5, 32),
  ticks: boolOption,
  axisTitlesBold: boolOption,
  xTurn: boolOption,
  xUpright: boolOption,
  xEdge: boolOption,
  xEvery: numOption(1, MAX_CELLS),
  plot: coordsOption(4),
  titleAt: coordsOption(2),
  legendAt: coordsOption(2, 4),
  table: boolOption,
  xDates: boolOption,
  buildWipe: enumOption(['left', 'right', 'top', 'bottom'] as const),
  yLine: boolOption,
  y2Line: boolOption,
  yLineColor: normalizeChartColor,
  ySide: enumOption(['far'] as const),
  edges: boolOption,
  gap: numOption(0, 500),
  overlap: numOption(-100, 100),
  hole: numOption(10, 90),
  angle: numOption(0, 360),
  tilt: numOption(10, 90),
  bubbleScale: numOption(0, 300),
  bubbleBy: enumOption(['width'] as const),
  blanks: enumOption(['zero', 'join'] as const),
  build: enumOption(['series', 'category'] as const),
  buildAxes: enumOption(['shown'] as const),
};

export const CHART_SERIES_PARSERS: Readonly<Record<string, OptionParser>> = {
  kind: enumOption(CHART_COMBO_KINDS),
  axis: enumOption(['right'] as const),
  ...LABEL_OPTION_PARSERS,
  line: boolOption,
  width: numOption(0.5, 32),
  dashed: boolOption,
  dotted: boolOption,
  smooth: boolOption,
  markers: boolOption,
  markerSize: numOption(2, 64),
  symbol: enumOption(['square', 'diamond', 'triangle', 'plus', 'x', 'star', 'dash'] as const),
  markerColor: normalizeChartColor,
  leaderColor: normalizeChartColor,
  edgeColor: normalizeChartColor,
  fadeColor: normalizeChartColor,
  fadeAcross: boolOption,
  key: boolOption,
  total: boolOption,
  sizes: boolOption,
  trend: boolOption,
  trendKind: enumOption(['exp', 'log', 'power', 'poly', 'average'] as const),
  trendOrder: numOption(2, 255),
  trendBefore: numOption(0, MAX_NUM),
  trendAfter: numOption(0, MAX_NUM),
  trendFrom: numOption(-MAX_NUM, MAX_NUM),
  trendName: optText,
  trendColor: normalizeChartColor,
  trendWidth: numOption(0.5, 32),
  trendDashed: boolOption,
  error: (v) => (typeof v === 'string' && /^\d{1,15}(?:\.\d{1,15})?%?$/.test(v) ? v : undefined),
  errorColor: normalizeChartColor,
  errorWidth: numOption(0.5, 32),
};

export const CHART_POINT_PARSERS: Readonly<Record<string, OptionParser>> = {
  pull: numOption(1, 100),
  edgeColor: normalizeChartColor,
  labelColor: normalizeChartColor,
  labelBackColor: normalizeChartColor,
  labelSize: numOption(4, 200),
  labelBold: boolOption,
  labelRoom: numOption(0.01, 1),
  labelAt: enumOption(CHART_LABEL_PLACES),
  shift: (raw) => {
    if (typeof raw !== 'string') return undefined;
    const p = raw.trim().split(/\s+/);
    return p.length === 2 && p.every((s) => /^-?(?:0(?:\.\d{1,6})?|1)$/.test(s)) ? p.join(' ') : undefined;
  },
  error: (raw) => {
    if (typeof raw !== 'string') return undefined;
    const p = raw.trim().split(/\s+/);
    return p.length === 2 && p.every((s) => /^\d{1,15}(?:\.\d{1,15})?$/.test(s)) ? p.join(' ') : undefined;
  },
};

function toKebab(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

export function parseChartOptionAttrs(read: (attrName: string) => unknown): Partial<ChartSpec> {
  const out: Record<string, unknown> = {};
  for (const [key, parse] of Object.entries(CHART_OPTION_PARSERS)) {
    const val = parse(read(toKebab(key)));
    if (val !== undefined) out[key] = val;
  }
  return out as Partial<ChartSpec>;
}

export function serializeChartOptionAttrs(spec: ChartSpec): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const src = spec as unknown as Record<string, unknown>;
  for (const key of Object.keys(CHART_OPTION_PARSERS)) {
    const val = src[key];
    if (val === undefined) continue;
    out.push([toKebab(key), typeof val === 'boolean' ? (val ? 'on' : 'off') : String(val)]);
  }
  return out;
}

export function parseChartSeriesAttrs(read: (attrName: string) => unknown): Partial<ChartSeriesSpec> {
  const out: Record<string, unknown> = {};
  for (const [key, parse] of Object.entries(CHART_SERIES_PARSERS)) {
    const val = parse(read(`data-${toKebab(key)}`));
    if (val !== undefined) out[key] = val;
  }
  return out as Partial<ChartSeriesSpec>;
}

export function serializeChartSeriesAttrs(series: ChartSeriesSpec): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const src = series as unknown as Record<string, unknown>;
  for (const key of Object.keys(CHART_SERIES_PARSERS)) {
    const val = src[key];
    if (val === undefined) continue;
    out.push([`data-${toKebab(key)}`, typeof val === 'boolean' ? (val ? 'on' : 'off') : String(val)]);
  }
  return out;
}

export function parseChartPointAttrs(read: (attrName: string) => unknown): ChartPointSpec {
  const out: Record<string, unknown> = {};
  for (const [key, parse] of Object.entries(CHART_POINT_PARSERS)) {
    const val = parse(read(`data-${toKebab(key)}`));
    if (val !== undefined) out[key] = val;
  }
  return out as ChartPointSpec;
}

export function serializeChartPointAttrs(point: ChartPointSpec | undefined): Array<[string, string]> {
  if (!point) return [];
  const out: Array<[string, string]> = [];
  const src = point as unknown as Record<string, unknown>;
  for (const key of Object.keys(CHART_POINT_PARSERS)) {
    const val = src[key];
    if (val === undefined) continue;
    out.push([`data-${toKebab(key)}`, typeof val === 'boolean' ? (val ? 'on' : 'off') : String(val)]);
  }
  return out;
}

/** Cell count budget check for spreadsheet editing and serialization. */
export function chartFitsLimits(rowCount: number, seriesCount: number): boolean {
  if (seriesCount < 1 || seriesCount > MAX_SERIES || rowCount < 1) return false;
  return rowCount * (seriesCount + 1) <= MAX_CELLS;
}

/** True when a chart should serialize its body rows via compact `data-rows`. */
export function usesCompactRows(chart: ChartSpec): boolean {
  const total = chart.categories.length * (chart.series.length + 1);
  if (total < COMPACT_MIN_CELLS) return false;
  return chart.series.every((s) => !s.points || Object.keys(s.points).length === 0);
}

/** Packs category names and series numbers into a flat JSON array `[cols, cat0, v00, v01, ...]`. */
export function packCompactChartRows(chart: ChartSpec): Array<number | string> {
  const out: Array<number | string> = [chart.series.length + 1];
  for (let r = 0; r < chart.categories.length; r++) {
    out.push(chart.categories[r] ?? '');
    for (const s of chart.series) {
      const v = s.values[r];
      out.push(v === null || v === undefined || !Number.isFinite(v) ? '' : v);
    }
  }
  return out;
}

/** Unpacks a compact `data-rows` JSON string into rows of cell text. */
export function unpackCompactChartRows(raw: string): string[][] {
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length < 2) return [];
    const cols = Number(arr[0]);
    if (!Number.isInteger(cols) || cols < 2 || cols > MAX_SERIES + 1) return [];
    const rows: string[][] = [];
    for (let i = 1; i + cols <= arr.length; i += cols) {
      const row: string[] = [];
      for (let c = 0; c < cols; c++) {
        const cell = arr[i + c];
        row.push(cell === null || cell === undefined ? '' : String(cell));
      }
      rows.push(row);
    }
    return rows;
  } catch {
    return [];
  }
}

/** Parses one chart table cell into a finite number or null (empty/non-numeric). */
export function parseChartNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,%\s]/g, '').replace(/,/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || Math.abs(n) > MAX_NUM) return null;
  return raw.trim().endsWith('%') ? n / 100 : n;
}

/** Normalizes any chart spec into a clean, bounded {@link ChartSpec}. */
export function normalizeChartSpec(raw: Partial<ChartSpec>): ChartSpec {
  const kind: ChartKind = CHART_KINDS.includes(raw.kind as ChartKind) ? (raw.kind as ChartKind) : 'column';
  const categories = (raw.categories ?? []).slice(0, MAX_CELLS).map((c) => String(c ?? '').slice(0, MAX_TEXT));
  const series = (raw.series ?? []).slice(0, MAX_SERIES).map((s, idx): ChartSeriesSpec => {
    const values = Array.from({ length: categories.length }, (_, r) => {
      const v = s.values[r];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    });
    return {
      ...s,
      name: String(s.name ?? `Series ${idx + 1}`).slice(0, MAX_TEXT),
      values,
      ...(s.color ? { color: normalizeChartColor(s.color) } : {}),
    };
  });
  return {
    ...raw,
    kind,
    categories: categories.length > 0 ? categories : ['Category 1'],
    series: series.length > 0 ? series : [{ name: 'Series 1', values: [0] }],
  };
}

/** Resolves the high-level display chart kind (combining kind + stack/waterfall/funnel/radar/bubble/combo). */
export function chartDisplayKind(chart: ChartSpec): ChartDisplayKind {
  if (chart.waterfall) return 'waterfall';
  if (chart.funnel) return 'funnel';
  if (chart.radar) return 'radar';
  if (chart.kind === 'scatter' && chart.series.some((s) => s.sizes)) return 'bubble';
  if (chart.kind === 'column' && chart.series.some((s) => s.kind && s.kind !== 'column')) return 'combo';
  if (chart.kind === 'column' && chart.stack) return 'stacked-column';
  if (chart.kind === 'bar' && chart.stack) return 'stacked-bar';
  return chart.kind;
}

/** Returns a new chart spec switched to the requested high-level display kind. */
export function setChartDisplayKind(chart: ChartSpec, next: ChartDisplayKind): ChartSpec {
  const base: ChartSpec = { ...chart };
  delete base.stack;
  delete base.waterfall;
  delete base.funnel;
  delete base.radar;
  base.series = base.series.map((s) => {
    const copy = { ...s };
    delete copy.kind;
    delete copy.sizes;
    return copy;
  });

  switch (next) {
    case 'column':
      return { ...base, kind: 'column' };
    case 'stacked-column':
      return { ...base, kind: 'column', stack: 'stacked' };
    case 'bar':
      return { ...base, kind: 'bar' };
    case 'stacked-bar':
      return { ...base, kind: 'bar', stack: 'stacked' };
    case 'line':
      return { ...base, kind: 'line' };
    case 'area':
      return { ...base, kind: 'area' };
    case 'combo':
      return {
        ...base,
        kind: 'column',
        series: base.series.map((s, i) => (i === base.series.length - 1 && base.series.length > 1 ? { ...s, kind: 'line' } : s)),
      };
    case 'pie':
      return { ...base, kind: 'pie' };
    case 'doughnut':
      return { ...base, kind: 'doughnut', hole: base.hole ?? DEFAULT_CHART_HOLE };
    case 'scatter':
      return { ...base, kind: 'scatter' };
    case 'bubble':
      return {
        ...base,
        kind: 'scatter',
        series: base.series.map((s, i) => (i === base.series.length - 1 && base.series.length > 1 ? { ...s, sizes: true } : s)),
      };
    case 'radar':
      return { ...base, kind: 'line', radar: 'lines' };
    case 'waterfall':
      return { ...base, kind: 'column', waterfall: 'joined' };
    case 'funnel':
      return { ...base, kind: 'bar', funnel: true };
  }
}

/** Formats an Excel serial date number (1900 epoch) using a short date format string. */
export function formatChartDay(serial: number, format = 'd mmm', locale = 'en-US'): string {
  if (!Number.isFinite(serial)) return '';
  const ms = (serial - 25569) * 86_400_000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(serial);
  const opts: Intl.DateTimeFormatOptions = { timeZone: 'UTC' };
  if (/yyyy/i.test(format)) opts.year = 'numeric';
  else if (/yy/i.test(format)) opts.year = '2-digit';
  if (/mmmm/i.test(format)) opts.month = 'long';
  else if (/mmm/i.test(format)) opts.month = 'short';
  else if (/m/i.test(format)) opts.month = 'numeric';
  if (/d/i.test(format)) opts.day = 'numeric';
  return new Intl.DateTimeFormat(locale, opts).format(date);
}

/** Formats a chart numeric value according to a compact Excel-style format code. */
export function formatChartValue(value: number | null | undefined, format?: string, locale = 'en-US'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const fmt = format?.trim() ?? '';
  if (!fmt || fmt === 'General') {
    const abs = Math.abs(value);
    const digits = abs >= 100 || Number.isInteger(value) ? 0 : abs >= 1 ? 1 : 2;
    return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  }
  const pct = fmt.includes('%');
  const scaled = pct ? value * 100 : value;
  const decMatch = /\.([0#]+)/.exec(fmt);
  const frac = decMatch ? decMatch[1]!.length : 0;
  const prefixMatch = /^([^\d#0.,%+-]+)/.exec(fmt);
  const suffixMatch = /([^\d#0.,%+-]+)$/.exec(fmt.replace(/%/g, ''));
  const num = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decMatch && decMatch[1]!.includes('0') ? frac : 0,
    maximumFractionDigits: frac,
    useGrouping: fmt.includes(','),
  }).format(scaled);
  return `${prefixMatch?.[1] ?? ''}${num}${pct ? '%' : ''}${suffixMatch?.[1] ?? ''}`;
}

/** Converts a chart's categories and series into a 2D editable grid of strings (row 0 = headers). */
export function chartToCells(chart: ChartSpec): string[][] {
  const header = [chart.corner ?? '', ...chart.series.map((s) => s.name)];
  const rows = chart.categories.map((cat, r) => [
    cat,
    ...chart.series.map((s) => {
      const v = s.values[r];
      return v === null || v === undefined ? '' : String(v);
    }),
  ]);
  return [header, ...rows];
}

/** Applies a 2D edited string grid back onto an existing chart spec, preserving series styling. */
export function applyCellsToChart(chart: ChartSpec, cells: readonly (readonly string[])[]): ChartSpec | null {
  if (cells.length < 2) return null;
  const header = cells[0] ?? [];
  const seriesCount = Math.max(0, header.length - 1);
  const rowCount = cells.length - 1;
  if (!chartFitsLimits(rowCount, seriesCount)) return null;

  const categories = cells.slice(1).map((row) => String(row[0] ?? '').slice(0, MAX_TEXT));
  const series: ChartSeriesSpec[] = Array.from({ length: seriesCount }, (_, sIdx) => {
    const existing = chart.series[sIdx];
    const values = cells.slice(1).map((row) => parseChartNumber(String(row[sIdx + 1] ?? '')));
    return {
      ...(existing ?? {}),
      name: String(header[sIdx + 1] ?? `Series ${sIdx + 1}`).slice(0, MAX_TEXT),
      values,
    };
  });
  const corner = String(header[0] ?? '').trim();
  return normalizeChartSpec({
    ...chart,
    ...(corner ? { corner } : { corner: undefined }),
    categories,
    series,
  });
}

/** Transposes a chart's rows and columns (switching categories and series). */
export function transposeChart(chart: ChartSpec): ChartSpec | null {
  const grid = chartToCells(chart);
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  if (rows < 2 || cols < 2) return null;
  const transposed: string[][] = Array.from({ length: cols }, (_, c) =>
    Array.from({ length: rows }, (_, r) => grid[r]?.[c] ?? ''),
  );
  return applyCellsToChart({ ...chart, series: [] }, transposed);
}

/** Lists every visible text label in a chart (for search, clipboard, and comments). */
export function chartTextStrings(chart: ChartSpec): string[] {
  const out: string[] = [];
  if (chart.title) out.push(chart.title);
  if (chart.xTitle) out.push(chart.xTitle);
  if (chart.yTitle) out.push(chart.yTitle);
  if (chart.y2Title) out.push(chart.y2Title);
  for (const s of chart.series) out.push(s.name);
  for (const c of chart.categories) out.push(c);
  return out;
}

/** Maps every editable string inside a chart (for Find & Replace). */
export function mapChartStrings(chart: ChartSpec, fn: (text: string) => string): ChartSpec {
  return {
    ...chart,
    ...(chart.title !== undefined ? { title: fn(chart.title) } : {}),
    ...(chart.xTitle !== undefined ? { xTitle: fn(chart.xTitle) } : {}),
    ...(chart.yTitle !== undefined ? { yTitle: fn(chart.yTitle) } : {}),
    ...(chart.y2Title !== undefined ? { y2Title: fn(chart.y2Title) } : {}),
    series: chart.series.map((s) => ({ ...s, name: fn(s.name) })),
    categories: chart.categories.map(fn),
  };
}

/** Maps every explicit color inside a chart (used by Theme restyle). */
export function mapChartColors(chart: ChartSpec, fn: (color: string) => string): ChartSpec {
  const mapOpt = (c: string | undefined): string | undefined => (c ? normalizeChartColor(fn(c)) ?? c : undefined);
  const next: ChartSpec = { ...chart };
  const colorKeys = [
    'labelsColor', 'labelsBackColor', 'labelsEdgeColor', 'legendColor', 'legendBackColor', 'legendEdgeColor',
    'yColor', 'y2Color', 'y2TitleColor', 'axisTitlesColor', 'plotColor', 'plotEdgeColor', 'minorGridColor',
    'xMinorGridColor', 'titleColor', 'gridColor', 'axisColor', 'yLineColor',
  ] as const;
  for (const key of colorKeys) {
    const val = next[key];
    if (val !== undefined) next[key] = mapOpt(val);
  }
  next.series = next.series.map((s) => ({
    ...s,
    ...(s.color ? { color: mapOpt(s.color) } : {}),
    ...(s.edgeColor ? { edgeColor: mapOpt(s.edgeColor) } : {}),
    ...(s.markerColor ? { markerColor: mapOpt(s.markerColor) } : {}),
    ...(s.labelsColor ? { labelsColor: mapOpt(s.labelsColor) } : {}),
    ...(s.points
      ? {
          points: Object.fromEntries(
            Object.entries(s.points).map(([k, p]) => [
              k,
              { ...p, ...(p.color ? { color: mapOpt(p.color) } : {}), ...(p.edgeColor ? { edgeColor: mapOpt(p.edgeColor) } : {}) },
            ]),
          ),
        }
      : {}),
  }));
  return next;
}

/** Series color fallback from {@link CHART_PALETTE}. */
export function seriesColor(chart: ChartSpec, index: number): string {
  return chart.series[index]?.color ?? CHART_PALETTE[index % CHART_PALETTE.length]!;
}

/** Alias kept for slide model references. */
export type ChartData = ChartSpec;

function attrLookup(el: HtmlElement): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const attr of el.attrs) map.set(attr.name.toLowerCase(), attr.value);
  return map;
}

function innerText(nodes: readonly HtmlNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text') out += n.value;
    else if (n.type === 'element') {
      if (n.tag === 'br') out += '\n';
      else out += innerText(n.children);
    }
  }
  return out.trim();
}

function escapeChartText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

/** Reads an `<x-chart>` element (supporting inner `<table>` with `<caption>`, `<thead>`/`<tr>`, and compact `data-rows`). */
export function readChartElement(
  el: HtmlElement,
  attrs: ReadonlyMap<string, string | null>,
): { ok: true; chart: ChartSpec } | { ok: false; error: string } {
  const readAttr = (name: string): unknown => attrs.get(name) ?? undefined;
  const kindRaw = (attrs.get('kind') ?? 'column').trim().toLowerCase();
  const kind: ChartKind = CHART_KINDS.includes(kindRaw as ChartKind) ? (kindRaw as ChartKind) : 'column';
  const options = parseChartOptionAttrs(readAttr);
  const alt = attrs.get('alt')?.trim();
  const tableEl = el.children.find((c): c is HtmlElement => c.type === 'element' && c.tag === 'table');

  let title = options.title ?? (attrs.get('title')?.trim() || undefined);
  let corner = options.corner;
  const categories: string[] = [];
  const series: ChartSeriesSpec[] = [];

  if (tableEl) {
    const tableAttrs = attrLookup(tableEl);
    const captionEl = tableEl.children.find((c): c is HtmlElement => c.type === 'element' && c.tag === 'caption');
    if (captionEl) {
      const cap = innerText(captionEl.children);
      if (cap) title = cap;
    }

    const rowEls: HtmlElement[] = [];
    const gatherRows = (nodes: readonly HtmlNode[]): void => {
      for (const n of nodes) {
        if (n.type !== 'element') continue;
        if (n.tag === 'tr') rowEls.push(n);
        else if (n.tag === 'thead' || n.tag === 'tbody' || n.tag === 'tfoot') gatherRows(n.children);
      }
    };
    gatherRows(tableEl.children);

    if (rowEls.length > 0) {
      const headerCells = rowEls[0]!.children.filter((c): c is HtmlElement => c.type === 'element' && (c.tag === 'th' || c.tag === 'td'));
      if (headerCells.length > 0) {
        const firstText = innerText(headerCells[0]!.children);
        if (firstText) corner = firstText;
        for (let i = 1; i < headerCells.length; i++) {
          const th = headerCells[i]!;
          const thAttrs = attrLookup(th);
          const sOpts = parseChartSeriesAttrs((name) => thAttrs.get(name) ?? undefined);
          const color = normalizeChartColor(thAttrs.get('data-color') ?? undefined);
          series.push({
            ...sOpts,
            name: innerText(th.children) || `Series ${i}`,
            ...(color ? { color } : {}),
            values: [],
          });
        }
      }
    }

    const compactRaw = tableAttrs.get('data-rows') ?? attrs.get('data-rows');
    if (compactRaw) {
      const rows = unpackCompactChartRows(compactRaw);
      for (const row of rows) {
        categories.push(row[0] ?? '');
        for (let s = 0; s < series.length; s++) {
          series[s]!.values.push(parseChartNumber(row[s + 1] ?? ''));
        }
      }
    } else {
      for (let r = 1; r < rowEls.length; r++) {
        const cells = rowEls[r]!.children.filter((c): c is HtmlElement => c.type === 'element' && (c.tag === 'td' || c.tag === 'th'));
        if (cells.length === 0) continue;
        const rowIdx = categories.length;
        categories.push(innerText(cells[0]!.children));
        for (let s = 0; s < series.length; s++) {
          const td = cells[s + 1];
          const val = td ? parseChartNumber(innerText(td.children)) : null;
          series[s]!.values.push(val);
          if (td) {
            const tdAttrs = attrLookup(td);
            const ptOpts = parseChartPointAttrs((name) => tdAttrs.get(name) ?? undefined);
            const ptColor = normalizeChartColor(tdAttrs.get('data-color') ?? undefined);
            if (ptColor) ptOpts.color = ptColor;
            if (Object.keys(ptOpts).length > 0) {
              series[s]!.points = { ...(series[s]!.points ?? {}), [rowIdx]: ptOpts };
            }
          }
        }
      }
    }
  } else {
    const compactRaw = attrs.get('data-rows');
    if (compactRaw) {
      const rows = unpackCompactChartRows(compactRaw);
      if (rows.length > 0) {
        const cols = rows[0]!.length - 1;
        for (let s = 0; s < cols; s++) series.push({ name: `Series ${s + 1}`, values: [] });
        for (const row of rows) {
          categories.push(row[0] ?? '');
          for (let s = 0; s < cols; s++) series[s]!.values.push(parseChartNumber(row[s + 1] ?? ''));
        }
      }
    }
  }

  if (categories.length === 0 || series.length === 0) {
    return { ok: false, error: 'chart has no data rows or series' };
  }
  const normalized = normalizeChartSpec({
    ...options,
    kind,
    ...(title !== undefined ? { title } : {}),
    ...(corner !== undefined ? { corner } : {}),
    categories,
    series,
  });
  if (alt) (normalized as ChartSpec & { alt?: string }).alt = alt;
  const approxKb = JSON.stringify(normalized).length / 1024;
  if (approxKb > LIMITS.chartKb) {
    return { ok: false, error: `chart data is over ${LIMITS.chartKb} KB` };
  }
  return { ok: true, chart: normalized };
}

/** Serializes `<x-chart>` tag attributes (excluding `id`/`style`/common attributes). */
export function writeChartAttrs(chart: ChartSpec): Array<[string, string]> {
  const attrs: Array<[string, string]> = [['kind', chart.kind]];
  for (const [k, v] of serializeChartOptionAttrs(chart)) {
    if (k === 'title' || k === 'corner') continue;
    attrs.push([k, v]);
  }
  return attrs;
}

/** Serializes the inner `<table>…</table>` of `<x-chart>` (automatically switching to compact `data-rows` for large charts). */
export function writeChartTable(chart: ChartSpec): string {
  const compact = usesCompactRows(chart);
  const tableOpen = compact
    ? `<table data-rows="${escapeAttribute(JSON.stringify(packCompactChartRows(chart)))}">`
    : '<table>';
  const lines: string[] = [tableOpen];
  if (chart.title) lines.push(`<caption>${escapeChartText(chart.title)}</caption>`);
  const headerCells = [
    `<th>${escapeChartText(chart.corner ?? '')}</th>`,
    ...chart.series.map((s) => {
      const sAttrs = [
        ...(s.color ? [['data-color', s.color] as [string, string]] : []),
        ...serializeChartSeriesAttrs(s),
      ]
        .map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`)
        .join('');
      return `<th${sAttrs}>${escapeChartText(s.name)}</th>`;
    }),
  ].join('');
  lines.push(`<tr>${headerCells}</tr>`);
  if (!compact) {
    for (let r = 0; r < chart.categories.length; r++) {
      const cells = [
        `<td>${escapeChartText(chart.categories[r] ?? '')}</td>`,
        ...chart.series.map((s) => {
          const v = s.values[r];
          const pt = s.points?.[r];
          const ptAttrs = pt
            ? [
                ...(pt.color ? [['data-color', pt.color] as [string, string]] : []),
                ...serializeChartPointAttrs(pt),
              ]
                .map(([k, val]) => ` ${k}="${escapeAttribute(val)}"`)
                .join('')
            : '';
          return `<td${ptAttrs}>${v === null || v === undefined ? '' : String(v)}</td>`;
        }),
      ].join('');
      lines.push(`<tr>${cells}</tr>`);
    }
  }
  lines.push('</table>');
  return lines.join('');
}
