/**
 * Direct inline text editor overlay when double-clicking a chart's title,
 * axis title, series label, or category label on the stage.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { updateNodeAt, type ChartLabelHit, type ChartSpec, type NodePath } from '@openartifactsai/slides-core';
import { uiText } from '../i18n/locale.ts';
import { changeCurrent } from '../services/commands.ts';

export interface ActiveChartEdit {
  path: NodePath;
  hit: ChartLabelHit;
  /** Chart element bounding rect in viewport coordinates. */
  rect: DOMRect;
  /** Chart logical width and height used by the SVG hit boxes. */
  chartWidth: number;
  chartHeight: number;
}

function applyChartLabel(chart: ChartSpec, target: ChartLabelHit['target'], value: string): ChartSpec {
  const trimmed = value.trim();
  switch (target.part) {
    case 'title':
      return { ...chart, title: trimmed || undefined };
    case 'xTitle':
      return { ...chart, xTitle: trimmed || undefined };
    case 'yTitle':
      return { ...chart, yTitle: trimmed || undefined };
    case 'y2Title':
      return { ...chart, y2Title: trimmed || undefined };
    case 'series':
      return {
        ...chart,
        series: chart.series.map((s, i) => (i === target.index ? { ...s, name: trimmed || s.name } : s)),
      };
    case 'category':
      return {
        ...chart,
        categories: chart.categories.map((cat, i) => (i === target.index ? trimmed : cat)),
      };
  }
}

export function ChartDirectEdit({ edit, onDone }: { edit: ActiveChartEdit | null; onDone: () => void }): ReactNode {
  const [value, setValue] = useState(edit?.hit.text ?? '');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue(edit?.hit.text ?? '');
    if (edit) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [edit]);

  if (!edit) return null;

  const sx = edit.rect.width / (edit.chartWidth || 1);
  const sy = edit.rect.height / (edit.chartHeight || 1);
  const left = edit.rect.left + edit.hit.x * sx;
  const top = edit.rect.top + edit.hit.y * sy;
  const width = Math.max(96, edit.hit.w * sx + 16);
  const height = Math.max(26, edit.hit.h * sy + 6);

  const commit = (): void => {
    if (value !== edit.hit.text) {
      changeCurrent(uiText('Chart formatting'), (slide) =>
        updateNodeAt(slide, edit.path, (node) =>
          node.kind === 'chart' ? { ...node, chart: applyChartLabel(node.chart, edit.hit.target, value) } : node,
        ),
      );
    }
    onDone();
  };

  return createPortal(
    <input
      ref={inputRef}
      type="text"
      aria-label={uiText('Chart text or number')}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onDone();
        }
      }}
      style={{
        position: 'fixed',
        left,
        top,
        width,
        height,
        zIndex: 1100,
      }}
      className="rounded border border-chrome-accent bg-chrome px-2 text-xs text-chrome-fg shadow-md outline-none"
    />,
    document.body,
  );
}
