/**
 * Properties panel section for editing `<x-chart>` elements.
 */

import { useState, type ReactNode } from 'react';
import { Table2 } from 'lucide-react';
import {
  CHART_PALETTE,
  DEFAULT_CHART_GAP,
  DEFAULT_CHART_HOLE,
  chartDisplayKind,
  seriesColor,
  setChartDisplayKind,
  updateNodeAt,
  type ChartComboKind,
  type ChartDisplayKind,
  type ChartLabelMode,
  type ChartLabelPlace,
  type ChartLegendPosition,
  type ChartNode,
  type ChartSeriesSpec,
  type ChartSpec,
} from '@openartifactsai/slides-core';
import { Button } from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { changeCurrent } from '../services/commands.ts';
import { ColorRow, useColorGroups } from '../components/properties/ColorField.tsx';
import { NumberInput, Row, Section, Segmented, SelectInput, SwitchInput, TextInput, type Option } from '../components/properties/kit.tsx';
import { targetLocked, type Target } from '../components/properties/shared.tsx';
import { ChartDataDialog } from './ChartDataDialog.tsx';

function chartKindOptions(): Option<ChartDisplayKind>[] {
  return [
    { value: 'column', label: uiText('Bar chart') },
    { value: 'stacked-column', label: uiText('Stacked bar chart') },
    { value: 'bar', label: uiText('Horizontal bar chart') },
    { value: 'stacked-bar', label: uiText('Stacked horizontal bar chart') },
    { value: 'line', label: uiText('Line chart') },
    { value: 'area', label: uiText('Area chart') },
    { value: 'combo', label: uiText('Bar and line chart') },
    { value: 'pie', label: uiText('Pie chart') },
    { value: 'doughnut', label: uiText('Doughnut chart') },
    { value: 'scatter', label: uiText('Scatter chart') },
    { value: 'bubble', label: uiText('Bubble chart') },
    { value: 'radar', label: uiText('Radar chart') },
    { value: 'waterfall', label: uiText('Waterfall chart') },
    { value: 'funnel', label: uiText('Funnel chart') },
  ];
}

function legendOptions(): Option<ChartLegendPosition>[] {
  return [
    { value: 'none', label: uiText('None') },
    { value: 'top', label: uiText('Top') },
    { value: 'bottom', label: uiText('Bottom') },
    { value: 'left', label: uiText('Left') },
    { value: 'right', label: uiText('Right') },
    { value: 'end', label: uiText('Line ends') },
  ];
}

function labelModeOptions(): Option<ChartLabelMode>[] {
  return [
    { value: 'none', label: uiText('None') },
    { value: 'value', label: uiText('Value') },
    { value: 'percent', label: uiText('Percent') },
    { value: 'name', label: uiText('Name') },
    { value: 'name value', label: uiText('Name and value') },
    { value: 'name percent', label: uiText('Name and percent') },
  ];
}

function labelPlaceOptions(): Option<ChartLabelPlace>[] {
  return [
    { value: 'fit', label: uiText('Auto') },
    { value: 'outside', label: uiText('Outside') },
    { value: 'inside', label: uiText('Inside') },
    { value: 'center', label: uiText('Center') },
    { value: 'below', label: uiText('Bottom') },
    { value: 'left', label: uiText('Left') },
    { value: 'right', label: uiText('Right') },
  ];
}

