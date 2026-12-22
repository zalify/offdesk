/**
 * The edits on a drawing, over its picture: the strokes drawn on it (ink
 * lines, crayon, marker or brush in wet paint, laid in the order they were
 * made, each rubbed out by the eraser strokes after it), and the parts of
 * the picture the eraser took away (a mask on the picture). Rubbing out on
 * one layer shows the layers under it there. Nothing shows while pictures
 * are paused after an interrupted load, while the edits are hidden, or
 * where wet paint cannot be laid; a frame capture keeps only what the
 * eraser took away.
 *
 * While the drawing is open for drawing, a frame marks it, named by the
 * shape picked from the keyboard (outlined), the layer under the eraser,
 * or the layer being drawn on.
 */

import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  drawingPlacement,
  drawingStrokePen,
  drawingStrokeWidth,
  isWetDrawingStyle,
  elementTurn,
  invertMatrix,
  type ColorScheme,
  type DrawingStroke,
  type ImageElement,
  type SvgMatrix,
  type WetBrush,
} from '@openartifactsai/whiteboard-core';
import type { DrawnPen } from '../export/drawn-svg.ts';
import {
  drawingLayerSeats,
  drawingSize,
  drawingStrokePoints,
  editsDescription,
  editsOnLayerMessage,
  editsShown,
  layerCovers,
  layerUnders,
  pictureCutStrokes,
  drawingPaintPasses,
  strokeSeated,
  PAINT_MESSAGES,
  type LayerSeat,
  type LayerUnder,
} from '../lib/drawing-paint.ts';
import { inFrameCapture, wetStrokeKey } from '../lib/wet-strokes.ts';
import { layerNameOf, paintColor } from '../services/drawing-paint.ts';
import { useBoardRecovery } from '../services/load-recovery.ts';
import { requestWetStroke, retainWetStroke, wetPaintReady } from '../services/wet-strokes.ts';
import { useDrawingLooks } from '../state/drawing-looks.ts';
import { useDrawingPaint } from '../state/drawing-paint.ts';
import { useWetStrokes } from '../state/wet-strokes.ts';
import { BrushPaint } from './BrushPaint.tsx';

type Entry = readonly [string, DrawingStroke];

/** A path through flat points. */
export function polylinePath(points: readonly number[]): string {
  let d = '';
  for (let index = 0; index + 1 < points.length; index += 2) d += `${index === 0 ? 'M' : 'L'}${points[index]!.toFixed(2)} ${points[index + 1]!.toFixed(2)}`;
  return d;
}

/** An SVG `matrix(…)` transform. */
function matrixText(place: SvgMatrix): string {
  return `matrix(${place.map((entry) => Number(entry.toFixed(5))).join(' ')})`;
}

