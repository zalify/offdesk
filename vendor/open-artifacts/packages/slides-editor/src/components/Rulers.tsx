/**
 * Horizontal and vertical stage rulers and draggable slide guides.
 *
 * Dragging from the top ruler onto the slide adds a horizontal guide; dragging
 * from the left ruler adds a vertical guide. Dragging a guide off the slide
 * removes it.
 */

import { useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '@openartifactsai/slides-core';
import { announce } from '@openartifactsai/editor-kit';
import { uiText } from '../i18n/locale.ts';
import { addGuide, moveGuide, readGuides, rulerLabel, rulerStep } from '../services/rulers.ts';
import { useDeck } from '../state/deck.ts';

interface RulersOverlayProps {
  scale: number;
  width: number;
  height: number;
  editable: boolean;
}

const RULER_THICKNESS = 20;

export function SlideGuidesOverlay({ scale, width, height, editable }: RulersOverlayProps): ReactNode {
  const index = useDeck((s) => s.index);
  const guides = readGuides(index);
  const [dragging, setDragging] = useState<{ axis: 'x' | 'y'; idx: number | null; pos: number } | null>(null);

  const step = rulerStep(scale);
  const xTicks: number[] = [];
  for (let x = 0; x <= SLIDE_WIDTH; x += step) xTicks.push(x);
  const yTicks: number[] = [];
  for (let y = 0; y <= SLIDE_HEIGHT; y += step) yTicks.push(y);

  const startDrag = (axis: 'x' | 'y', idx: number | null, event: ReactPointerEvent<HTMLElement>): void => {
    if (!editable || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const slideHost = event.currentTarget.closest<HTMLElement>('[data-slide-frame]');
    if (!slideHost) return;
    const rect = slideHost.getBoundingClientRect();
    const coord = (ev: PointerEvent | ReactPointerEvent): number =>
      axis === 'x' ? (ev.clientX - rect.left) / scale : (ev.clientY - rect.top) / scale;

    setDragging({ axis, idx, pos: coord(event) });

    const onMove = (ev: PointerEvent): void => {
      setDragging({ axis, idx, pos: coord(ev) });
    };
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const finalPos = coord(ev);
      setDragging(null);
      const max = axis === 'x' ? SLIDE_WIDTH : SLIDE_HEIGHT;
      if (idx === null) {
        if (finalPos >= 0 && finalPos <= max) {
          addGuide(axis, finalPos, uiText('Add guide'));
          announce(axis === 'x' ? uiText('Vertical guide added') : uiText('Horizontal guide added'));
        }
      } else {
        const removed = finalPos < -16 || finalPos > max + 16;
        moveGuide(
          axis,
          idx,
          finalPos,
          removed
            ? axis === 'x'
              ? uiText('Remove vertical guide')
              : uiText('Remove horizontal guide')
            : uiText('Guides'),
        );
        if (removed) {
          announce(axis === 'x' ? uiText('Vertical guide removed') : uiText('Horizontal guide removed'));
        }
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <>
      {/* Top horizontal ruler */}
      <div
        data-slide-ruler="x"
        aria-label={uiText('Rulers')}
        onPointerDown={(e) => startDrag('y', null, e)}
        style={{
          position: 'absolute',
          left: 0,
          top: -RULER_THICKNESS - 2,
          width,
          height: RULER_THICKNESS,
        }}
        className="select-none overflow-hidden rounded-t bg-chrome/90 text-[10px] text-chrome-muted shadow-chrome cursor-row-resize"
      >
        {xTicks.map((x) => (
          <div key={x} style={{ position: 'absolute', left: x * scale, top: 0, bottom: 0 }} className="border-l border-chrome-sep pl-0.5 leading-5 tabular-nums">
            {rulerLabel(x, SLIDE_WIDTH, guides.zero)}
          </div>
        ))}
      </div>

      {/* Left vertical ruler */}
      <div
        data-slide-ruler="y"
        aria-label={uiText('Rulers')}
        onPointerDown={(e) => startDrag('x', null, e)}
        style={{
          position: 'absolute',
          left: -RULER_THICKNESS - 2,
          top: 0,
          width: RULER_THICKNESS,
          height,
        }}
        className="select-none overflow-hidden rounded-l bg-chrome/90 text-[10px] text-chrome-muted shadow-chrome cursor-col-resize"
      >
        {yTicks.map((y) => (
          <div
            key={y}
            style={{ position: 'absolute', top: y * scale, left: 0, right: 0 }}
            className="border-t border-chrome-sep pt-0.5 text-center leading-none tabular-nums"
          >
            {rulerLabel(y, SLIDE_HEIGHT, guides.zero)}
          </div>
        ))}
      </div>

      {/* Rendered vertical guides */}
      {guides.x.map((pos, idx) => {
        const active = dragging?.axis === 'x' && dragging.idx === idx;
        const shown = active ? dragging.pos : pos;
        return (
          <div
            key={`gx-${idx}`}
            data-slide-guide="x"
            onPointerDown={(e) => startDrag('x', idx, e)}
            style={{
              position: 'absolute',
              left: shown * scale - 2,
              top: 0,
              bottom: 0,
              width: 5,
              zIndex: 20,
            }}
            className="group cursor-col-resize"
          >
            <div className="mx-auto h-full w-px bg-sky-500/80 group-hover:bg-sky-500" />
          </div>
        );
      })}

      {/* Rendered horizontal guides */}
      {guides.y.map((pos, idx) => {
        const active = dragging?.axis === 'y' && dragging.idx === idx;
        const shown = active ? dragging.pos : pos;
        return (
          <div
            key={`gy-${idx}`}
            data-slide-guide="y"
            onPointerDown={(e) => startDrag('y', idx, e)}
            style={{
              position: 'absolute',
              top: shown * scale - 2,
              left: 0,
              right: 0,
              height: 5,
              zIndex: 20,
            }}
            className="group cursor-row-resize"
          >
            <div className="my-auto w-full h-px bg-sky-500/80 group-hover:bg-sky-500" />
          </div>
        );
      })}

      {/* Live drag preview for a newly dragged guide */}
      {dragging && dragging.idx === null ? (
        <div
          style={
            dragging.axis === 'x'
              ? { position: 'absolute', left: dragging.pos * scale, top: 0, bottom: 0, width: 1, zIndex: 25 }
              : { position: 'absolute', top: dragging.pos * scale, left: 0, right: 0, height: 1, zIndex: 25 }
          }
          className="pointer-events-none bg-sky-500"
        />
      ) : null}
    </>
  );
}
