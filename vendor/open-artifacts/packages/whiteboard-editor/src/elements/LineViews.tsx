/**
 * Views of line elements: freehand sketches and arrows.
 *
 * Both draw in SVG with board coordinates in their `viewBox`, so the math
 * stays in the core helpers. Each line has a wide, invisible hit path
 * (`.wb-hit`, its width kept on screen at any zoom) that tools pick up by
 * its `data-wb-id`; the visible ink never takes pointer events.
 */

import { uiText } from '../i18n/locale.ts';
import { memo, useEffect, useId } from 'react';
import {
  ARROW_FLOW,
  ARROW_LABEL_LINE_HEIGHT,
  TEXT_PROFILES,
  THIN_ARROW_STROKE,
  arrowEndBoxes,
  arrowEndNeighbor,
  arrowFlowsBackward,
  arrowHeadPathData,
  arrowHeads,
  arrowLineBounds,
  arrowRingCenter,
  arrowStrokeLook,
  arrowTextKnockouts,
  cachedStrokePath,
  elementBounds,
  fittedArrowDash,
  getTextMetricsEpoch,
  layoutBoxResolver,
  measureLabelWordWidth,
  measureLabelWords,
  measuredArrowGeometry,
  movedLabelAnchor,
  placeArrowLabel,
  strokeBounds,
  strokeDrawing,
  strokeWidestFactor,
  subscribeTextMetrics,
  weightedArrowLine,
  type ArrowElement,
  type ArrowGeometry,
  type ArrowHeadKind,
  type ArrowStrokeLook,
  type Box,
  type PlacedArrowLabel,
  type StrokeElement,
} from '@openartifactsai/whiteboard-core';
import { arrowPathData, elementInkColor, labelInkColor } from '../export/look.ts';
import { WetStrokePaint } from './WetStrokePaint.tsx';
import { isRightToLeftText } from '../export/text-layout.ts';
import { reportMeasure } from '../state/measures.ts';
import { useColorScheme } from '../state/theme.ts';
import { editTextActionLabel } from './describe.ts';
import { useBoardDerived, useLineEdged } from './hooks.ts';
import { LINE_EDGE } from '../lib/line-edges.ts';
import { useItemProps } from './item.tsx';
import { rotationStyle, type ViewStyle } from './style.ts';
import { TextEditor, useEditing, writeArrowLabel } from './TextEditor.tsx';

/** Room around a line's bounds for heads, halos and the hit path, in board pixels. */
const LINE_PAD = 12;

/** Width of a line's hit path on screen, in pixels. */
const HIT_WIDTH = 'calc(14px / var(--wb-zoom, 1))';

/* ------------------------------------------------------------------------ */
/* Sketch                                                                   */
/* ------------------------------------------------------------------------ */