export function ChartSection({ target }: { target: Target }): ReactNode {
  const groups = useColorGroups();
  const [dataOpen, setDataOpen] = useState(false);
  const [seriesIdx, setSeriesIdx] = useState(0);

  if (target.nodes.length !== 1 || target.nodes[0]!.kind !== 'chart') return null;
  const node = target.nodes[0] as ChartNode;
  const path = target.paths[0]!;
  const chart = node.chart;
  const locked = targetLocked(target);
  const displayKind = chartDisplayKind(chart);
  const isCircular = displayKind === 'pie' || displayKind === 'doughnut';
  const isCartesian = !isCircular && displayKind !== 'radar' && displayKind !== 'funnel';
  const isBarLike = displayKind === 'column' || displayKind === 'stacked-column' || displayKind === 'bar' || displayKind === 'stacked-bar' || displayKind === 'combo' || displayKind === 'waterfall';
  const isLineLike = displayKind === 'line' || displayKind === 'area' || displayKind === 'combo';
  const hasRightAxis = chart.series.some((s) => s.axis === 'right');

  const safeIdx = Math.min(seriesIdx, Math.max(0, chart.series.length - 1));
  const activeSeries: ChartSeriesSpec | undefined = chart.series[safeIdx];

  const updateChart = (label: string, fn: (c: ChartSpec) => ChartSpec, coalesce?: string): void => {
    if (locked) return;
    changeCurrent(
      label,
      (slide) =>
        updateNodeAt(slide, path, (current) => {
          if (current.kind !== 'chart') return current;
          return { ...current, chart: fn(current.chart) };
        }),
      coalesce ? { coalesce } : {},
    );
  };

  const updateSeries = (label: string, patch: Partial<ChartSeriesSpec>, coalesce?: string): void => {
    updateChart(
      label,
      (c) => ({
        ...c,
        series: c.series.map((s, i) => (i === safeIdx ? { ...s, ...patch } : s)),
      }),
      coalesce,
    );
  };

  const applyColorScheme = (mode: 'deck' | 'highlight' | 'shades'): void => {
    const deckColors = groups[0]?.choices.map((c) => c.value).filter((v) => /^#[0-9a-f]{6}/i.test(v)) ?? [];
    const basePalette = deckColors.length >= 2 ? deckColors : [...CHART_PALETTE];
    updateChart(uiText('Colors'), (c) => {
      if (mode === 'highlight') {
        const accent = basePalette[0] ?? CHART_PALETTE[0];
        return {
          ...c,
          series: c.series.map((s, i) => ({ ...s, color: i === 0 ? accent : '#c4c8d0', key: i === 0 || undefined })),
        };
      }
      if (mode === 'shades') {
        const shades = ['#1e40af', '#2563eb', '#3b82f6', '#60a5fa', '#93c5fd', '#bfdbfe'];
        return {
          ...c,
          series: c.series.map((s, i) => ({ ...s, color: shades[i % shades.length] })),
        };
      }
      return {
        ...c,
        series: c.series.map((s, i) => ({ ...s, color: basePalette[i % basePalette.length] })),
      };
    });
  };

  const legendVal: ChartLegendPosition = chart.legend ?? (chart.series.length > 1 || isCircular ? 'bottom' : 'none');

  return (
    <>
      <Section title={uiText('Chart')}>
        <Row label={uiText('Chart type')}>
          <SelectInput<ChartDisplayKind>
            aria-label={uiText('Chart type')}
            value={displayKind}
            disabled={locked}
            options={chartKindOptions()}
            onChange={(next) => updateChart(uiText('Chart type'), (c) => setChartDisplayKind(c, next))}
          />
        </Row>
        {!locked ? (
          <Row>
            <Button size="sm" variant="ghost" icon={<Table2 className="size-3.5" />} className="w-full justify-center" onClick={() => setDataOpen(true)}>
              {uiText('Edit data')}
            </Button>
          </Row>
        ) : null}
        <Row label={uiText('Title')}>
          <TextInput
            aria-label={uiText('Title')}
            disabled={locked}
            placeholder={uiText('Title')}
            value={chart.title ?? ''}
            onChange={(e) => updateChart(uiText('Title'), (c) => ({ ...c, title: e.target.value || undefined }), 'chart-title')}
          />
        </Row>
        <Row label={uiText('Legend')}>
          <SelectInput<ChartLegendPosition>
            aria-label={uiText('Legend')}
            disabled={locked}
            value={legendVal}
            options={legendOptions()}
            onChange={(next) => updateChart(uiText('Legend'), (c) => ({ ...c, legend: next }))}
          />
        </Row>
        <Row label={uiText('Colors')}>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => applyColorScheme('deck')}>
              {uiText('Presentation colors')}
            </Button>
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => applyColorScheme('highlight')}>
              {uiText('Highlight')}
            </Button>
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => applyColorScheme('shades')}>
              {uiText('Shades')}
            </Button>
          </div>
        </Row>
        {isBarLike ? (
          <>
            <Row label={uiText('Stack')}>
              <Segmented<'none' | 'stacked' | 'percent'>
                aria-label={uiText('Stack')}
                value={chart.stack ?? 'none'}
                options={[
                  { value: 'none', label: uiText('None') },
                  { value: 'stacked', label: uiText('Stacked') },
                  { value: 'percent', label: uiText('To 100%') },
                ]}
                onChange={(next) => updateChart(uiText('Stack'), (c) => ({ ...c, stack: next === 'none' ? undefined : next }))}
              />
            </Row>
            {chart.stack ? (
              <Row label={uiText('Totals')}>
                <SwitchInput aria-label={uiText('Totals')} checked={Boolean(chart.totals)} onChange={(on) => updateChart(uiText('Totals'), (c) => ({ ...c, totals: on || undefined }))} />
              </Row>
            ) : null}
            <Row label={uiText('Gap')}>
              <NumberInput
                aria-label={uiText('Gap')}
                value={chart.gap ?? DEFAULT_CHART_GAP}
                min={0}
                max={300}
                unit="%"
                disabled={locked}
                onCommit={(v) => updateChart(uiText('Gap'), (c) => ({ ...c, gap: v ?? undefined }), 'chart-gap')}
              />
            </Row>
          </>
        ) : null}
        {displayKind === 'doughnut' ? (
          <Row label={uiText('Hole')}>
            <NumberInput
              aria-label={uiText('Hole')}
              value={chart.hole ?? DEFAULT_CHART_HOLE}
              min={10}
              max={90}
              unit="%"
              disabled={locked}
              onCommit={(v) => updateChart(uiText('Hole'), (c) => ({ ...c, hole: v ?? undefined }), 'chart-hole')}
            />
          </Row>
        ) : null}
        <Row label={uiText('Labels')}>
          <SelectInput<ChartLabelMode>
            aria-label={uiText('Labels')}
            disabled={locked}
            value={chart.labels ?? 'none'}
            options={labelModeOptions()}
            onChange={(next) => updateChart(uiText('Labels'), (c) => ({ ...c, labels: next === 'none' ? undefined : next }))}
          />
        </Row>
        {chart.labels && chart.labels !== 'none' ? (
          <Row label={uiText('Position')}>
            <SelectInput<ChartLabelPlace>
              aria-label={uiText('Position')}
              disabled={locked}
              value={chart.labelsAt ?? 'fit'}
              options={labelPlaceOptions()}
              onChange={(next) => updateChart(uiText('Position'), (c) => ({ ...c, labelsAt: next === 'fit' ? undefined : next }))}
            />
          </Row>
        ) : null}
        {isCartesian ? (
          <>
            <Row label={uiText('Axis labels')}>
              <SwitchInput
                aria-label={uiText('Axis labels')}
                checked={chart.xLabels !== false || chart.yLabels !== false}
                onChange={(on) => updateChart(uiText('Axis labels'), (c) => ({ ...c, xLabels: on ? undefined : false, yLabels: on ? undefined : false }))}
              />
            </Row>
            <Row label={uiText('Gridlines')}>
              <SwitchInput
                aria-label={uiText('Gridlines')}
                checked={chart.yGrid !== false}
                onChange={(on) => updateChart(uiText('Gridlines'), (c) => ({ ...c, yGrid: on ? undefined : false }))}
              />
            </Row>
            <Row label={uiText('Data table')}>
              <SwitchInput
                aria-label={uiText('Data table')}
                checked={Boolean(chart.table)}
                onChange={(on) => updateChart(uiText('Data table'), (c) => ({ ...c, table: on || undefined }))}
              />
            </Row>
          </>
        ) : null}
        <Row label={uiText('Presenting')}>
          <SelectInput<'all' | 'series' | 'category'>
            aria-label={uiText('Presenting')}
            disabled={locked}
            value={chart.build ?? 'all'}
            options={[
              { value: 'all', label: uiText('All at once') },
              { value: 'series', label: uiText('By series') },
              { value: 'category', label: uiText('By row') },
            ]}
            onChange={(next) => updateChart(uiText('Presenting'), (c) => ({ ...c, build: next === 'all' ? undefined : next }))}
          />
        </Row>
      </Section>

      {activeSeries ? (
        <Section title={uiText('Series')} collapsible defaultOpen={false} summary={activeSeries.name || uiFormat`Series ${safeIdx + 1}`}>
          {chart.series.length > 1 ? (
            <Row label={uiText('Editing')}>
              <SelectInput<string>
                aria-label={uiText('Series')}
                value={String(safeIdx)}
                options={chart.series.map((s, i) => ({ value: String(i), label: s.name || uiFormat`Series ${i + 1}` }))}
                onChange={(v) => setSeriesIdx(Number(v))}
              />
            </Row>
          ) : null}
          <ColorRow
            label={uiText('Color')}
            aria-label={uiText('Color')}
            value={activeSeries.color ?? null}
            effective={seriesColor(chart, safeIdx)}
            groups={groups}
            onReset={activeSeries.color ? () => updateSeries(uiText('Color'), { color: undefined }) : undefined}
            onCommit={(next) => updateSeries(uiText('Color'), { color: next ?? undefined }, 'chart-series-color')}
          />
          {displayKind === 'combo' || displayKind === 'column' || displayKind === 'line' || displayKind === 'area' ? (
            <Row label={uiText('Draw as')}>
              <Segmented<ChartComboKind>
                aria-label={uiText('Draw as')}
                value={activeSeries.kind ?? (chart.kind === 'line' ? 'line' : chart.kind === 'area' ? 'area' : 'column')}
                options={[
                  { value: 'column', label: uiText('Bar') },
                  { value: 'line', label: uiText('Line') },
                  { value: 'area', label: uiText('Area') },
                ]}
                onChange={(next) => updateSeries(uiText('Draw as'), { kind: next })}
              />
            </Row>
          ) : null}
          {isCartesian && chart.series.length > 1 ? (
            <Row label={uiText('On right axis')}>
              <SwitchInput
                aria-label={uiText('On right axis')}
                checked={activeSeries.axis === 'right'}
                onChange={(on) => updateSeries(uiText('On right axis'), { axis: on ? 'right' : undefined })}
              />
            </Row>
          ) : null}
          {isLineLike || activeSeries.kind === 'line' || activeSeries.kind === 'area' ? (
            <>
              <Row label={uiText('Markers')}>
                <SwitchInput aria-label={uiText('Markers')} checked={Boolean(activeSeries.markers)} onChange={(on) => updateSeries(uiText('Markers'), { markers: on || undefined })} />
              </Row>
              <Row label={uiText('Smooth')}>
                <SwitchInput aria-label={uiText('Smooth')} checked={Boolean(activeSeries.smooth)} onChange={(on) => updateSeries(uiText('Smooth'), { smooth: on || undefined })} />
              </Row>
              <Row label={uiText('Dashed')}>
                <SwitchInput aria-label={uiText('Dashed')} checked={Boolean(activeSeries.dashed)} onChange={(on) => updateSeries(uiText('Dashed'), { dashed: on || undefined })} />
              </Row>
            </>
          ) : null}
        </Section>
      ) : null}

      {isCartesian ? (
        <Section title={uiText('Axis')} collapsible defaultOpen={false}>
          <Row label={uiText('Horizontal axis')}>
            <TextInput
              aria-label={uiFormat`${uiText('Horizontal axis')} title`}
              disabled={locked}
              placeholder={uiText('Title')}
              value={chart.xTitle ?? ''}
              onChange={(e) => updateChart(uiText('Horizontal axis'), (c) => ({ ...c, xTitle: e.target.value || undefined }), 'chart-xtitle')}
            />
          </Row>
          <Row label={uiText('Vertical axis')}>
            <TextInput
              aria-label={uiFormat`${uiText('Vertical axis')} title`}
              disabled={locked}
              placeholder={uiText('Title')}
              value={chart.yTitle ?? ''}
              onChange={(e) => updateChart(uiText('Vertical axis'), (c) => ({ ...c, yTitle: e.target.value || undefined }), 'chart-ytitle')}
            />
          </Row>
          {hasRightAxis ? (
            <Row label={uiText('Right axis')}>
              <TextInput
                aria-label={uiFormat`${uiText('Right axis')} title`}
                disabled={locked}
                placeholder={uiText('Title')}
                value={chart.y2Title ?? ''}
                onChange={(e) => updateChart(uiText('Right axis'), (c) => ({ ...c, y2Title: e.target.value || undefined }), 'chart-y2title')}
              />
            </Row>
          ) : null}
          <Row label={uiText('Format')}>
            <TextInput
              aria-label={uiText('Format')}
              disabled={locked}
              placeholder={uiText('Auto')}
              value={chart.format ?? ''}
              onChange={(e) => updateChart(uiText('Format'), (c) => ({ ...c, format: e.target.value || undefined }), 'chart-format')}
            />
          </Row>
        </Section>
      ) : null}

      <ChartDataDialog
        open={dataOpen}
        chart={chart}
        onChange={(next) => updateChart(uiText('Chart data'), () => next, 'chart-data')}
        onClose={() => setDataOpen(false)}
      />
    </>
  );
}
