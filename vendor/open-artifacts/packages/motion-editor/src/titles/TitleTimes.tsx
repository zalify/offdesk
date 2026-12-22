import type { ReactElement } from 'react';
import { Button, NumberInput, cn } from '@openartifactsai/ui';
import { moveTitleTime, roundTitleTenths, titleRunBounds, titleSpan, titleStackId, type HandTitle, type TitleEdge, type TitlePart, type TitleTimes as Times } from '@openartifactsai/motion-core';
import { seekTo } from '../engine/actions.ts';
import { setTitle, settleTitle } from './actions.ts';
import * as words from './words.ts';
import { RowSteps } from '../laid/RowSteps.tsx';
import { useTimelineSeams } from '../timeline/lanes.ts';

/** Moves a title's times and, when it lands on another scene, the playhead to it. */
function moveTitleTo(title: HandTitle, moved: Times | null, parts: readonly TitlePart[], seeks: boolean): void {
  if (moved === null) return;
  setTitle(title.id, { scene: moved.scene, from: moved.from ?? null, to: moved.to ?? null });
  if (!seeks || moved.scene === title.scene) return;
  const span = titleSpan(moved, parts);
  if (span !== null) seekTo(span.at);
}

function TimeField({ label, value, min, max, off, onValue }: { label: string; value: number; min: number; max: number; off: boolean; onValue: (seconds: number) => void }): ReactElement {
  return (
    <label className={cn('flex items-center justify-between gap-2 text-xs text-chrome-muted', off && 'opacity-50')}>
      <span>{label}</span>
      <span className={cn('w-24', off && 'pointer-events-none')}>
        <NumberInput
          aria-label={label}
          unit="s"
          step={0.1}
          min={min}
          max={max}
          value={value}
          onChange={(next) => {
            if (next !== null && !off) onValue(next);
          }}
          onCommit={(next) => {
            if (next !== null && !off) onValue(next);
            settleTitle();
          }}
        />
      </span>
    </label>
  );
}

/**
 * When the picked title shows, on the played clock: Starts at and Ends at (within its run of the scene), and moves
 * to the playhead or to the scene before or after.
 */
export function TitleTimes({ title, parts, locked, at }: { title: HandTitle; parts: readonly TitlePart[]; locked: boolean; at: number }): ReactElement | null {
  const onRows = useTimelineSeams((s) => s.rowTitles !== null);
  const span = titleSpan(title, parts);
  if (span === null) return null;
  const bounds = titleRunBounds(parts, span.part);
  const edge = (which: TitleEdge, seconds: number): void => {
    const moved = moveTitleTime(title, parts, which, seconds - (which === 'start' ? span.at : span.end));
    if (moved !== null) setTitle(title.id, { scene: moved.scene, from: moved.from ?? null, to: moved.to ?? null }, undefined, true);
  };
  const before = bounds.before < 0 ? undefined : parts[titleRunBounds(parts, bounds.before).before + 1];
  const after = parts[bounds.after];
  const move = (to: number | undefined): void => {
    if (locked || to === undefined) return;
    moveTitleTo(title, moveTitleTime(title, parts, 'body', to - span.at), parts, true);
  };
  const moveButton = (label: string, data: string, to: number | undefined): ReactElement => (
    <Button
      size="sm"
      variant="ghost"
      {...{ [data]: '' }}
      aria-disabled={locked || to === undefined || undefined}
      className={cn((locked || to === undefined) && '*:opacity-40')}
      onClick={() => move(to)}
    >
      <span>{label}</span>
    </Button>
  );
  return (
    <div className="flex flex-col gap-1.5" data-title-times="">
      <TimeField label={words.STARTS_AT} value={roundTitleTenths(span.at)} min={roundTitleTenths(bounds.lo)} max={roundTitleTenths(span.end)} off={locked} onValue={(seconds) => edge('start', seconds)} />
      <TimeField label={words.ENDS_AT} value={roundTitleTenths(span.end)} min={roundTitleTenths(span.at)} max={roundTitleTenths(bounds.hi)} off={locked} onValue={(seconds) => edge('end', seconds)} />
      <div className="flex flex-wrap gap-1">
        {moveButton(words.MOVE_TO_PLAYHEAD, 'data-title-to-playhead', at)}
        {moveButton(words.MOVE_TO_SCENE_BEFORE, 'data-title-to-before', before?.p0)}
        {moveButton(words.MOVE_TO_SCENE_AFTER, 'data-title-to-after', after?.p0)}
        {onRows ? <RowSteps of={titleStackId(title.id)} off={locked} variant="ghost" /> : null}
      </div>
    </div>
  );
}
