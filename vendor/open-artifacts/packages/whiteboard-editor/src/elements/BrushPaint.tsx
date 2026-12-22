/**
 * A brush stroke drawn as vector paint (the layers of `brush-strokes.ts`),
 * for the board's strokes and the strokes people are drawing. A pencil's
 * grainy line is stroked with its grain tile as a pattern.
 */

import { useId } from 'react';
import { PENCIL_GRAIN_TILE, cachedBrushStrokeDrawing, cachedStrokePath, type ColorScheme, type StrokeBrush } from '@openartifactsai/whiteboard-core';
import { LINE_EDGE } from '../lib/line-edges.ts';
import { pencilGrainUrl } from '../lib/pencil-grain.ts';

/** The stroke fields a brush drawing reads. */
export interface BrushStrokeFields {
  points: readonly number[];
  width: number;
  color: string;
  brush: StrokeBrush;
}

/** A brush stroke's layers, in the stroke's own coordinates. */
export function BrushPaint({ stroke, scheme, edged = false }: { stroke: BrushStrokeFields; scheme: ColorScheme; edged?: boolean }) {
  const grainId = `wb-grain-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const drawing = cachedBrushStrokeDrawing(stroke, scheme);
  const grainColor = drawing.layers.find((layer) => layer.kind === 'line' && layer.grain === true)?.color;
  const grainUrl = grainColor === undefined ? undefined : pencilGrainUrl(grainColor);
  const paint = (
    <g transform={drawing.scale === 1 ? undefined : `scale(${drawing.scale})`}>
      {grainUrl !== undefined ? (
        <defs>
          <pattern id={grainId} patternUnits="userSpaceOnUse" width={PENCIL_GRAIN_TILE} height={PENCIL_GRAIN_TILE}>
            <image href={grainUrl} width={PENCIL_GRAIN_TILE} height={PENCIL_GRAIN_TILE} />
          </pattern>
        </defs>
      ) : null}
      {drawing.layers.map((layer, index) =>
        layer.kind === 'fill' ? (
          <path key={index} className="wb-stroke-ink" d={layer.d} style={{ fill: layer.color, stroke: 'none', opacity: layer.opacity }} />
        ) : (
          <path
            key={index}
            className="wb-stroke-ink"
            data-wb-grain={layer.grain === true ? '' : undefined}
            d={layer.d}
            stroke={layer.grain === true && grainUrl !== undefined ? `url(#${grainId})` : layer.color}
            strokeWidth={layer.width}
            style={{ opacity: layer.opacity }}
          />
        ),
      )}
    </g>
  );
  if (!edged || stroke.brush !== 'pencil') return paint;
  return (
    <>
      <path className="wb-line-edge" d={cachedStrokePath(stroke.points)} strokeWidth={stroke.width + 2 * LINE_EDGE} />
      {paint}
    </>
  );
}
