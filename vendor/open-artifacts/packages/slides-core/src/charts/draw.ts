/**
 * Pure TypeScript SVG layout and primitive generator for `<x-chart>`.
 *
 * Produces deterministic, accessible `<svg data-chart>` markup sized to the
 * element's slide-pixel box across all supported chart types: column, stacked
 * column, horizontal bar, stacked bar, line, area, bar+line combo (with dual
 * Y axis), pie, doughnut, scatter, bubble, radar, waterfall, and funnel.
 */

import {
  CHART_PALETTE,
  DEFAULT_CHART_HOLE,
  chartDisplayKind,
  formatChartDay,
  formatChartValue,
  seriesColor,
  type ChartSeriesSpec,
  type ChartSpec,
} from './model.ts';

export interface ChartRenderOptions {
  width: number;
  height: number;
  fontFamily?: string;
  fontSize?: number;
  ink?: string;
  locale?: string;
  /** Optional build step filter (`0` = all visible; `1..N` reveals step-by-step). */
  buildStep?: number;
}

export interface ChartLabelHit {
  target:
    | { part: 'title' }
    | { part: 'xTitle' }
    | { part: 'yTitle' }
    | { part: 'y2Title' }
    | { part: 'series'; index: number }
    | { part: 'category'; index: number };
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderedChart {
  svg: string;
  hits: ChartLabelHit[];
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** Nice rounded axis scale covering `[min, max]`. */
function computeScale(
  rawMin: number,
  rawMax: number,
  opts: { fixedMin?: number; fixedMax?: number; fixedStep?: number; includeZero?: boolean } = {},
): { min: number; max: number; ticks: number[] } {
  let lo = opts.fixedMin ?? (opts.includeZero ? Math.min(0, rawMin) : rawMin);
  let hi = opts.fixedMax ?? (opts.includeZero ? Math.max(0, rawMax) : rawMax);
  if (!Number.isFinite(lo)) lo = 0;
  if (!Number.isFinite(hi)) hi = 10;
  if (lo === hi) {
    if (lo === 0) hi = 10;
    else {
      lo = lo > 0 ? 0 : lo * 1.2;
      hi = hi > 0 ? hi * 1.2 : 0;
    }
  }
  const span = Math.max(1e-9, hi - lo);
  let step = opts.fixedStep;
  if (!step || step <= 0) {
    const rough = span / 5;
    const pow = 10 ** Math.floor(Math.log10(rough));
    const norm = rough / pow;
    const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    step = mult * pow;
  }
  const min = opts.fixedMin ?? Math.floor(lo / step) * step;
  const max = opts.fixedMax ?? Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  const count = Math.min(24, Math.max(2, Math.round((max - min) / step) + 1));
  for (let i = 0; i < count; i++) {
    const t = min + i * step;
    if (t <= max + step * 0.001) ticks.push(Math.round(t * 1e9) / 1e9);
  }
  return { min, max, ticks };
}

function formatCategory(chart: ChartSpec, index: number, locale: string): string {
  const raw = chart.categories[index] ?? '';
  if (chart.xDates && /^\d+(?:\.\d+)?$/.test(raw)) {
    return formatChartDay(Number(raw), chart.xFormat ?? 'd mmm', locale);
  }
  return raw;
}

function pointColor(chart: ChartSpec, sIdx: number, cIdx: number, multiPerPoint: boolean): string {
  const series = chart.series[sIdx];
  const explicit = series?.points?.[cIdx]?.color;
  if (explicit) return explicit;
  if (multiPerPoint) return CHART_PALETTE[cIdx % CHART_PALETTE.length]!;
  return seriesColor(chart, sIdx);
}

function formatDataLabel(
  mode: ChartSpec['labels'],
  value: number,
  name: string,
  total: number,
  format: string | undefined,
  locale: string,
): string {
  if (!mode || mode === 'none') return '';
  const valStr = formatChartValue(value, format, locale);
  const pctStr = total > 0 ? `${Math.round((Math.abs(value) / total) * 100)}%` : '0%';
  switch (mode) {
    case 'value':
      return valStr;
    case 'percent':
      return pctStr;
    case 'name':
      return name;
    case 'name value':
      return `${name} ${valStr}`;
    case 'name percent':
      return `${name} ${pctStr}`;
  }
}

/** Renders a {@link ChartSpec} into an SVG string and hit-testable label boxes. */
export function renderChartSvg(chart: ChartSpec, options: ChartRenderOptions): RenderedChart {
  const W = Math.max(120, Math.round(options.width));
  const H = Math.max(80, Math.round(options.height));
  const baseFont = options.fontFamily ?? 'system-ui, -apple-system, sans-serif';
  const baseSize = Math.max(10, Math.min(36, options.fontSize ?? Math.round(Math.min(W, H) * 0.036)));
  const ink = options.ink ?? '#1f2328';
  const muted = chart.yColor ?? chart.axisColor ?? '#57606a';
  const gridStroke = chart.gridColor ?? '#d8dee4';
  const axisStroke = chart.axisColor ?? '#8c959f';
  const locale = options.locale ?? 'en-US';
  const displayKind = chartDisplayKind(chart);
  const hits: ChartLabelHit[] = [];
  const parts: string[] = [];

  const titleSize = chart.titleSize ?? Math.round(baseSize * 1.35);
  const axisTitleSize = chart.axisTitlesSize ?? Math.round(baseSize * 0.95);
  const tickSize = chart.ySize ?? Math.round(baseSize * 0.85);
  const legendSize = chart.legendSize ?? Math.round(baseSize * 0.85);
  const labelSize = chart.labelsSize ?? Math.round(baseSize * 0.8);

  const pad = Math.round(Math.min(W, H) * 0.04);
  let top = pad;
  let bottom = H - pad;
  let left = pad;
  let right = W - pad;

  // Title
  if (chart.title) {
    const ty = top + titleSize;
    const tx = chart.align === 'center' ? W / 2 : left;
    const anchor = chart.align === 'center' ? 'middle' : 'start';
    parts.push(
      `<text data-chart-part="title" x="${num(tx)}" y="${num(ty)}" text-anchor="${anchor}" fill="${esc(chart.titleColor ?? ink)}" font-size="${num(titleSize)}" font-weight="${chart.titleBold === false ? 400 : 600}">${esc(chart.title)}</text>`,
    );
    hits.push({ target: { part: 'title' }, text: chart.title, x: left, y: top, w: right - left, h: titleSize * 1.3 });
    top += Math.round(titleSize * 1.7);
  }

  // Legend
  const isPieLike = displayKind === 'pie' || displayKind === 'doughnut';
  const showLegend =
    chart.legend !== 'none' &&
    (chart.legend !== undefined || (isPieLike ? chart.categories.length > 1 : chart.series.length > 1));
  const legendPos = chart.legend && chart.legend !== 'none' ? chart.legend : 'bottom';
  const legendItems = isPieLike
    ? chart.categories.map((cat, i) => ({ label: formatCategory(chart, i, locale), color: pointColor(chart, 0, i, true), part: 'category' as const, index: i }))
    : chart.series.map((s, i) => ({ label: s.name, color: seriesColor(chart, i), part: 'series' as const, index: i }));

  if (showLegend && legendItems.length > 0) {
    const itemHeight = Math.round(legendSize * 1.5);
    if (legendPos === 'top' || legendPos === 'bottom') {
      const ly = legendPos === 'top' ? top + legendSize : bottom - Math.round(legendSize * 0.35);
      const estWidths = legendItems.map((it) => Math.max(60, it.label.length * legendSize * 0.6 + legendSize * 1.8));
      const totalW = estWidths.reduce((a, b) => a + b, 0);
      let cx = Math.max(left, (W - Math.min(totalW, right - left)) / 2);
      legendItems.forEach((it, idx) => {
        const sw = Math.round(legendSize * 0.8);
        parts.push(`<rect x="${num(cx)}" y="${num(ly - sw + 2)}" width="${num(sw)}" height="${num(sw)}" rx="2" fill="${esc(it.color)}"/>`);
        parts.push(
          `<text data-chart-part="${it.part}" data-chart-index="${it.index}" x="${num(cx + sw + 6)}" y="${num(ly)}" fill="${esc(chart.legendColor ?? ink)}" font-size="${num(legendSize)}" font-weight="${chart.legendBold ? 600 : 400}">${esc(it.label)}</text>`,
        );
        hits.push({ target: { part: it.part, index: it.index }, text: it.label, x: cx, y: ly - legendSize, w: estWidths[idx]!, h: itemHeight });
        cx += estWidths[idx]!;
      });
      if (legendPos === 'top') top += itemHeight + 8;
      else bottom -= itemHeight + 8;
    } else {
      const colW = Math.min(Math.round(W * 0.24), Math.max(100, ...legendItems.map((it) => it.label.length * legendSize * 0.58 + 28)));
      const lx = legendPos === 'left' ? left : right - colW + 8;
      let cy = top + legendSize;
      legendItems.forEach((it) => {
        const sw = Math.round(legendSize * 0.8);
        parts.push(`<rect x="${num(lx)}" y="${num(cy - sw + 2)}" width="${num(sw)}" height="${num(sw)}" rx="2" fill="${esc(it.color)}"/>`);
        parts.push(
          `<text data-chart-part="${it.part}" data-chart-index="${it.index}" x="${num(lx + sw + 6)}" y="${num(cy)}" fill="${esc(chart.legendColor ?? ink)}" font-size="${num(legendSize)}">${esc(it.label)}</text>`,
        );
        hits.push({ target: { part: it.part, index: it.index }, text: it.label, x: lx, y: cy - legendSize, w: colW, h: itemHeight });
        cy += itemHeight;
      });
      if (legendPos === 'left') left += colW + 8;
      else right -= colW + 8;
    }
  }

  // Data table beneath Cartesian charts when enabled.
  const showTable = chart.table === true && !isPieLike && displayKind !== 'radar' && displayKind !== 'funnel';
  const tableRowH = Math.round(tickSize * 1.6);
  const tableHeight = showTable ? (chart.series.length + 1) * tableRowH + 8 : 0;
  if (showTable) bottom -= tableHeight;

  const visibleSeries = (sIdx: number): boolean => {
    if (!options.buildStep || options.buildStep <= 0) return true;
    if (chart.build === 'series') return sIdx < options.buildStep;
    return true;
  };
  const visibleCategory = (cIdx: number): boolean => {
    if (!options.buildStep || options.buildStep <= 0) return true;
    if (chart.build === 'category') return cIdx < options.buildStep;
    return true;
  };

  // --- Pie / Doughnut ---
  if (isPieLike) {
    const s0 = chart.series[0];
    const values = (s0?.values ?? []).map((v) => Math.max(0, v ?? 0));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const r = Math.max(24, Math.min(right - left, bottom - top) * 0.42);
    const hole = displayKind === 'doughnut' ? r * ((chart.hole ?? DEFAULT_CHART_HOLE) / 100) : 0;
    let angle = ((chart.angle ?? 0) - 90) * (Math.PI / 180);

    values.forEach((val, i) => {
      if (!visibleCategory(i) || val <= 0) return;
      const sweep = (val / total) * Math.PI * 2;
      const end = angle + sweep;
      const mid = angle + sweep / 2;
      const pull = ((s0?.points?.[i]?.pull ?? 0) / 100) * r * 0.3;
      const ox = Math.cos(mid) * pull;
      const oy = Math.sin(mid) * pull;
      const large = sweep > Math.PI ? 1 : 0;
      const x1 = cx + ox + Math.cos(angle) * r;
      const y1 = cy + oy + Math.sin(angle) * r;
      const x2 = cx + ox + Math.cos(end) * r;
      const y2 = cy + oy + Math.sin(end) * r;
      let d: string;
      if (sweep >= Math.PI * 2 - 1e-4) {
        d = `M${num(cx + ox - r)} ${num(cy + oy)} A${num(r)} ${num(r)} 0 1 0 ${num(cx + ox + r)} ${num(cy + oy)} A${num(r)} ${num(r)} 0 1 0 ${num(cx + ox - r)} ${num(cy + oy)} Z`;
      } else if (hole > 0) {
        const ix1 = cx + ox + Math.cos(end) * hole;
        const iy1 = cy + oy + Math.sin(end) * hole;
        const ix2 = cx + ox + Math.cos(angle) * hole;
        const iy2 = cy + oy + Math.sin(angle) * hole;
        d = `M${num(x1)} ${num(y1)} A${num(r)} ${num(r)} 0 ${large} 1 ${num(x2)} ${num(y2)} L${num(ix1)} ${num(iy1)} A${num(hole)} ${num(hole)} 0 ${large} 0 ${num(ix2)} ${num(iy2)} Z`;
      } else {
        d = `M${num(cx + ox)} ${num(cy + oy)} L${num(x1)} ${num(y1)} A${num(r)} ${num(r)} 0 ${large} 1 ${num(x2)} ${num(y2)} Z`;
      }
      const fill = pointColor(chart, 0, i, true);
      parts.push(`<path data-chart-series="0" data-chart-point="${i}" d="${d}" fill="${esc(fill)}" stroke="${esc(s0?.edgeColor ?? '#ffffff')}" stroke-width="1.5"/>`);

      const labelMode = s0?.labels ?? chart.labels;
      const label = formatDataLabel(labelMode, val, formatCategory(chart, i, locale), total, s0?.labelsFormat ?? chart.labelsFormat ?? chart.format, locale);
      if (label) {
        const lr = chart.labelsAt === 'inside' || chart.labelsAt === 'center' ? (hole + r) / 2 : r + labelSize * 1.1;
        const lx = cx + ox + Math.cos(mid) * lr;
        const ly = cy + oy + Math.sin(mid) * lr + labelSize * 0.35;
        parts.push(
          `<text x="${num(lx)}" y="${num(ly)}" text-anchor="middle" fill="${esc(chart.labelsColor ?? ink)}" font-size="${num(labelSize)}" font-weight="${chart.labelsBold ? 600 : 400}">${esc(label)}</text>`,
        );
      }
      angle = end;
    });

    return finishSvg(W, H, baseFont, parts, hits);
  }

  // --- Radar ---
  if (displayKind === 'radar') {
    const n = Math.max(3, chart.categories.length);
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const r = Math.max(24, Math.min(right - left, bottom - top) * 0.38);
    const allVals = chart.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const scale = computeScale(Math.min(0, ...allVals), Math.max(1, ...allVals), { fixedMin: chart.yMin, fixedMax: chart.yMax, includeZero: true });
    const span = Math.max(1e-9, scale.max - scale.min);

    for (const tick of scale.ticks) {
      const tr = ((tick - scale.min) / span) * r;
      if (tr <= 0) continue;
      const ring = Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        return `${num(cx + Math.cos(a) * tr)},${num(cy + Math.sin(a) * tr)}`;
      }).join(' ');
      parts.push(`<polygon points="${ring}" fill="none" stroke="${esc(gridStroke)}" stroke-width="1"/>`);
    }
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      parts.push(`<line x1="${num(cx)}" y1="${num(cy)}" x2="${num(cx + Math.cos(a) * r)}" y2="${num(cy + Math.sin(a) * r)}" stroke="${esc(gridStroke)}" stroke-width="1"/>`);
      const lx = cx + Math.cos(a) * (r + tickSize * 1.2);
      const ly = cy + Math.sin(a) * (r + tickSize * 1.2) + tickSize * 0.35;
      const cat = formatCategory(chart, i, locale);
      parts.push(`<text data-chart-part="category" data-chart-index="${i}" x="${num(lx)}" y="${num(ly)}" text-anchor="middle" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(cat)}</text>`);
      hits.push({ target: { part: 'category', index: i }, text: cat, x: lx - 40, y: ly - tickSize, w: 80, h: tickSize * 1.4 });
    }
    chart.series.forEach((s, sIdx) => {
      if (!visibleSeries(sIdx)) return;
      const pts = Array.from({ length: n }, (_, i) => {
        const v = s.values[i] ?? scale.min;
        const vr = Math.max(0, ((v - scale.min) / span) * r);
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        return `${num(cx + Math.cos(a) * vr)},${num(cy + Math.sin(a) * vr)}`;
      }).join(' ');
      const col = seriesColor(chart, sIdx);
      parts.push(
        `<polygon data-chart-series="${sIdx}" points="${pts}" fill="${chart.radar === 'filled' ? esc(col) : 'none'}" fill-opacity="${chart.radar === 'filled' ? '0.25' : '0'}" stroke="${esc(col)}" stroke-width="${num(s.width ?? 2.5)}"/>`,
      );
    });
    return finishSvg(W, H, baseFont, parts, hits);
  }

  // --- Funnel ---
  if (displayKind === 'funnel') {
    const s0 = chart.series[0];
    const vals = (s0?.values ?? []).map((v) => Math.max(0, v ?? 0));
    const maxVal = Math.max(1, ...vals);
    const labelW = Math.min(Math.round((right - left) * 0.32), 180);
    const plotL = left + labelW;
    const plotW = Math.max(60, right - plotL);
    const rowH = (bottom - top) / Math.max(1, vals.length);
    const gap = Math.min(8, rowH * 0.16);
    vals.forEach((v, i) => {
      if (!visibleCategory(i)) return;
      const bw = (v / maxVal) * plotW;
      const bx = plotL + (plotW - bw) / 2;
      const by = top + i * rowH + gap / 2;
      const bh = Math.max(4, rowH - gap);
      const col = pointColor(chart, 0, i, false);
      parts.push(`<rect data-chart-series="0" data-chart-point="${i}" x="${num(bx)}" y="${num(by)}" width="${num(bw)}" height="${num(bh)}" rx="3" fill="${esc(col)}"/>`);
      const cat = formatCategory(chart, i, locale);
      parts.push(`<text data-chart-part="category" data-chart-index="${i}" x="${num(plotL - 10)}" y="${num(by + bh / 2 + tickSize * 0.35)}" text-anchor="end" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(cat)}</text>`);
      hits.push({ target: { part: 'category', index: i }, text: cat, x: left, y: by, w: labelW, h: bh });
      const label = formatChartValue(v, chart.labelsFormat ?? chart.format, locale);
      parts.push(`<text x="${num(plotL + plotW / 2)}" y="${num(by + bh / 2 + labelSize * 0.35)}" text-anchor="middle" fill="#ffffff" font-size="${num(labelSize)}" font-weight="600">${esc(label)}</text>`);
    });
    return finishSvg(W, H, baseFont, parts, hits);
  }

  // --- Cartesian plots (column, bar, line, area, combo, scatter, bubble, waterfall) ---
  const isHorizontal = displayKind === 'bar' || displayKind === 'stacked-bar';
  const hasRightAxis = chart.series.some((s) => s.axis === 'right');

  if (chart.yTitle) left += Math.round(axisTitleSize * 1.5);
  if (chart.y2Title && hasRightAxis) right -= Math.round(axisTitleSize * 1.5);
  if (chart.xTitle) bottom -= Math.round(axisTitleSize * 1.6);

  const yAxisW = chart.yLabels === false ? 8 : Math.max(42, Math.round(tickSize * 4.2));
  const y2AxisW = hasRightAxis && chart.y2Labels !== false ? Math.max(42, Math.round(tickSize * 4.2)) : 0;
  const xAxisH = chart.xLabels === false ? 10 : Math.round(tickSize * 1.9);

  const plotL = left + (isHorizontal ? Math.min(Math.round((right - left) * 0.28), Math.max(yAxisW, 120)) : yAxisW);
  const plotR = right - y2AxisW;
  const plotT = top + 6;
  const plotB = bottom - xAxisH;
  const plotW = Math.max(40, plotR - plotL);
  const plotH = Math.max(40, plotB - plotT);

  if (chart.plotColor || chart.plotEdgeColor) {
    parts.push(
      `<rect x="${num(plotL)}" y="${num(plotT)}" width="${num(plotW)}" height="${num(plotH)}" fill="${esc(chart.plotColor ?? 'none')}" stroke="${esc(chart.plotEdgeColor ?? 'none')}" stroke-width="1"/>`,
    );
  }

  // Axis titles
  if (chart.xTitle) {
    const xty = bottom + Math.round(axisTitleSize * 1.1);
    const xtx = (plotL + plotR) / 2;
    parts.push(`<text data-chart-part="xTitle" x="${num(xtx)}" y="${num(xty)}" text-anchor="middle" fill="${esc(chart.axisTitlesColor ?? muted)}" font-size="${num(axisTitleSize)}" font-weight="${chart.axisTitlesBold ? 600 : 400}">${esc(chart.xTitle)}</text>`);
    hits.push({ target: { part: 'xTitle' }, text: chart.xTitle, x: plotL, y: bottom, w: plotW, h: axisTitleSize * 1.4 });
  }
  if (chart.yTitle) {
    const ytx = pad + axisTitleSize;
    const yty = (plotT + plotB) / 2;
    parts.push(`<text data-chart-part="yTitle" x="${num(ytx)}" y="${num(yty)}" text-anchor="middle" transform="rotate(-90 ${num(ytx)} ${num(yty)})" fill="${esc(chart.axisTitlesColor ?? muted)}" font-size="${num(axisTitleSize)}" font-weight="${chart.axisTitlesBold ? 600 : 400}">${esc(chart.yTitle)}</text>`);
    hits.push({ target: { part: 'yTitle' }, text: chart.yTitle, x: pad, y: plotT, w: axisTitleSize * 1.5, h: plotH });
  }
  if (chart.y2Title && hasRightAxis) {
    const y2x = W - pad - axisTitleSize * 0.3;
    const y2y = (plotT + plotB) / 2;
    parts.push(`<text data-chart-part="y2Title" x="${num(y2x)}" y="${num(y2y)}" text-anchor="middle" transform="rotate(90 ${num(y2x)} ${num(y2y)})" fill="${esc(chart.y2TitleColor ?? chart.axisTitlesColor ?? muted)}" font-size="${num(axisTitleSize)}">${esc(chart.y2Title)}</text>`);
    hits.push({ target: { part: 'y2Title' }, text: chart.y2Title, x: plotR, y: plotT, w: W - plotR, h: plotH });
  }

  // --- Scatter / Bubble ---
  if (displayKind === 'scatter' || displayKind === 'bubble') {
    const xs = chart.categories.map((c, i) => {
      const n = Number(c);
      return Number.isFinite(n) ? n : i + 1;
    });
    const sizeSeries = chart.series.find((s) => s.sizes);
    const dataSeries = chart.series.filter((s) => !s.sizes);
    const ys = dataSeries.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const xScale = computeScale(Math.min(...xs), Math.max(...xs), { fixedMin: chart.xMin, fixedMax: chart.xMax, fixedStep: chart.xStep });
    const yScale = computeScale(Math.min(...ys), Math.max(...ys), { fixedMin: chart.yMin, fixedMax: chart.yMax, fixedStep: chart.yStep, includeZero: true });
    const xPos = (v: number): number => plotL + ((v - xScale.min) / Math.max(1e-9, xScale.max - xScale.min)) * plotW;
    const yPos = (v: number): number => plotB - ((v - yScale.min) / Math.max(1e-9, yScale.max - yScale.min)) * plotH;

    for (const tick of yScale.ticks) {
      const ty = yPos(tick);
      if (chart.yGrid !== false) parts.push(`<line x1="${num(plotL)}" y1="${num(ty)}" x2="${num(plotR)}" y2="${num(ty)}" stroke="${esc(gridStroke)}" stroke-width="${num(chart.gridWidth ?? 1)}"/>`);
      if (chart.yLabels !== false) parts.push(`<text x="${num(plotL - 8)}" y="${num(ty + tickSize * 0.35)}" text-anchor="end" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(formatChartValue(tick, chart.yFormat ?? chart.format, locale))}</text>`);
    }
    for (const tick of xScale.ticks) {
      const tx = xPos(tick);
      if (chart.xGrid) parts.push(`<line x1="${num(tx)}" y1="${num(plotT)}" x2="${num(tx)}" y2="${num(plotB)}" stroke="${esc(gridStroke)}" stroke-width="${num(chart.gridWidth ?? 1)}"/>`);
      if (chart.xLabels !== false) parts.push(`<text x="${num(tx)}" y="${num(plotB + tickSize * 1.3)}" text-anchor="middle" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(formatChartValue(tick, chart.xFormat, locale))}</text>`);
    }
    parts.push(`<line x1="${num(plotL)}" y1="${num(plotB)}" x2="${num(plotR)}" y2="${num(plotB)}" stroke="${esc(axisStroke)}" stroke-width="${num(chart.axisWidth ?? 1)}"/>`);

    const maxBubble = sizeSeries ? Math.max(1, ...sizeSeries.values.map((v) => Math.abs(v ?? 0))) : 1;
    dataSeries.forEach((s, sIdx) => {
      if (!visibleSeries(sIdx)) return;
      const col = seriesColor(chart, sIdx);
      const pts: Array<[number, number]> = [];
      s.values.forEach((v, i) => {
        if (v === null || !visibleCategory(i)) return;
        const px = xPos(xs[i]!);
        const py = yPos(v);
        pts.push([px, py]);
        const rad = sizeSeries
          ? Math.max(4, Math.sqrt(Math.abs(sizeSeries.values[i] ?? 1) / maxBubble) * Math.min(plotW, plotH) * 0.12)
          : (s.markerSize ?? 6);
        parts.push(`<circle data-chart-series="${sIdx}" data-chart-point="${i}" cx="${num(px)}" cy="${num(py)}" r="${num(rad)}" fill="${esc(pointColor(chart, sIdx, i, false))}" fill-opacity="${sizeSeries ? '0.65' : '0.95'}" stroke="${esc(s.edgeColor ?? col)}" stroke-width="1.5"/>`);
      });
      if (s.line && pts.length > 1) {
        parts.push(`<polyline points="${pts.map(([x, y]) => `${num(x)},${num(y)}`).join(' ')}" fill="none" stroke="${esc(col)}" stroke-width="${num(s.width ?? 2)}"/>`);
      }
    });
    return finishSvg(W, H, baseFont, parts, hits);
  }

  // --- Standard Categorical Charts (column, bar, line, area, combo, waterfall) ---
  const leftSeries = chart.series.filter((s) => s.axis !== 'right');
  const rightSeries = chart.series.filter((s) => s.axis === 'right');
  const catCount = Math.max(1, chart.categories.length);

  // Compute primary value range (handling stacked, percent stacked, and waterfall cumulative runs).
  let vMin = 0;
  let vMax = 0;
  const waterfallBars: Array<{ start: number; end: number; value: number }> = [];
  if (displayKind === 'waterfall') {
    let running = 0;
    const vals = chart.series[0]?.values ?? [];
    for (let i = 0; i < catCount; i++) {
      const val = vals[i] ?? 0;
      const start = running;
      running += val;
      waterfallBars.push({ start, end: running, value: val });
      vMin = Math.min(vMin, start, running);
      vMax = Math.max(vMax, start, running);
    }
  } else if (chart.stack === 'percent') {
    vMin = 0;
    vMax = 1;
  } else if (chart.stack === 'stacked') {
    for (let c = 0; c < catCount; c++) {
      let pos = 0;
      let neg = 0;
      for (const s of leftSeries) {
        const v = s.values[c] ?? 0;
        if (v >= 0) pos += v;
        else neg += v;
      }
      vMin = Math.min(vMin, neg);
      vMax = Math.max(vMax, pos);
    }
  } else {
    for (const s of leftSeries) {
      for (const v of s.values) {
        if (v === null) continue;
        vMin = Math.min(vMin, v);
        vMax = Math.max(vMax, v);
      }
    }
  }

  const yScale = computeScale(vMin, vMax, {
    fixedMin: chart.yMin,
    fixedMax: chart.yMax,
    fixedStep: chart.yStep,
    includeZero: displayKind !== 'line',
  });
  const rVals = rightSeries.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const y2Scale = hasRightAxis
    ? computeScale(Math.min(0, ...rVals), Math.max(1, ...rVals), { fixedMin: chart.y2Min, fixedMax: chart.y2Max, fixedStep: chart.y2Step, includeZero: true })
    : undefined;

  const valToY = (v: number, scale = yScale): number => {
    const frac = (v - scale.min) / Math.max(1e-9, scale.max - scale.min);
    return chart.yReverse ? plotT + frac * plotH : plotB - frac * plotH;
  };
  const valToX = (v: number): number => {
    const frac = (v - yScale.min) / Math.max(1e-9, yScale.max - yScale.min);
    return chart.yReverse ? plotR - frac * plotW : plotL + frac * plotW;
  };

  // Gridlines & Value Axis Ticks
  if (isHorizontal) {
    for (const tick of yScale.ticks) {
      const tx = valToX(tick);
      if (chart.yGrid !== false) parts.push(`<line x1="${num(tx)}" y1="${num(plotT)}" x2="${num(tx)}" y2="${num(plotB)}" stroke="${esc(gridStroke)}" stroke-width="${num(chart.gridWidth ?? 1)}"/>`);
      if (chart.yLabels !== false) {
        const lbl = formatChartValue(tick, chart.stack === 'percent' ? '0%' : (chart.yFormat ?? chart.format), locale);
        parts.push(`<text x="${num(tx)}" y="${num(plotB + tickSize * 1.3)}" text-anchor="middle" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(lbl)}</text>`);
      }
    }
    const zeroX = valToX(0);
    parts.push(`<line x1="${num(zeroX)}" y1="${num(plotT)}" x2="${num(zeroX)}" y2="${num(plotB)}" stroke="${esc(axisStroke)}" stroke-width="${num(chart.axisWidth ?? 1)}"/>`);
  } else {
    for (const tick of yScale.ticks) {
      const ty = valToY(tick);
      if (chart.yGrid !== false) parts.push(`<line x1="${num(plotL)}" y1="${num(ty)}" x2="${num(plotR)}" y2="${num(ty)}" stroke="${esc(gridStroke)}" stroke-width="${num(chart.gridWidth ?? 1)}"/>`);
      if (chart.yLabels !== false) {
        const lbl = formatChartValue(tick, chart.stack === 'percent' ? '0%' : (chart.yFormat ?? chart.format), locale);
        parts.push(`<text x="${num(plotL - 8)}" y="${num(ty + tickSize * 0.35)}" text-anchor="end" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(lbl)}</text>`);
      }
    }
    if (y2Scale && chart.y2Labels !== false) {
      for (const tick of y2Scale.ticks) {
        const ty = valToY(tick, y2Scale);
        const lbl = formatChartValue(tick, chart.y2Format ?? chart.format, locale);
        parts.push(`<text x="${num(plotR + 8)}" y="${num(ty + tickSize * 0.35)}" text-anchor="start" fill="${esc(chart.y2Color ?? muted)}" font-size="${num(tickSize)}">${esc(lbl)}</text>`);
      }
    }
    const zeroY = valToY(0);
    parts.push(`<line x1="${num(plotL)}" y1="${num(zeroY)}" x2="${num(plotR)}" y2="${num(zeroY)}" stroke="${esc(axisStroke)}" stroke-width="${num(chart.axisWidth ?? 1)}"/>`);
  }

  // Category labels
  const stepX = plotW / catCount;
  const stepY = plotH / catCount;
  const every = Math.max(1, Math.round(chart.xEvery ?? 1));
  if (chart.xLabels !== false) {
    for (let c = 0; c < catCount; c++) {
      if (c % every !== 0) continue;
      const cat = formatCategory(chart, c, locale);
      if (isHorizontal) {
        const cy = plotT + (c + 0.5) * stepY;
        parts.push(`<text data-chart-part="category" data-chart-index="${c}" x="${num(plotL - 8)}" y="${num(cy + tickSize * 0.35)}" text-anchor="end" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(cat)}</text>`);
        hits.push({ target: { part: 'category', index: c }, text: cat, x: left, y: cy - tickSize, w: plotL - left, h: tickSize * 1.5 });
      } else {
        const cx = plotL + (c + 0.5) * stepX;
        parts.push(`<text data-chart-part="category" data-chart-index="${c}" x="${num(cx)}" y="${num(plotB + tickSize * 1.3)}" text-anchor="middle" fill="${esc(muted)}" font-size="${num(tickSize)}">${esc(cat)}</text>`);
        hits.push({ target: { part: 'category', index: c }, text: cat, x: cx - stepX / 2, y: plotB, w: stepX, h: xAxisH });
      }
    }
  }

  // Draw Bars / Columns / Waterfall
  const barSeriesIndices = chart.series
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => {
      const effective = s.kind ?? chart.kind;
      return effective === 'column' || effective === 'bar';
    });

  if (displayKind === 'waterfall') {
    const gapFrac = Math.min(0.65, (chart.gap ?? 60) / 250);
    const barW = stepX * (1 - gapFrac);
    waterfallBars.forEach((b, c) => {
      if (!visibleCategory(c)) return;
      const x = plotL + c * stepX + (stepX - barW) / 2;
      const y1 = valToY(Math.max(b.start, b.end));
      const y2 = valToY(Math.min(b.start, b.end));
      const fill = pointColor(chart, 0, c, false) || (b.value >= 0 ? CHART_PALETTE[0]! : CHART_PALETTE[7]!);
      parts.push(`<rect data-chart-series="0" data-chart-point="${c}" x="${num(x)}" y="${num(y1)}" width="${num(barW)}" height="${num(Math.max(1, y2 - y1))}" rx="2" fill="${esc(fill)}"/>`);
      if (chart.waterfall === 'joined' && c < waterfallBars.length - 1) {
        const cy = valToY(b.end);
        const nx = plotL + (c + 1) * stepX + (stepX - barW) / 2;
        parts.push(`<line x1="${num(x + barW)}" y1="${num(cy)}" x2="${num(nx)}" y2="${num(cy)}" stroke="${esc(axisStroke)}" stroke-dasharray="3 3" stroke-width="1"/>`);
      }
    });
  } else if (barSeriesIndices.length > 0) {
    const isStacked = chart.stack === 'stacked' || chart.stack === 'percent';
    const gapFrac = Math.min(0.65, (chart.gap ?? 60) / 250);
    const groupSize = (isHorizontal ? stepY : stepX) * (1 - gapFrac);
    const singleSize = isStacked ? groupSize : groupSize / barSeriesIndices.length;

    const stackPos = Array.from({ length: catCount }, () => 0);
    const stackNeg = Array.from({ length: catCount }, () => 0);
    const catTotals = Array.from({ length: catCount }, (_, c) =>
      barSeriesIndices.reduce((sum, { s }) => sum + Math.abs(s.values[c] ?? 0), 0) || 1,
    );

    barSeriesIndices.forEach(({ s, idx: sIdx }, order) => {
      if (!visibleSeries(sIdx)) return;
      const scale = s.axis === 'right' && y2Scale ? y2Scale : yScale;
      for (let c = 0; c < catCount; c++) {
        if (!visibleCategory(c)) continue;
        const raw = s.values[c];
        if (raw === null || raw === undefined) continue;
        const val = chart.stack === 'percent' ? raw / catTotals[c]! : raw;
        let base = 0;
        if (isStacked) {
          base = val >= 0 ? stackPos[c]! : stackNeg[c]!;
          if (val >= 0) stackPos[c]! += val;
          else stackNeg[c]! += val;
        }
        const col = pointColor(chart, sIdx, c, false);
        const labelMode = s.labels ?? chart.labels;
        const lbl = formatDataLabel(labelMode, raw, formatCategory(chart, c, locale), catTotals[c]!, s.labelsFormat ?? chart.labelsFormat ?? chart.format, locale);

        if (isHorizontal) {
          const x0 = valToX(base);
          const x1 = valToX(base + val);
          const y = plotT + c * stepY + (stepY - groupSize) / 2 + (isStacked ? 0 : order * singleSize);
          parts.push(`<rect data-chart-series="${sIdx}" data-chart-point="${c}" x="${num(Math.min(x0, x1))}" y="${num(y)}" width="${num(Math.max(1, Math.abs(x1 - x0)))}" height="${num(Math.max(1, singleSize - 1))}" rx="2" fill="${esc(col)}"/>`);
          if (lbl) parts.push(`<text x="${num(Math.max(x0, x1) + 6)}" y="${num(y + singleSize / 2 + labelSize * 0.35)}" fill="${esc(s.labelsColor ?? chart.labelsColor ?? ink)}" font-size="${num(labelSize)}">${esc(lbl)}</text>`);
        } else {
          const y0 = valToY(base, scale);
          const y1 = valToY(base + val, scale);
          const x = plotL + c * stepX + (stepX - groupSize) / 2 + (isStacked ? 0 : order * singleSize);
          parts.push(`<rect data-chart-series="${sIdx}" data-chart-point="${c}" x="${num(x)}" y="${num(Math.min(y0, y1))}" width="${num(Math.max(1, singleSize - 1))}" height="${num(Math.max(1, Math.abs(y1 - y0)))}" rx="2" fill="${esc(col)}"/>`);
          if (lbl) parts.push(`<text x="${num(x + singleSize / 2)}" y="${num(Math.min(y0, y1) - 6)}" text-anchor="middle" fill="${esc(s.labelsColor ?? chart.labelsColor ?? ink)}" font-size="${num(labelSize)}">${esc(lbl)}</text>`);
        }
      }
    });
  }

  // Draw Line & Area series (including combo overlay series)
  const lineSeriesIndices = chart.series
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => {
      const effective = s.kind ?? chart.kind;
      return effective === 'line' || effective === 'area';
    });

  lineSeriesIndices.forEach(({ s, idx: sIdx }) => {
    if (!visibleSeries(sIdx)) return;
    const scale = s.axis === 'right' && y2Scale ? y2Scale : yScale;
    const effective = s.kind ?? chart.kind;
    const col = seriesColor(chart, sIdx);
    const pts: Array<{ x: number; y: number; val: number; idx: number }> = [];
    for (let c = 0; c < catCount; c++) {
      if (!visibleCategory(c)) continue;
      const v = s.values[c];
      if (v === null || v === undefined) continue;
      pts.push({ x: plotL + (c + 0.5) * stepX, y: valToY(v, scale), val: v, idx: c });
    }
    if (pts.length === 0) return;

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${num(p.x)} ${num(p.y)}`).join(' ');
    if (effective === 'area' && pts.length > 1) {
      const baseY = valToY(0, scale);
      const areaD = `${linePath} L${num(pts[pts.length - 1]!.x)} ${num(baseY)} L${num(pts[0]!.x)} ${num(baseY)} Z`;
      parts.push(`<path data-chart-series="${sIdx}" d="${areaD}" fill="${esc(col)}" fill-opacity="0.22"/>`);
    }
    const dash = s.dashed ? '8 5' : s.dotted ? '2 4' : '';
    parts.push(
      `<path data-chart-series="${sIdx}" d="${linePath}" fill="none" stroke="${esc(col)}" stroke-width="${num(s.width ?? 2.5)}" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`,
    );
    const showMarkers = s.markers !== false && (s.markers === true || pts.length <= 24);
    const r = Math.max(2.5, (s.markerSize ?? 7) / 2);
    const labelMode = s.labels ?? chart.labels;
    for (const p of pts) {
      if (showMarkers) {
        parts.push(`<circle data-chart-series="${sIdx}" data-chart-point="${p.idx}" cx="${num(p.x)}" cy="${num(p.y)}" r="${num(r)}" fill="${esc(s.markerColor ?? col)}" stroke="#ffffff" stroke-width="1.5"/>`);
      }
      const lbl = formatDataLabel(labelMode, p.val, formatCategory(chart, p.idx, locale), 1, s.labelsFormat ?? chart.labelsFormat ?? chart.format, locale);
      if (lbl) parts.push(`<text x="${num(p.x)}" y="${num(p.y - r - 6)}" text-anchor="middle" fill="${esc(s.labelsColor ?? chart.labelsColor ?? ink)}" font-size="${num(labelSize)}">${esc(lbl)}</text>`);
    }
  });

  // Optional Data Table under plot
  if (showTable) {
    const ty0 = bottom + 6;
    parts.push(`<rect x="${num(plotL)}" y="${num(ty0)}" width="${num(plotW)}" height="${num(tableHeight - 8)}" fill="none" stroke="${esc(gridStroke)}" stroke-width="1"/>`);
    chart.series.forEach((s, sIdx) => {
      const ry = ty0 + (sIdx + 1) * tableRowH;
      parts.push(`<line x1="${num(left)}" y1="${num(ry)}" x2="${num(plotR)}" y2="${num(ry)}" stroke="${esc(gridStroke)}" stroke-width="1"/>`);
      parts.push(`<text x="${num(plotL - 8)}" y="${num(ry + tableRowH * 0.7)}" text-anchor="end" fill="${esc(ink)}" font-size="${num(tickSize * 0.9)}">${esc(s.name)}</text>`);
      for (let c = 0; c < catCount; c++) {
        const cx = plotL + (c + 0.5) * stepX;
        const val = formatChartValue(s.values[c], chart.format, locale);
        parts.push(`<text x="${num(cx)}" y="${num(ry + tableRowH * 0.7)}" text-anchor="middle" fill="${esc(muted)}" font-size="${num(tickSize * 0.9)}">${esc(val)}</text>`);
      }
    });
  }

  return finishSvg(W, H, baseFont, parts, hits);
}

function finishSvg(W: number, H: number, fontFamily: string, parts: string[], hits: ChartLabelHit[]): RenderedChart {
  const svg =
    `<svg data-chart="" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block;width:100%;height:100%;font-family:${esc(fontFamily)}">` +
    parts.join('') +
    '</svg>';
  return { svg, hits };
}

export type { ChartSeriesSpec };