/** Eraser lines in `color`, placed in the element's own pixels (`wider`: added to each line's width); lines on a layer stand where the layer does. */
function cutLines(strokes: readonly DrawingStroke[], seats: ReadonlyMap<string, LayerSeat>, place: { x: number; y: number; scale: number }, color: string, wider = 0): string {
  const paths = strokes
    .map((stroke) => {
      const seat = stroke.layer === undefined ? undefined : seats.get(stroke.layer);
      const moved = seat === undefined ? '' : ` transform="${matrixText(seat.place)}"`;
      return `<path${moved} d="${polylinePath(drawingStrokePoints(stroke))}" stroke-width="${(drawingStrokeWidth(stroke.style, stroke.tool, stroke.size, stroke.unit) + wider).toFixed(2)}"/>`;
    })
    .join('');
  return `<g transform="translate(${place.x.toFixed(3)} ${place.y.toFixed(3)}) scale(${place.scale.toFixed(5)})" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
}

/** A CSS mask from an SVG mask's content over a `ground` (`url(…)` of an SVG in the element's own pixels). */
function maskImage(element: ImageElement, ground: string, content: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${element.w}" height="${element.h}" viewBox="0 0 ${element.w} ${element.h}"><defs><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${element.w}" height="${element.h}"><rect width="100%" height="100%" fill="${ground}"/>${content}</mask></defs><rect width="100%" height="100%" fill="#000" mask="url(#m)"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** The mask for the picture: opaque but where the eraser took it away. */
function cutMask(cuts: readonly DrawingStroke[], seats: ReadonlyMap<string, LayerSeat>, element: ImageElement, size: readonly [number, number]): string | undefined {
  if (cuts.length === 0) return undefined;
  return maskImage(element, '#fff', cutLines(cuts, seats, drawingPlacement(element.w, element.h, size, element.crop), '#000'));
}

/** Each piece shows through other layers' cuts, except where it too was erased. */
function underMask(under: LayerUnder, seats: ReadonlyMap<string, LayerSeat>, element: ImageElement, size: readonly [number, number]): string {
  const place = drawingPlacement(element.w, element.h, size, element.crop);
  return maskImage(element, '#000', cutLines(under.reveal, seats, place, '#fff', 1) + cutLines(under.remove, seats, place, '#000'));
}

/** The drawing without a layer rubbed out on its own, and where it shows. */
export interface DrawingUnder {
  layer: string;
  src: string;
  style: CSSProperties;
}

const NO_UNDERS: readonly DrawingUnder[] = [];

function maskStyle(mask: string): CSSProperties {
  return { maskImage: mask, WebkitMaskImage: mask, maskSize: '100% 100%', WebkitMaskSize: '100% 100%' };
}

/** What the edits on a drawing add to its view: a mask for the picture, what shows under it where single layers were rubbed out, and the paint over it. */
export interface DrawingEditsView {
  clipStyle: CSSProperties | undefined;
  unders: readonly DrawingUnder[];
  over: ReactNode;
}

/** The edits on `element` as its view draws them. */
export function useDrawingEdits(saved: ImageElement, pen: DrawnPen): DrawingEditsView {
  const preview = useDrawingPaint((state) => state.on?.id === saved.id ? state.preview : undefined);
  const element = useMemo(() => preview ? { ...saved, brushed: { ...saved.brushed, ...preview } } : saved, [saved, preview]);
  const paused = useBoardRecovery((state) => state.paused);
  const shown = editsShown(element, paused, wetPaintReady(), inFrameCapture());
  const size = shown === 'none' ? undefined : drawingSize(element.src);
  const entries = useMemo(() => Object.entries(element.brushed ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)) as Entry[], [element.brushed]);
  const seats = drawingLayerSeats(shown === 'none' ? '' : element.src);
  const cuts = useMemo(() => pictureCutStrokes(element.brushed).filter((stroke) => strokeSeated(stroke, seats)), [element.brushed, seats]);
  const mask = useMemo(() => (shown === 'none' || size === undefined ? undefined : cutMask(cuts, seats, element, size)), [shown, size, cuts, seats, element.w, element.h, element.crop]);
  const unders = useMemo(
    () => (shown === 'none' || size === undefined ? NO_UNDERS : layerUnders(element).map((under) => ({ layer: under.layer, src: under.src, style: maskStyle(underMask(under, seats, element, size)) }))),
    [shown, size, seats, element.src, element.brushed, element.w, element.h, element.crop],
  );
  const clipStyle = mask === undefined ? undefined : maskStyle(mask);
  const over = shown === 'all' && size !== undefined ? <EditsPaint element={element} entries={entries} size={size} pen={pen} /> : null;
  return { clipStyle, unders, over };
}

/** The strokes on a drawing, in the element's own pixels. */
function EditsPaint({ element, entries, size, pen }: { element: ImageElement; entries: readonly Entry[]; size: readonly [number, number]; pen: DrawnPen }) {
  const place = drawingPlacement(element.w, element.h, size, element.crop);
  const seats = drawingLayerSeats(element.src);
  const groups = useMemo(() => drawingPaintPasses(entries, seats), [entries, seats]);
  const covers = useMemo(() => new Map(layerCovers(element).map((cover) => [cover.layer, cover.src])), [element.src, element.brushed]);
  const dark = pen === 'chalk';
  const margin = Math.max(size[0], size[1]);
  const region = { x: -margin, y: -margin, width: size[0] + 2 * margin, height: size[1] + 2 * margin };
  return groups.map((group, index) => {
    const defs: ReactNode[] = [];
    const local = group.seat === undefined ? undefined : matrixText(group.seat.place);
    const back = group.seat === undefined ? undefined : matrixText(invertMatrix(group.seat.place));
    let painted: ReactNode[] = [];
    for (const [key, stroke] of group.entries) {
      if (stroke.tool !== 'away') {
        painted.push(<EditStroke key={key} id={`${element.id}~${key}`} stroke={stroke} dark={dark && stroke.style !== 'watercolor'} scale={place.scale} />);
        continue;
      }
      if (painted.length === 0) continue;
      const maskId = `wb-rub-${element.id}-${index}-${key}`;
      const onWhole = stroke.layer === undefined && back !== undefined;
      defs.push(
        <mask key={maskId} id={maskId} maskUnits="userSpaceOnUse" {...region}>
          <rect {...region} fill="#fff" transform={onWhole ? back : undefined} />
          <path d={polylinePath(drawingStrokePoints(stroke))} transform={onWhole ? back : undefined} fill="none" stroke="#000" strokeWidth={drawingStrokeWidth(stroke.style, stroke.tool, stroke.size, stroke.unit)} strokeLinecap="round" strokeLinejoin="round" />
        </mask>,
      );
      painted = [
        <g key={key} mask={`url(#${maskId})`}>
          {painted}
        </g>,
      ];
    }
    const above = group.layer === undefined ? undefined : covers.get(group.layer);
    const coverId = `wb-cover-${element.id}-${index}`;
    if (above !== undefined) {
      defs.push(
        <filter key={`${coverId}-f`} id={`${coverId}-f`} filterUnits="userSpaceOnUse" {...region}>
          <feComponentTransfer>
            <feFuncA type="table" tableValues="1 0" />
          </feComponentTransfer>
        </filter>,
        <mask key={coverId} id={coverId} maskUnits="userSpaceOnUse" {...region} style={{ maskType: 'alpha' }}>
          <image href={above} x={0} y={0} width={size[0]} height={size[1]} preserveAspectRatio="none" filter={`url(#${coverId}-f)`} />
        </mask>,
      );
    }
    const moved = local === undefined ? painted : <g transform={local}>{painted}</g>;
    return (
      <svg key={index} className="wb-brushed" width={element.w} height={element.h} viewBox={`0 0 ${element.w} ${element.h}`} aria-hidden="true" style={group.multiply ? { mixBlendMode: 'multiply' } : undefined}>
        <defs>{defs}</defs>
        <g transform={`translate(${place.x} ${place.y}) scale(${place.scale})`}>
          <g data-wb-edits-layer={group.layer} mask={above === undefined ? undefined : `url(#${coverId})`}>{moved}</g>
        </g>
      </svg>
    );
  });
}

