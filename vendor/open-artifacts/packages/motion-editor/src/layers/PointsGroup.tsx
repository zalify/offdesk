/**
 * Points, for a picked shape whose outline can be pulled by hand: Edit points shows them on the picture, and the rows
 * pick an outline and a point and set where the point stands, in parts of the picture.
 */

import type { ReactElement } from 'react';
import { Button } from '@openartifactsai/ui';
import { FoldSection } from '../panels/FoldSection.tsx';
import { unfoldSection } from '../panels/folds.ts';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { useFilmSize } from '../player/StageView.tsx';
import { useStoryboard } from '../storyboard/board.ts';
import { NumberRow, onGroupKeyDown, useRetouchState } from './AppearanceGroup.tsx';
import { movePoint, pointOnFilm } from './points.ts';
import { pointsOn, pullsNow, resetPoints, rowEntryHasPoints, setPointsAt, takesPoints, writePulls } from './points-edit.ts';
import { useLayers } from './store.ts';
import * as words from './words.ts';

const choose = (value: number, count: number): number => Math.max(0, Math.min(count - 1, Math.round(value) - 1));

export function PointsGroup({ layer, pickedId }: { layer: LayerRow; pickedId: string }): ReactElement | null {
  useRetouchState();
  const film = useFilmSize();
  const on = pointsOn(layer, pickedId, useLayers((s) => s.points));
  const outlines = layer.look?.outlines ?? [];
  const outline = outlines[on?.shape ?? 0];
  if (outline === undefined) return null;
  const takes = takesPoints(layer);
  const pulls = pullsNow(layer, outline.key);
  const reset = rowEntryHasPoints(layer) ? () => void resetPoints(layer) : null;
  const toggle = (): void => {
    if (on !== null) setPointsAt(null);
    else {
      unfoldSection('points');
      useStoryboard.setState({ open: false, arriving: false });
      setPointsAt({ id: pickedId, shape: 0, at: 0 });
    }
    // The section is drawn anew open, so its button is found again.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-points-edit]')?.focus({ preventScroll: true }));
  };
  const axis = (at: number, which: 'x' | 'y', label: string): ReactElement => {
    const span = which === 'x' ? film.width : film.height;
    const stands = pointOnFilm(outline, pulls, at)[which];
    const now = Math.round((stands / span) * 1000) / 10;
    return (
      <NumberRow
        key={label}
        label={label}
        value={now}
        min={Math.min(now, -50)}
        max={Math.max(now, 150)}
        step={0.5}
        unit="%"
        slider={false}
        onLive={() => undefined}
        onCommit={(value) => {
          if (value === null || value === now || !takes) return;
          const by = (value / 100) * span - stands;
          writePulls(layer, outline.key, movePoint(outline, pulls, at, which === 'x' ? by : 0, which === 'y' ? by : 0));
        }}
        onReset={reset}
      />
    );
  };
  return (
    <div onKeyDown={onGroupKeyDown}>
      <FoldSection fold="points"
        key={on === null ? 'shut' : 'open'}
        title={words.POINTS}
        actions={
          <Button variant="ghost" size="sm" aria-pressed={on !== null} data-points-edit="" onClick={toggle}>
            {words.EDIT_POINTS}
          </Button>
        }
      >
        {on === null ? null : (
          <div className="flex flex-col gap-1.5 pb-1.5" aria-busy={takes ? undefined : true}>
            {outlines.length > 1 ? (
              <NumberRow
                label={words.SHAPE}
                value={on.shape + 1}
                min={1}
                max={outlines.length}
                step={1}
                slider={false}
                onLive={() => undefined}
                onCommit={(value) => value !== null && setPointsAt({ ...on, shape: choose(value, outlines.length), at: 0 })}
                onReset={null}
              />
            ) : null}
            <NumberRow
              label={words.POINT}
              value={on.at + 1}
              min={1}
              max={outline.pts.length}
              step={1}
              slider={false}
              onLive={() => undefined}
              onCommit={(value) => value !== null && setPointsAt({ ...on, at: choose(value, outline.pts.length) })}
              onReset={null}
            />
            {axis(on.at, 'x', words.POINT_X)}
            {axis(on.at, 'y', words.POINT_Y)}
          </div>
        )}
      </FoldSection>
    </div>
  );
}
