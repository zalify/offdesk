import { uiText } from '../i18n/labels.ts';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { hiddenScenesNow, showScene } from './actions.ts';
import { partTrim, trimPart, isDrawnPart } from './trims.ts';
import { hiddenFolds } from './folds.ts';
import { EyeOff, X } from 'lucide-react';
import { Button, Popover, cn } from '@openartifactsai/ui';
import { clipTrimRange } from '@openartifactsai/motion-core';
import { trimScene } from '../clips/edits.ts';
import { sceneClip, useClipLengths, useFilmDocuments } from '../clips/scene-clip.ts';
import { useFilm } from '../stores/film.ts';
import { agentName, editingShown, useWorking } from '../stores/working.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import { focusSceneCard } from '../timeline/move-scene.ts';
import { foldLength, spreadFoldTabs, stackFolds, trimFolds, type Fold, type FoldClip } from './folds.ts';
import * as words from './words.ts';

const TAB_PX = 44;
const NARROW_TAB_PX = 24;
/** Tabs narrow once another place's folds are closer than this, per tab. */
const CROWD_PX = 50;
const GAP_PX = 2;
const TAB_HEIGHT = 15;
/** The room the tabs take above the strip, and how far above its bottom a tab sits. */
const ROOM_PX = 22;
const TAB_LIFT_PX = 3;

/** The video scenes' clips on the strip, with how far each may grow. */
function useFoldClips(): FoldClip[] {
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const documents = useFilmDocuments();
  const clips = useMemo(
    () =>
      (parts ?? []).flatMap((part, index) => {
        const clip = part.key === null ? null : sceneClip(part.key, documents);
        return clip === null || part.key === null ? [] : [{ part, index, clip, scene: part.key }];
      }),
    [parts, documents],
  );
  const lengths = useClipLengths(clips.map((each) => each.clip.ref));
  return useMemo(
    () =>
      clips.flatMap(({ part, index, clip, scene }) => {
        const length = lengths[clip.ref] ?? null;
        const range = clipTrimRange(clip.texts, clip.form, length);
        if (range === null) return [];
        return [
          {
            scene,
            index,
            video: clip.ref,
            from: range.start,
            to: range.end,
            length,
            startMin: range.startMin,
            endMax: range.endMax,
            at: part.playStart,
            end: part.playStart + part.playDur,
          },
        ];
      }),
    [clips, lengths],
  );
}

function useAllFolds(): Fold[] {
  const clips = useFoldClips();
  const parts = useFilm((state) => state.clock?.parts);
  const record = useFilm((state) => state.records.recut);
  return useMemo(() => {
    if (!parts || !record) return trimFolds(clips);
    const extra = parts.flatMap((p, index): Fold[] => {
      if (!p.key || p.whole === undefined || !isDrawnPart(index)) return [];
      const span = partTrim(index);
      if (!span) return [];
      const { from, to, whole, limits } = span;
      return trimFolds([
        {
          scene: p.key,
          index,
          video: '',
          from,
          to,
          length: whole,
          startMin: limits.start[0],
          endMax: limits.end[1],
          at: p.playStart,
          end: p.playStart + p.playDur,
        },
      ]).map((fold) => ({ ...fold, drawn: true }));
    });
    return [...trimFolds(clips), ...extra, ...hiddenFolds(parts, hiddenScenesNow())];
  }, [parts, record, clips]);
}

/** The room (px) the timeline leaves above the cards for fold tabs: none while there are no folds. */
export const useFoldRoom = (): number => (useAllFolds().length > 0 ? ROOM_PX : 0);

/**
 * Where a video scene leaves out footage at its start or end: a small tab in the room above the strip, with a line
 * down the strip at the cut, which opens a card saying how much and puts it back. Tabs narrow when folds crowd; once a
 * fold goes with focus on it, focus goes to its scene. Drawn in the strip: from the room's top to the strip's bottom.
 */