/** Strokes on a drawing keep their colors on a dark board: they are painted as on paper. */
const TRUE_COLORS: ColorScheme = 'light';

/** One stroke on a drawing, in viewBox units. */
function EditStroke({ id, stroke, dark, scale }: { id: string; stroke: DrawingStroke; dark: boolean; scale: number }) {
  const points = drawingStrokePoints(stroke);
  const width = drawingStrokeWidth(stroke.style, stroke.tool, stroke.size, stroke.unit);
  const color = paintColor(stroke.color, dark);
  const pen = drawingStrokePen(stroke.style, stroke.tool);
  if (pen === 'pen' || pen === 'eraser') {
    return <path className="wb-edit-line" d={polylinePath(points)} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
  }
  if (isWetDrawingStyle(stroke.style)) return <WetEdit id={id} stroke={stroke} points={points} width={width} color={color} brush={pen} scheme={TRUE_COLORS} scale={scale} />;
  return <BrushPaint stroke={{ points, width, color, brush: pen }} scheme={TRUE_COLORS} />;
}

/** A crayon, marker or brush stroke on a drawing in wet paint. */
function WetEdit({ id, stroke, points, width, color, brush, scheme, scale }: { id: string; stroke: DrawingStroke; points: number[]; width: number; color: string; brush: WetBrush; scheme: ColorScheme; scale: number }) {
  const lookScale = useDrawingLooks((state) => state.scale);
  const paintScale = Math.max(0.01, lookScale * scale);
  const request = { id, points, width, color, brush, edit: stroke };
  const key = wetStrokeKey(request, scheme, paintScale, stroke.seed);
  const painting = useWetStrokes((state) => state.painted.get(key));
  useEffect(() => {
    const release = retainWetStroke(key);
    requestWetStroke({ stroke: request, scheme, scale: paintScale, seed: stroke.seed });
    return release;
  }, [key]);
  return painting === undefined ? <BrushPaint stroke={request} scheme={scheme} /> : <image className="wb-wet" href={painting.url} x={painting.left} y={painting.top} width={painting.w} height={painting.h} preserveAspectRatio="none" />;
}

/** What a screen reader hears about a drawing's edits, or `''`. */
export function useEditsDescription(element: ImageElement): string {
  const paused = useBoardRecovery((state) => state.paused);
  return useMemo(() => {
    if (paused || element.brushedOff === true || element.brushed === undefined) return '';
    const size = drawingSize(element.src);
    if (size === undefined) return '';
    const place = drawingPlacement(element.w, element.h, size, element.crop);
    const frame = [-place.x / place.scale, -place.y / place.scale, (element.w - place.x) / place.scale, (element.h - place.y) / place.scale] as const;
    return editsDescription(element.brushed, frame, elementTurn(element), layerNameOf, drawingLayerSeats(element.src));
  }, [paused, element.brushed, element.brushedOff, element.src, element.w, element.h, element.crop, element]);
}

/** The frame around the drawing open for drawing, with its name. */
export function PaintingFrame({ element }: { element: ImageElement }) {
  const open = useDrawingPaint((state) => (state.on?.id === element.id ? state.on : null));
  const pointed = useDrawingPaint((state) => state.pointed);
  const outline = useDrawingPaint((state) => state.outline);
  if (open === null) return null;
  const size = drawingSize(element.src);
  const place = size === undefined ? undefined : drawingPlacement(element.w, element.h, size, element.crop);
  const label = pointed ?? (open.layer !== undefined ? editsOnLayerMessage(layerNameOf(open.layer)) : PAINT_MESSAGES.edits);
  return (
    <div className="wb-brush-frame" aria-hidden="true">
      <span className="wb-brush-frame-label">{label}</span>
      {outline !== null && place !== undefined ? (
        <svg className="wb-brush-shape" width={element.w} height={element.h} viewBox={`0 0 ${element.w} ${element.h}`}>
          <g transform={`translate(${place.x} ${place.y}) scale(${place.scale})`}>
            {outline.map((contour, index) => (
              <path key={index} d={`${polylinePath(contour)}Z`} />
            ))}
          </g>
        </svg>
      ) : null}
    </div>
  );
}