/** A freehand sketch: one smoothed path, or a brush's layers. */
export const StrokeView = memo(function StrokeView({ element }: { element: StrokeElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const bounds = strokeBounds(element);
  const d = cachedStrokePath(element.points);
  const drawing = strokeDrawing(element);
  const color = elementInkColor(element, scheme);
  const style: ViewStyle = { left: bounds.x, top: bounds.y, width: bounds.w, height: bounds.h, transformOrigin: '50% 50%', ...rotationStyle(element) };
  const hitWidth = element.width * strokeWidestFactor(element);
  const { brush } = element;
  const edged = useLineEdged(elementBounds(element));
  return (
    <svg {...item} className="wb-el wb-stroke" data-wb-brush={brush} style={style} viewBox={`${bounds.x - element.x} ${bounds.y - element.y} ${bounds.w} ${bounds.h}`}>
      {edged && brush === undefined ? (
        <path className="wb-line-edge" d={drawing.filled ? drawing.d : d} strokeWidth={(drawing.filled ? 0 : element.width) + 2 * LINE_EDGE} style={drawing.filled ? { fill: 'var(--wb-paper)' } : undefined} />
      ) : null}
      {brush !== undefined ? (
        <WetStrokePaint element={element} brush={brush} scheme={scheme} edged={edged} />
      ) : drawing.filled ? (
        <path className="wb-stroke-ink" d={drawing.d} style={{ fill: color, stroke: 'none' }} />
      ) : (
        <path className="wb-stroke-ink" d={d} stroke={color} strokeWidth={element.width} />
      )}
      <path className="wb-hit" d={d} data-wb-id={element.id} style={{ strokeWidth: `max(${hitWidth}px, ${HIT_WIDTH})` }} />
    </svg>
  );
});

/* ------------------------------------------------------------------------ */
/* Arrow                                                                    */
/* ------------------------------------------------------------------------ */

/** Everything an arrow view draws, derived from the board and measures. */
interface ArrowDrawing {
  line: ArrowGeometry;
  heads: readonly [ArrowHeadKind, ArrowHeadKind];
  knockouts: readonly Box[];
  label: PlacedArrowLabel | undefined;
}

/** Measure of the hint shown while an empty label is being edited. */
const EMPTY_LABEL_MEASURE = measureLabelWords(uiText('Label'));

/** Where a label being typed sits: on its place, growing from the middle, or, moved beside its line, from the side next to the line. */
function editBoxPlace(label: { x: number; y: number; w: number; h: number; onLine: boolean }, line: ArrowGeometry): ViewStyle {
  const anchor = line.labelAt === undefined ? 0.5 : movedLabelAnchor(label, line);
  return { left: label.x + label.w * anchor, top: label.y + label.h / 2, translate: `${-anchor * 100}% -50%` };
}

/** The drawing of an arrow, or `undefined` when its ends cannot be resolved. */
function arrowDrawing(arrow: ArrowElement, editing: boolean, byId: Parameters<typeof measuredArrowGeometry>[1], measures: Parameters<typeof measuredArrowGeometry>[2]): ArrowDrawing | undefined {
  const line = measuredArrowGeometry(arrow, byId, measures);
  if (!line) return undefined;
  const heads = arrowHeads(arrow);
  const measure = arrow.label ? measures?.get(arrow.id)?.label : editing ? EMPTY_LABEL_MEASURE : undefined;
  const label = measure ? placeArrowLabel(line, heads, measure, arrowEndBoxes(arrow, byId, layoutBoxResolver(measures))) : undefined;
  return { line, heads, knockouts: arrowTextKnockouts(arrow, line, byId, measures), label };
}

/** Whether two drawings look the same. */
function sameDrawing(a: ArrowDrawing | undefined, b: ArrowDrawing | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
}

/** The head at one end of an arrow. */
function ArrowHead({ kind, line, end, color, look, dashed, width = look.width }: { kind: ArrowHeadKind; line: ArrowGeometry; end: 'from' | 'to'; color: string; look: ArrowStrokeLook; dashed: boolean; width?: number }) {
  if (kind === 'none') return null;
  const tip = end === 'from' ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
  const from = arrowEndNeighbor(line, end);
  if (kind === 'circle') {
    const center = arrowRingCenter(tip, from, look.ring);
    return <circle cx={center.x} cy={center.y} r={look.ring} fill="var(--wb-paper)" stroke={color} strokeWidth={width} />;
  }
  return <path d={arrowHeadPathData(tip, from, look, dashed)} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
}

/** Keeps an arrow's label measure in the measures store (and re-measures when fonts load). */
function useArrowLabelMeasure(arrow: ArrowElement): void {
  const { id, label } = arrow;
  useEffect(() => {
    const report = () => reportMeasure(id, { label: label ? measureLabelWords(label, (word) => measureLabelWordWidth(word, getTextMetricsEpoch())) : undefined });
    report();
    return subscribeTextMetrics(report);
  }, [id, label]);
}

/** One period of dash travel, as the `wb-arrow-flow` keyframes read it (elements.css). */
const FLOW_STYLE = { '--wb-flow-offset': `${-ARROW_FLOW.period}px`, '--wb-flow-time': `${ARROW_FLOW.seconds}s` } as ViewStyle;

/** The class and timing of a flowing line; `backward` runs it from `to` to `from`. */
function flowingLineProps(backward: boolean): { className: string; style: ViewStyle } {
  return { className: backward ? 'wb-arrow-flow wb-arrow-flow-back' : 'wb-arrow-flow', style: FLOW_STYLE };
}

/**
 * An arrow: its line (straight or routed), heads, and label. Where the line
 * passes under text it is masked out so the text stays readable.
 */
export const ArrowView = memo(function ArrowView({ element }: { element: ArrowElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'arrow-label');
  const maskId = `wb-mask-${useId().replace(/:/g, '')}`;
  useArrowLabelMeasure(element);
  const drawing = useBoardDerived((state, measures) => {
    const arrow = state.byId.get(element.id);
    return arrow?.type === 'arrow' ? arrowDrawing(arrow, editing !== null, state.byId, measures) : undefined;
  }, `${element.id}|${editing !== null}`, sameDrawing);
  const lineBounds = drawing === undefined ? undefined : arrowLineBounds(drawing.line);
  const edged = useLineEdged(lineBounds === undefined ? undefined : { x: lineBounds.x0, y: lineBounds.y0, w: lineBounds.x1 - lineBounds.x0, h: lineBounds.y1 - lineBounds.y0 });
  if (!drawing) return null;
  const { heads, knockouts, label } = drawing;
  const rightToLeft = label !== undefined && isRightToLeftText(label.lines.join(' '));
  const labelLines = label?.lines.map((text, index) => (
    <tspan key={index} x={label.x + label.w / 2} y={label.y + (index + 0.5) * ARROW_LABEL_LINE_HEIGHT} dominantBaseline="central">
      {text}
    </tspan>
  ));
  const look = arrowStrokeLook(element.weight);
  const { line, ends } = weightedArrowLine(drawing.line, heads, look);
  const color = elementInkColor(element, scheme);
  const labelInk = labelInkColor(element, scheme);
  const bounds = arrowLineBounds(drawing.line);
  const pad = LINE_PAD + Math.max(0, look.width - THIN_ARROW_STROKE.width) * 2;
  const x0 = Math.min(bounds.x0, label?.x ?? Infinity) - pad;
  const y0 = Math.min(bounds.y0, label?.y ?? Infinity) - pad;
  const x1 = Math.max(bounds.x1, label ? label.x + label.w : -Infinity) + pad;
  const y1 = Math.max(bounds.y1, label ? label.y + label.h : -Infinity) + pad;
  const d = arrowPathData(line, heads);
  const hitD = arrowPathData(drawing.line, heads);
  const style: ViewStyle = { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
  const dash = element.dash ? fittedArrowDash(line, heads, look).join(' ') : undefined;
  const flow = element.dash && element.flow ? flowingLineProps(arrowFlowsBackward(element)) : {};
  return (
    <>
      <svg {...item} className="wb-el wb-arrow" style={style} viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`}>
        {knockouts.length > 0 ? (
          <mask id={maskId} maskUnits="userSpaceOnUse" x={x0} y={y0} width={x1 - x0} height={y1 - y0}>
            <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="white" />
            {knockouts.map((box, index) => (
              <rect key={index} x={box.x} y={box.y} width={box.w} height={box.h} fill="black" />
            ))}
          </mask>
        ) : null}
        <g mask={knockouts.length > 0 ? `url(#${maskId})` : undefined}>
          {edged ? (
            <g className="wb-line-edge" strokeWidth={look.width + 2 * LINE_EDGE}>
              <path d={d} strokeDasharray={dash} {...flow} />
              <ArrowHead kind={heads[0]} line={line} end="from" color="var(--wb-paper)" look={ends[0]} dashed={element.dash} width={look.width + 2 * LINE_EDGE} />
              <ArrowHead kind={heads[1]} line={line} end="to" color="var(--wb-paper)" look={ends[1]} dashed={element.dash} width={look.width + 2 * LINE_EDGE} />
            </g>
          ) : null}
          <path
            d={d}
            fill="none"
            stroke={color}
            strokeWidth={look.width}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dash}
            {...flow}
          />
          <ArrowHead kind={heads[0]} line={line} end="from" color={color} look={ends[0]} dashed={element.dash} />
          <ArrowHead kind={heads[1]} line={line} end="to" color={color} look={ends[1]} dashed={element.dash} />
        </g>
        <path className="wb-hit" d={hitD} data-wb-id={element.id} style={{ strokeWidth: HIT_WIDTH }} />
        {label && element.label && !editing ? (
          <>
            {/* Right-to-left words read their own way; their halo is a copy drawn under them rather than a stroke on them. */}
            {rightToLeft ? (
              <text className="wb-arrow-label wb-arrow-label-under" textAnchor="middle" data-rtl="" aria-hidden="true">
                {labelLines}
              </text>
            ) : null}
            <text className="wb-arrow-label" fill={labelInk} textAnchor="middle" data-wb-id={element.id} data-wb-label="" data-rtl={rightToLeft || undefined}>
              {labelLines}
            </text>
          </>
        ) : null}
      </svg>
      {editing && label ? (
        <div className="wb-el wb-arrow-edit" style={{ ...editBoxPlace(label, drawing.line), '--wb-ink': labelInk } as ViewStyle}>
          <TextEditor
            target={editing}
            value={element.label ?? ''}
            onChange={(text) => writeArrowLabel(element.id, text)}
            onEnd={(text) => writeArrowLabel(element.id, text, true)}
            profile={TEXT_PROFILES.label}
            label={editTextActionLabel(element)}
            hint={uiText("Label")}
          />
        </div>
      ) : null}
    </>
  );
});