export function Folds({ context }: { context: LaneContext }): ReactElement | null {
  const folds = useAllFolds();
  const working = useWorking((s) => s.activity === 'working');
  const writable = useWorking(editingShown);
  const ready = useFilm((s) => s.stage === 'ready');
  const [open, setOpen] = useState<string | null>(null);
  const focused = useRef<{ id: string; index: number } | null>(null);
  const ids = folds.map((fold) => fold.id).join('\n');
  useEffect(() => {
    const was = focused.current;
    if (was === null || ids.split('\n').includes(was.id)) return;
    focused.current = null;
    if (open === was.id) setOpen(null);
    const active = document.activeElement;
    if (active === null || active === document.body) focusSceneCard(was.index);
  }, [ids, open]);
  if (folds.length === 0 || !(context.total > 0) || context.spans.length === 0) return null;
  const toPx = (at: number): number => at * context.pxPerSecond;
  const stacked = stackFolds(folds);
  const crowded = (item: (typeof stacked)[number]): boolean => {
    const gaps = stacked
      .filter((other) => Math.abs(other.fold.at - item.fold.at) > 1e-3)
      .map((other) => Math.abs(toPx(other.fold.at) - toPx(item.fold.at)));
    return Math.min(Number.POSITIVE_INFINITY, ...gaps) <= CROWD_PX * item.of;
  };
  const widths = stacked.map((item) => (crowded(item) ? NARROW_TAB_PX : TAB_PX));
  const xs = spreadFoldTabs(
    stacked.map((item, index) => {
      const width = widths[index] ?? TAB_PX;
      return {
        x: toPx(item.fold.at) - (item.of * (width + GAP_PX) - GAP_PX) / 2 + item.n * (width + GAP_PX),
        w: width,
      };
    }),
    context.width,
    GAP_PX,
  );
  const sceneName = (fold: Fold): string => fold.name ?? context.spans[fold.index]?.label ?? fold.scene;
  const label = (fold: Fold): string =>
    fold.kind === 'hidden'
      ? words.showNamed(sceneName(fold))
      : (fold.kind === 'start' ? words.foldStart : words.foldEnd)(foldLength(fold.secs), sceneName(fold));
  const why = (fold: Fold): string | null =>
    working
      ? words.foldAgentBusy(agentName())
      : !ready
        ? words.STILL_UPDATING
        : fold.kind !== 'hidden' && fold.back === null
          ? words.FOLD_TOO_LONG
          : null;
  const putBack = (fold: Fold): void => {
    if (why(fold) !== null) return;
    if (fold.kind === 'hidden') {
      showScene(fold.scene);
      setOpen(null);
      return;
    }
    if (!fold.back) return;
    const done = fold.drawn
      ? trimPart(fold.index, fold.back[0], fold.back[1])
      : trimScene(fold.scene, fold.back[0], fold.back[1], fold.index + 1);
    setOpen(null);
    if (done) setTimeout(() => focusSceneCard(fold.index), 0);
  };
  return (
    <div
      data-folds=""
      role="group"
      aria-label={uiText('What was cut')}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-20"
      style={{ top: -ROOM_PX }}
    >
      {stacked.map((item) => (
        <span
          key={`line:${item.fold.id}`}
          aria-hidden="true"
          className="absolute -ml-px w-[1.5px] bg-chrome-accent"
          style={{
            left: toPx(item.fold.at),
            top: ROOM_PX - TAB_LIFT_PX,
            bottom: 0,
          }}
        />
      ))}
      {stacked.map((item, index) => {
        const { fold } = item;
        const width = widths[index] ?? TAB_PX;
        const reason = why(fold);
        return (
          <Popover
            key={fold.id}
            side="top"
            open={open === fold.id}
            onOpenChange={(next) => setOpen(next ? fold.id : null)}
            className="w-72"
            trigger={
              <button
                type="button"
                data-fold={fold.kind}
                data-hidden-mark={fold.kind === 'hidden' ? fold.scene : undefined}
                data-fold-scene={fold.scene}
                data-narrow={width === NARROW_TAB_PX || undefined}
                aria-label={label(fold)}
                disabled={!writable}
                className={cn(
                  'pointer-events-auto absolute flex items-center justify-center gap-0.5 rounded-[5px] bg-chrome-accent/15 text-[11px] font-medium whitespace-nowrap tabular-nums text-chrome-accent outline-none hover:bg-chrome-accent hover:text-white focus-visible:ring-2 focus-visible:ring-chrome-accent disabled:opacity-50 forced-colors:border forced-colors:border-[ButtonText]',
                  open === fold.id && 'bg-chrome-accent text-white',
                )}
                style={{
                  left: xs[index] ?? 0,
                  width,
                  height: TAB_HEIGHT,
                  top: ROOM_PX - TAB_LIFT_PX - TAB_HEIGHT,
                }}
                onKeyDown={(event) => {
                  const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
                  if (!step && event.key !== 'Home' && event.key !== 'End') return;
                  event.preventDefault();
                  event.stopPropagation();
                  const buttons = event.currentTarget.closest('[data-folds]')?.querySelectorAll<HTMLButtonElement>('[data-fold]');
                  const to =
                    event.key === 'Home' ? 0 : event.key === 'End' ? stacked.length - 1 : (index + step + stacked.length) % stacked.length;
                  buttons?.[to]?.focus();
                }}
                onFocus={() => {
                  focused.current = { id: fold.id, index: fold.index };
                }}
              >
                {fold.kind === 'hidden' ? (
                  <EyeOff size={12} aria-hidden />
                ) : (
                  <svg width="9" height="7" viewBox="0 0 9 7" aria-hidden="true">
                    <path
                      d="M1 6 L2.75 1 L4.5 6 L6.25 1 L8 6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
                {fold.kind !== 'hidden' && width === TAB_PX ? <span aria-hidden="true">{foldLength(fold.secs)}</span> : null}
              </button>
            }
          >
            <div data-fold-card={fold.kind} className="grid gap-2">
              <header className="flex items-center justify-between">
                <b className="text-[13px]">{fold.kind === 'hidden' ? uiText('Hidden scene') : words.foldCut(foldLength(fold.secs))}</b>
                <button
                  type="button"
                  aria-label={words.CLOSE}
                  title={words.CLOSE}
                  className="grid size-6 place-items-center rounded text-chrome-muted hover:text-chrome-fg"
                  onClick={() => setOpen(null)}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </header>
              <p className="text-[12px] text-chrome-muted">
                {fold.kind === 'hidden' ? sceneName(fold) : (fold.kind === 'start' ? words.foldFromStart : words.foldFromEnd)(sceneName(fold))}
              </p>
              <Button
                size="sm"
                variant="primary"
                data-fold-back=""
                aria-disabled={reason !== null || undefined}
                aria-describedby={reason !== null ? `${fold.id}:why` : undefined}
                onClick={() => putBack(fold)}
              >
                {words.PUT_BACK}
              </Button>
              {reason !== null ? (
                <p id={`${fold.id}:why`} className="text-[12px] text-chrome-muted">
                  {reason}
                </p>
              ) : null}
            </div>
          </Popover>
        );
      })}
    </div>
  );
}
