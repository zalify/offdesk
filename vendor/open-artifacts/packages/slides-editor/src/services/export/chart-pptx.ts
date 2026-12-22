/**
 * Native OOXML chart (`ppt/charts/chartN.xml`) and embedded spreadsheet
 * (`ppt/embeddings/chartN.xlsx`) generator for `<x-chart>` elements.
 */

import { packZip } from '@openartifactsai/wasm-export';
import {
  DEFAULT_CHART_HOLE,
  seriesColor,
  type ChartSeriesSpec,
  type ChartSpec,
} from '@openartifactsai/slides-core';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function hex6(color: string): string {
  const m = /^#([0-9a-f]{6})/i.exec(color.trim());
  return m ? m[1]!.toUpperCase() : '257DE0';
}

function strCacheXml(values: readonly string[]): string {
  const pts = values.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('');
  return `<c:strCache><c:ptCount val="${values.length}"/>${pts}</c:strCache>`;
}

function numCacheXml(values: ReadonlyArray<number | null>, fmt = 'General'): string {
  const pts = values
    .map((v, i) => (v === null || !Number.isFinite(v) ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`))
    .join('');
  return `<c:numCache><c:formatCode>${esc(fmt)}</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache>`;
}

function seriesXml(chart: ChartSpec, series: ChartSeriesSpec, idx: number, categories: readonly string[], isScatter: boolean): string {
  const col = colLetter(idx + 1);
  const lastRow = categories.length + 1;
  const color = hex6(seriesColor(chart, idx));
  const nameFormula = `Sheet1!$${col}$1`;
  const catFormula = `Sheet1!$A$2:$A$${lastRow}`;
  const valFormula = `Sheet1!$${col}$2:$${col}$${lastRow}`;

  const spPr = `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>`;
  const tx = `<c:tx><c:strRef><c:f>${nameFormula}</c:f>${strCacheXml([series.name])}</c:strRef></c:tx>`;

  if (isScatter) {
    const xNums = categories.map((c, i) => {
      const n = Number(c);
      return Number.isFinite(n) ? n : i + 1;
    });
    return (
      `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/>${tx}${spPr}` +
      `<c:xVal><c:numRef><c:f>${catFormula}</c:f>${numCacheXml(xNums)}</c:numRef></c:xVal>` +
      `<c:yVal><c:numRef><c:f>${valFormula}</c:f>${numCacheXml(series.values)}</c:numRef></c:yVal>` +
      `</c:ser>`
    );
  }

  return (
    `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/>${tx}${spPr}` +
    `<c:cat><c:strRef><c:f>${catFormula}</c:f>${strCacheXml(categories)}</c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${valFormula}</c:f>${numCacheXml(series.values)}</c:numRef></c:val>` +
    `</c:ser>`
  );
}

/** Builds a valid DrawingML `<c:chartSpace>` XML document for `chart`. */
export function buildChartXml(chart: ChartSpec, embedRelId: string): string {
  const catAxisId = 1001;
  const valAxisId = 1002;
  const isCircular = chart.kind === 'pie' || chart.kind === 'doughnut';
  const isScatter = chart.kind === 'scatter';
  const isRadar = Boolean(chart.radar);

  const serXml = chart.series.map((s, i) => seriesXml(chart, s, i, chart.categories, isScatter)).join('');
  const dLbls =
    chart.labels && chart.labels !== 'none'
      ? `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="${chart.labels.includes('value') ? 1 : 0}"/><c:showCatName val="${chart.labels.includes('name') ? 1 : 0}"/><c:showSerName val="0"/><c:showPercent val="${chart.labels.includes('percent') ? 1 : 0}"/></c:dLbls>`
      : '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/></c:dLbls>';

  let plotInner = '';
  if (chart.kind === 'pie') {
    plotInner = `<c:pieChart><c:varyColors val="1"/>${serXml}${dLbls}</c:pieChart>`;
  } else if (chart.kind === 'doughnut') {
    const hole = Math.max(10, Math.min(90, Math.round(chart.hole ?? DEFAULT_CHART_HOLE)));
    plotInner = `<c:doughnutChart><c:varyColors val="1"/>${serXml}${dLbls}<c:holeSize val="${hole}"/></c:doughnutChart>`;
  } else if (isRadar) {
    const style = chart.radar === 'filled' ? 'filled' : 'marker';
    plotInner = `<c:radarChart><c:radarStyle val="${style}"/>${serXml}${dLbls}<c:axId val="${catAxisId}"/><c:axId val="${valAxisId}"/></c:radarChart>`;
  } else if (isScatter) {
    plotInner = `<c:scatterChart><c:scatterStyle val="lineMarker"/>${serXml}${dLbls}<c:axId val="${catAxisId}"/><c:axId val="${valAxisId}"/></c:scatterChart>`;
  } else if (chart.kind === 'line') {
    const grouping = chart.stack === 'percent' ? 'percentStacked' : chart.stack === 'stacked' ? 'stacked' : 'standard';
    plotInner = `<c:lineChart><c:grouping val="${grouping}"/>${serXml}${dLbls}<c:axId val="${catAxisId}"/><c:axId val="${valAxisId}"/></c:lineChart>`;
  } else if (chart.kind === 'area') {
    const grouping = chart.stack === 'percent' ? 'percentStacked' : chart.stack === 'stacked' ? 'stacked' : 'standard';
    plotInner = `<c:areaChart><c:grouping val="${grouping}"/>${serXml}${dLbls}<c:axId val="${catAxisId}"/><c:axId val="${valAxisId}"/></c:areaChart>`;
  } else {
    const barDir = chart.kind === 'bar' ? 'bar' : 'col';
    const grouping = chart.stack === 'percent' ? 'percentStacked' : chart.stack === 'stacked' ? 'stacked' : 'clustered';
    const overlap = chart.stack ? '<c:overlap val="100"/>' : '';
    plotInner = `<c:barChart><c:barDir val="${barDir}"/><c:grouping val="${grouping}"/>${serXml}${dLbls}${overlap}<c:axId val="${catAxisId}"/><c:axId val="${valAxisId}"/></c:barChart>`;
  }

  let axesXml = '';
  if (!isCircular) {
    const catAxPos = chart.kind === 'bar' ? 'l' : 'b';
    const valAxPos = chart.kind === 'bar' ? 'b' : 'l';
    const xTitleXml = chart.xTitle
      ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${esc(chart.xTitle)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
      : '';
    const yTitleXml = chart.yTitle
      ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${esc(chart.yTitle)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
      : '';
    const catAxis = isScatter
      ? `<c:valAx><c:axId val="${catAxisId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${chart.xLabels === false ? 1 : 0}"/><c:axPos val="${catAxPos}"/>${xTitleXml}<c:crossAx val="${valAxisId}"/></c:valAx>`
      : `<c:catAx><c:axId val="${catAxisId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${chart.xLabels === false ? 1 : 0}"/><c:axPos val="${catAxPos}"/>${xTitleXml}<c:crossAx val="${valAxisId}"/></c:catAx>`;
    const valAxis = `<c:valAx><c:axId val="${valAxisId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${chart.yLabels === false ? 1 : 0}"/><c:axPos val="${valAxPos}"/>${chart.yGrid !== false ? '<c:majorGridlines/>' : ''}${yTitleXml}<c:crossAx val="${catAxisId}"/></c:valAx>`;
    axesXml = catAxis + valAxis;
  }

  const titleXml = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr b="1"/><a:t>${esc(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : '<c:autoTitleDeleted val="1"/>';

  const legendPosMap: Record<string, string> = { top: 't', bottom: 'b', left: 'l', right: 'r', end: 'r' };
  const legendPos = chart.legend && chart.legend !== 'none' ? legendPosMap[chart.legend] ?? 'b' : chart.legend === 'none' ? null : chart.series.length > 1 || isCircular ? 'b' : null;
  const legendXml = legendPos ? `<c:legend><c:legendPos val="${legendPos}"/><c:overlay val="0"/></c:legend>` : '';

  return (
    `${XML_HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:lang val="en-US"/><c:roundedCorners val="0"/>` +
    `<c:chart>${titleXml}<c:plotArea><c:layout/>${plotInner}${axesXml}</c:plotArea>${legendXml}<c:plotVisOnly val="1"/></c:chart>` +
    `<c:externalData r:id="${embedRelId}"><c:autoUpdate val="0"/></c:externalData>` +
    `</c:chartSpace>`
  );
}

/** Builds a minimal valid `.xlsx` workbook backing the chart's editable data sheet. */
export async function buildChartWorkbook(chart: ChartSpec): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const rowsXml: string[] = [];

  // Header row (row 1)
  const hCells: string[] = [`<c r="A1" t="inlineStr"><is><t>${esc(chart.corner ?? '')}</t></is></c>`];
  chart.series.forEach((s, i) => {
    hCells.push(`<c r="${colLetter(i + 1)}1" t="inlineStr"><is><t>${esc(s.name)}</t></is></c>`);
  });
  rowsXml.push(`<row r="1">${hCells.join('')}</row>`);

  // Data rows (row 2+)
  chart.categories.forEach((cat, rIdx) => {
    const rowNum = rIdx + 2;
    const cells: string[] = [`<c r="A${rowNum}" t="inlineStr"><is><t>${esc(cat)}</t></is></c>`];
    chart.series.forEach((s, sIdx) => {
      const val = s.values[rIdx];
      if (val !== null && val !== undefined && Number.isFinite(val)) {
        cells.push(`<c r="${colLetter(sIdx + 1)}${rowNum}"><v>${val}</v></c>`);
      }
    });
    rowsXml.push(`<row r="${rowNum}">${cells.join('')}</row>`);
  });

  const sheetXml =
    `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowsXml.join('')}</sheetData></worksheet>`;

  const workbookXml =
    `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const wbRels =
    `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;

  const rootRels =
    `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  const contentTypes =
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `</Types>`;

  return packZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheetXml) },
  ]);
}
