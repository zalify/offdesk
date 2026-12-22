import { videoFlags } from '../host/flags.ts';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import { cn } from '@openartifactsai/ui';
import { TIMELINE_SETTINGS } from '@openartifactsai/motion-core';
import type { SceneState } from '@openartifactsai/motion-stage';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { coverTimes, stillFitsFilm } from '../engine/still-revisions.ts';
import { useTimelineSeams, type LaneContext } from './lanes.ts';
import { Folds } from '../recut/Folds.tsx';
import { SceneMenu } from './SceneMenu.tsx';
import { CARD_GAP_PX, CARD_HEIGHT, CARD_STILL_PX, cardForm, cardNameRoom, cardStillWidth, cardWidth, type CardForm } from './card-form.ts';
import { cancelSceneDrag, draggableScene, sceneDragHandlers, useSceneDrag } from './SceneDrag.ts';
import { formatSceneSeconds, spanAt, startsAfterMove, thumbnailTimes, type PartSpan } from './timeline-math.ts';
import { CARD_NAME_PX, useShownStripHeight } from './strip-height.ts';
import { useFilmStrip } from './strip-fit.ts';
import { setFocusedSceneCard, useSceneStripFocus } from './scene-focus.ts';
import { WorkingCursor } from './WorkingCursor.tsx';
import { addingCardSpot } from './adding-card.ts';
import { useAddingCard } from './adding-store.ts';
import { sceneOfPart, useChangedScenes } from './changed-scenes.ts';
import { pickedPartIndex } from './pick-rules.ts';
import { useScenePick } from './scene-pick.ts';
import { NAME_AND_LENGTH_PX, NAME_MIN_PX, lengthSuffix, makingSceneIndex, nameRoom, plateLeft, sceneCardLabel, sceneStatusText, showsSceneName } from './scene-names.ts';
import { isBlankStill, useCardRevision, useCoverStill, useStill } from './use-still.ts';
import * as words from './words.ts';
import { filmWash, washStyle, type FilmWash } from '../blank/wash.ts';

/** How long a scene's first stills take to come in over its wash. */
const ARRIVE_MS = 700;

/** The film's wash, as of its last load. */
function useFilmWash(): FilmWash {
  const film = useFilm((s) => s.film);
  return useMemo(() => (film === null ? { colors: null, todo: [], videos: [] } : filmWash(film)), [film]);
}

/** True for a moment after a card of scene `key` stops waiting for its code, while its first stills come in. */
function useArriving(waiting: boolean, key: string | null): boolean {
  const [seen, setSeen] = useState({ waiting, key, arriving: false });
  const same = seen.waiting === waiting && seen.key === key;
  const arriving = same ? seen.arriving : seen.waiting && !waiting && seen.key === key;
  if (!same) setSeen({ waiting, key, arriving });
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => setSeen((now) => ({ ...now, arriving: false })), ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [arriving]);
  return arriving;
}

/** Minimum card width for showing its menu. */
const MENU_PX = 48;
/** The gap after each card of the filmstrip. */
const FILM_GAP_PX = 2;

/** A card's layout: a small card's form, or the filmstrip's pictures over the name. */
type CardLayout = CardForm | 'film';

export { focusedSceneCard, useSceneStripFocus, type FocusedSceneCard } from './scene-focus.ts';

/**
 * The scene cards along the timeline: a small picture, the name, the length, and the scene's menu (`card-form.ts`), or
 * the filmstrip, whose pictures are as tall as the timeline's height handle sets. Each card is a tab stop
 * (`[data-scene-button]`); Enter opens its menu. Pictures are drawn only for the part of the strip in view and a
 * screen's width either side of it. The timeline under the cards takes presses and the pointer's moment.
 */
export function SceneStrip({ context }: { context: LaneContext }): ReactElement | null {
  const reports = useFilm((s) => s.meta?.scenes ?? null);
  const filmWidth = useFilm((s) => s.meta?.width ?? 1920);
  const filmHeight = useFilm((s) => s.meta?.height ?? 1080);
  const sceneEdge = useTimelineSeams((s) => s.sceneEdge);
  const sceneEnds = useTimelineSeams((s) => s.sceneEnds);
  const filmMode = useFilmStrip();
  const stripHeight = useShownStripHeight();
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const changedScenes = useChangedScenes((s) => s.marked);
  const working = useWorking((s) => s.activity === 'working');
  const agent = useWorking((s) => s.name);
  const at = usePlayback((s) => spanAt(context.spans, s.time)?.index ?? -1);
  const pick = useScenePick((s) => s.picked);
  const picked = pickedPartIndex(pick, parts ?? [], at);
  const writable = useWorking(editingShown);
  const drag = useSceneDrag((s) => s.drag);
  const addingCard = useAddingCard((s) => s.card);
  useEffect(() => {
    if (drag === null) return;
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelSceneDrag();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [drag]);
  if (context.spans.length === 0) return null;
  const states = context.spans.map((span) => (span.key === null ? null : (reports?.find((report) => report.id === span.key)?.state ?? null)));
  const making = makingSceneIndex(states, working);
  const isChanged = (index: number): boolean => {
    const scene = sceneOfPart(parts?.[index]);
    return scene !== null && changedScenes.has(scene);
  };
  const seen = { from: context.offset * context.pxPerSecond, to: (context.offset + context.seen) * context.pxPerSecond };
  const near = { from: context.offset - context.seen, to: context.offset + 2 * context.seen };
  const moving = drag?.moving === true && context.spans[drag.from]?.key === drag.key ? drag : null;
  const starts = moving === null ? null : startsAfterMove(context.spans, moving.from, moving.to);
  const lineAt = moving === null || starts === null || moving.ownRow ? null : (starts[moving.from] ?? null);
  const ownRowCard = moving?.ownRow === true ? context.spans[moving.from] : undefined;
  const adding = addingCard === null ? null : addingCardSpot(context.spans, addingCard.after, addingCard.seconds, context.pxPerSecond);
  // In film mode each still is `stripPx` wide (the stills fill the card between them); a small card's keeps the film's shape.
  const thumbWidth = filmMode ? TIMELINE_SETTINGS.stripPx : cardStillWidth(filmWidth / Math.max(1, filmHeight));
  const isLast = (span: PartSpan): boolean => span.index === context.spans.length - 1;
  const layout: CardLayout = filmMode ? 'film' : cardForm(context.spans.map((span) => cardWidth(span.width, isLast(span))), thumbWidth);
  const gap = filmMode ? FILM_GAP_PX : CARD_GAP_PX;
  return (
    <div
      role="list"
      aria-label={words.SCENES}
      className="relative"
      data-card-form={layout}
      style={{ height: layout === 'film' ? stripHeight + CARD_NAME_PX : CARD_HEIGHT[layout] }}
    >
      {context.spans.map((span) => {
        const state = states[span.index] ?? null;
        const lifted = moving?.from === span.index;
        const shift =
          starts === null
            ? adding !== null && span.index >= adding.from
              ? adding.width
              : 0
            : lifted
              ? (moving?.dx ?? 0)
              : ((starts[span.index] ?? span.start) - span.start) * context.pxPerSecond;
        const drags = draggableScene(span, writable);
        return (
          <div
            key={`${span.index}:${span.key ?? ''}`}
            role="listitem"
            className={cn(
              'absolute top-0 bottom-0',
              drags && (lifted ? 'z-20 cursor-grabbing' : 'cursor-grab'),
              starts !== null && !lifted && 'transition-transform duration-150',
            )}
            style={{
              left: span.left,
              width: span.width,
              paddingRight: isLast(span) ? 0 : gap,
              ...(starts === null ? (shift === 0 ? {} : { transform: `translateX(${shift}px)` }) : { transform: lifted ? `translate(${shift}px, -4px)` : `translateX(${shift}px)` }),
            }}
            data-scene-drag={drags ? (span.key ?? undefined) : undefined}
            data-lifted={lifted || undefined}
            {...(drags ? sceneDragHandlers(span, context) : {})}
          >
            {lifted ? <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-10 rounded-[10px] shadow-lg ring-2 ring-chrome-accent" style={{ right: isLast(span) ? 0 : gap }} /> : null}
            <SceneCard
              span={span}
              before={context.spans[span.index - 1]?.key ?? null}
              count={context.spans.length}
              state={state}
              layout={layout}
              width={Math.max(0, span.width - (isLast(span) ? 0 : gap))}
              thumbWidth={thumbWidth}
              pictures={filmMode ? stripHeight : 0}
              now={at === span.index}
              picked={picked === span.index}
              making={making === span.index}
              agent={agent}
              byHand={parts?.[span.index]?.retimed === true}
              changed={isChanged(span.index)}
              lifted={lifted}
              nearFrom={near.from}
              nearTo={near.to}
              seenFrom={seen.from}
              seenTo={seen.to}
            />
            {sceneEnds !== null ? sceneEnds(span, context, sceneEdge?.(span, context) ?? null) : (sceneEdge?.(span, context) ?? null)}
          </div>
        );
      })}
      {adding !== null && addingCard !== null ? <AddingSceneCard left={adding.left} width={adding.width} name={addingCard.name} progress={addingCard.progress} /> : null}
      <Folds context={context} />
      {videoFlags().workingCursor ? <WorkingCursor spans={context.spans} making={making} working={working} name={agent} seenFrom={seen.from} seenTo={seen.to} /> : null}
      {ownRowCard !== undefined ? (
        <span
          aria-hidden="true"
          data-own-row-tip=""
          className="pointer-events-none absolute top-full z-30 mt-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-chrome-fg/90 px-1.5 py-0.5 text-xs text-chrome-bg"
          style={{ left: ownRowCard.left + ownRowCard.width / 2 + (moving?.dx ?? 0) }}
        >
          {words.OWN_ROW}
        </span>
      ) : null}
      {lineAt !== null ? (
        <span aria-hidden="true" data-move-line="" className="pointer-events-none absolute -top-1 -bottom-1 z-30 -ml-px w-0.5 rounded-full bg-chrome-accent" style={{ left: lineAt * context.pxPerSecond }} />
      ) : null}
    </div>
  );
}

/** Stands in the strip for the video being made into a scene, filling as it is made. */
function AddingSceneCard({ left, width, name, progress }: { left: number; width: number; name: string; progress: number }): ReactElement {
  return (
    <div role="listitem" aria-hidden="true" className="absolute top-0 bottom-0" style={{ left, width, paddingRight: CARD_GAP_PX }} data-adding-scene="">
      <div className="relative h-full overflow-hidden rounded-[10px] bg-chrome-hover ring-1 ring-chrome-line ring-inset">
        <div className="absolute inset-y-0 left-0 bg-chrome-accent/25 transition-[width]" style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }} />
        <span className="absolute bottom-0.5 left-1.5 right-1.5 truncate text-[11px] text-chrome-muted">{name}</span>
      </div>
    </div>
  );
}

const SceneCard = memo(function SceneCard({
  span,
  before,
  count,
  state,
  layout,
  width,
  thumbWidth,
  pictures,
  now,
  picked,
  making,
  agent,
  byHand,
  changed,
  lifted,
  nearFrom,
  nearTo,
  seenFrom,
  seenTo,
}: {
  span: PartSpan;
  /** The scene before it, whose transition can draw into this one. */
  before: string | null;
  count: number;
  state: SceneState | null;
  layout: CardLayout;
  /** The card's own width: its scene's, less the gap after it. */
  width: number;
  thumbWidth: number;
  /** How tall the filmstrip's pictures are. */
  pictures: number;
  /** The playhead is in this scene. */
  now: boolean;
  /** The scene is picked, with the playhead in it. */
  picked: boolean;
  /** The agent is making this scene. */
  making: boolean;
  agent: string;
  /** Its length was set by hand. */
  byHand: boolean;
  /** The agent changed it while the person was away, and they have not looked at it since. */
  changed: boolean;
  lifted: boolean;
  /** Stills are drawn for moments from `nearFrom` to `nearTo` (seconds). */
  nearFrom: number;
  nearTo: number;
  /** The part of the strip in view, in strip pixels. */
  seenFrom: number;
  seenTo: number;
}): ReactElement {
  const missing = state === 'todo' || state === 'failed';
  const arriving = useArriving(missing, span.key);
  const film = layout === 'film';
  const menu = span.width > MENU_PX;
  const name = sceneNameOf(span);
  const [menuOpen, setMenuOpen] = useState(false);
  // A small card always names its scene; the filmstrip's pictures mostly speak for themselves.
  const room = film ? nameRoom(span.width, menu) : cardNameRoom(width, thumbWidth, layout);
  const named = film ? showsSceneName({ picked: picked || menuOpen, making, still: !missing, room }) : room >= NAME_MIN_PX;
  const timed = layout === 'beside' || room >= NAME_AND_LENGTH_PX;
  const [plate, setPlate] = useState(false);
  const nameRef = useRef<HTMLSpanElement | null>(null);
  const nameCut = (): boolean => !named || (nameRef.current !== null && nameRef.current.scrollWidth > nameRef.current.clientWidth + 0.5);
  useEffect(() => {
    if (!plate) return;
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setPlate(false);
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') == null) event.preventDefault();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [plate]);
  useEffect(() => {
    if (lifted) setPlate(false);
  }, [lifted]);
  // A key moving the playhead into a scene whose name is cut shows its name, while the playhead stays in it.
  const keyed = useUi((s) => s.playheadKeys && s.hoverTime === null);
  const holdsPlayhead = usePlayback((s) => !s.playing && s.time >= span.start && s.time < span.start + span.dur);
  const keyedOpen = keyed && holdsPlayhead && !lifted && nameCut();
  const focused = (event: FocusEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    setFocusedSceneCard({ index: span.index, key: span.key });
    if (event.currentTarget.matches(':focus-visible') && nameCut()) setPlate(true);
  };
  const blurred = (event: FocusEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (useSceneStripFocus.getState().card?.index === span.index) setFocusedSceneCard(null);
    setPlate(false);
  };
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    if ((event.key === 'Enter' || event.key === ' ') && menu) {
      event.preventDefault();
      setPlate(false);
      setMenuOpen(true);
    }
  };
  return (
    <>
      <div
        className={cn(
          'group/card relative flex h-full overflow-hidden border bg-chrome outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent',
          film ? 'flex-col rounded-md' : 'rounded-[10px]',
          layout === 'beside' && 'items-center gap-2 px-2',
          layout === 'under' && 'flex-col justify-center gap-0.5 px-2',
          layout === 'names' && 'items-center px-2',
          edgeClass(film, picked || menuOpen, now),
        )}
        data-now={now || undefined}
        data-picked={picked || menuOpen || undefined}
        data-scene-state={state ?? undefined}
        data-scene-button={span.index}
        data-scene-key={span.key ?? undefined}
        role="button"
        tabIndex={0}
        aria-haspopup={menu ? 'menu' : undefined}
        aria-label={sceneCardLabel({ label: span.label, index: span.index, count, seconds: span.dur, byHand, changed })}
        aria-description={sceneStatusText(state, making, agent) ?? undefined}
        onFocus={focused}
        onBlur={blurred}
        onKeyDown={keys}
      >
        {film ? (
          <div className="flex shrink-0 overflow-hidden bg-[var(--vid-track)]" style={{ height: pictures }} data-filmstrip="">
            {missing ? <MissingScene state={state} span={span} making={making} /> : <Stills span={span} before={before} thumbWidth={thumbWidth} nearFrom={nearFrom} nearTo={nearTo} />}
            {arriving ? <SceneWash span={span} state={null} arriving /> : null}
          </div>
        ) : layout !== 'names' ? (
          <div
            aria-hidden="true"
            data-scene-still=""
            className="relative flex shrink-0 overflow-hidden rounded-[4px] bg-[var(--vid-track)] after:pointer-events-none after:absolute after:inset-0 after:rounded-[4px] after:shadow-[inset_0_0_0_1px_var(--vid-line)]"
            style={{ width: thumbWidth, height: CARD_STILL_PX }}
          >
            {missing ? (
              <SceneWash span={span} state={making ? 'making' : state} arriving={false} />
            ) : (
              <CardStill span={span} before={before} width={thumbWidth} nearFrom={nearFrom} nearTo={nearTo} />
            )}
            {arriving ? <SceneWash span={span} state={null} arriving /> : null}
          </div>
        ) : null}
        {film ? (
          <div className="flex min-w-0 flex-1 items-center gap-1 px-1.5 text-[11px] leading-none">
            {changed ? <ChangedDot /> : null}
            {named ? (
              <span className="flex min-w-0 items-center" data-scene-name="">
                <span ref={nameRef} className="min-w-0 truncate">
                  {name}
                </span>
                <span className={cn('shrink-0 tabular-nums', byHand ? 'text-chrome-accent italic' : 'text-chrome-muted')} data-length-by-hand={byHand || undefined}>
                  {lengthSuffix(span.dur)}
                </span>
              </span>
            ) : null}
            <span className="flex-1" />
            {menu ? <SceneMenu span={span} count={count} open={menuOpen} onOpenChange={setMenuOpen} /> : null}
          </div>
        ) : (
          <>
            <div className={cn('flex min-w-0 gap-1', layout === 'beside' ? 'flex-1' : 'max-w-full items-center', layout === 'names' && 'w-full')}>
              {changed ? <ChangedDot className={layout === 'beside' ? 'mt-1.5' : ''} /> : null}
              {named ? (
                <span
                  className={cn('flex min-w-0', layout === 'beside' ? 'flex-col text-[13px]' : 'text-xs leading-4')}
                  data-scene-name=""
                >
                  <span ref={nameRef} className={cn('min-w-0 truncate', layout === 'beside' && 'leading-[18px] font-medium')}>
                    {name}
                  </span>
                  {timed ? (
                    <span
                      className={cn('shrink-0 truncate tabular-nums', layout === 'beside' && 'leading-4', byHand ? 'text-chrome-accent italic' : 'text-chrome-muted')}
                      data-length-by-hand={byHand || undefined}
                    >
                      {state === 'failed' && layout === 'beside' ? words.FAILED : layout === 'beside' ? formatSceneSeconds(span.dur) : lengthSuffix(span.dur)}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
            {menu ? (
              <span
                className={cn(
                  'absolute top-1 right-1 z-[1] rounded bg-chrome opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100',
                  menuOpen && 'opacity-100',
                )}
              >
                <SceneMenu span={span} count={count} open={menuOpen} onOpenChange={setMenuOpen} />
              </span>
            ) : null}
          </>
        )}
      </div>
      {plate || keyedOpen ? <NamePlate span={span} byHand={byHand} seenFrom={seenFrom} seenTo={seenTo} /> : null}
    </>
  );
});

/** A card's outline: dark at the playhead and darker once its scene is picked; on the filmstrip, only the picked one's. */
const edgeClass = (film: boolean, picked: boolean, now: boolean): string => {
  if (film) return picked ? 'border-chrome-accent' : 'border-chrome-line';
  return picked ? 'border-chrome-fg/85' : now ? 'border-chrome-fg/60' : 'border-chrome-line';
};

const sceneNameOf = (span: PartSpan): string => words.sceneName(span.label, span.index);

/** A card's name and length over it, for a card too narrow to show them; kept within the part of the strip in view. */
function NamePlate({ span, byHand, seenFrom, seenTo }: { span: PartSpan; byHand: boolean; seenFrom: number; seenTo: number }): ReactElement {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    setWidth(ref.current?.offsetWidth ?? 0);
  }, [span.label, span.dur]);
  const left = plateLeft({ left: span.left, width: span.width }, width, { from: seenFrom, to: seenTo }) - span.left;
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-scene-plate=""
      className={cn('pointer-events-none absolute bottom-full z-30 mb-1 whitespace-nowrap rounded-md bg-chrome px-1.5 py-0.5 text-[11px] shadow-chrome', width === 0 && 'invisible')}
      style={{ left }}
    >
      {words.sceneName(span.label, span.index)}
      <span className={byHand ? 'text-chrome-accent italic' : 'text-chrome-muted'}>{lengthSuffix(span.dur)}</span>
    </span>
  );
}

/**
 * A card with nothing drawn yet: washed in the film's colours, faintly and outlined in dashes while its scene is not
 * written; a scene that failed says so.
 */
function MissingScene({ state, span, making }: { state: SceneState | null; span: PartSpan; making: boolean }): ReactElement {
  if (state === 'failed') return <span className="m-auto truncate px-1 text-[11px] text-chrome-muted">{words.FAILED}</span>;
  return <SceneWash span={span} state={making ? 'making' : state} arriving={false} />;
}

/** The palette wash of a card; `arriving`: fading off the card's first stills. */
function SceneWash({ span, state, arriving }: { span: PartSpan; state: SceneState | 'making' | null; arriving: boolean }): ReactElement {
  const wash = useFilmWash();
  const todo = state !== 'making' && span.key !== null && wash.todo.includes(span.key);
  const colors = span.key !== null && wash.videos.includes(span.key) ? null : wash.colors;
  return (
    <span
      aria-hidden="true"
      data-scene-wash={todo ? 'todo' : (state ?? 'waiting')}
      data-arriving={arriving ? '' : undefined}
      className={`relative block h-full w-full overflow-hidden ${todo ? 'outline-1 -outline-offset-1 outline-dashed outline-chrome-muted' : ''} ${arriving ? 'pointer-events-none absolute inset-0 animate-[scene-arrive_0.7s_ease-out_forwards] motion-reduce:hidden' : ''}`}
    >
      <span className={`absolute -inset-x-[20%] -inset-y-[40%] block transition-opacity duration-300 ${todo ? 'opacity-[0.12]' : ''}`} style={washStyle(colors, span.index)} />
    </span>
  );
}

/**
 * The filmstrip card's stills, which share the card's whole width with no gap at the end. Only moments
 * between `nearFrom` and `nearTo` are drawn. A still that is one flat colour gives way to the card's cover: the first
 * moment of the scene, middle first, that is not.
 */
function Stills({ span, before, thumbWidth, nearFrom, nearTo }: { span: PartSpan; before: string | null; thumbWidth: number; nearFrom: number; nearTo: number }): ReactElement {
  const times = thumbnailTimes(span, thumbWidth);
  const revision = useCardRevision({ key: span.key, before, start: span.start, dur: span.dur });
  const [blank, setBlank] = useState(false);
  const cover = useCoverStill(coverTimes(span), thumbWidth, revision, blank);
  useEffect(() => setBlank(false), [revision]);
  return (
    <>
      {times.map((t) => (
        <Still key={t} t={t >= nearFrom && t <= nearTo ? t : null} width={thumbWidth} revision={revision} cover={cover} onBlank={() => setBlank(true)} />
      ))}
    </>
  );
}

/** A small card's one picture: the middle of its scene, or its cover when that is one flat colour. Asked for at twice its size. */
function CardStill({ span, before, width, nearFrom, nearTo }: { span: PartSpan; before: string | null; width: number; nearFrom: number; nearTo: number }): ReactElement {
  const revision = useCardRevision({ key: span.key, before, start: span.start, dur: span.dur });
  const [blank, setBlank] = useState(false);
  const cover = useCoverStill(coverTimes(span), 2 * width, revision, blank);
  useEffect(() => setBlank(false), [revision]);
  const near = span.start + span.dur >= nearFrom && span.start <= nearTo;
  return <Still t={near ? span.start + span.dur / 2 : null} width={2 * width} revision={revision} cover={cover} onBlank={() => setBlank(true)} />;
}

function Still({ t, width, revision, cover, onBlank }: { t: number | null; width: number; revision: string | undefined; cover: string | null; onBlank: () => void }): ReactElement {
  const own = useStill(t, width, revision);
  const filmWidth = useFilm((s) => s.meta?.width ?? 1920);
  const filmHeight = useFilm((s) => s.meta?.height ?? 1080);
  const [misfit, setMisfit] = useState<string | null>(null);
  const blank = isBlankStill(own);
  useEffect(() => {
    if (blank) onBlank();
  }, [blank, onBlank]);
  const url = blank ? cover : own;
  return (
    <span className="block h-full min-w-0 flex-1" data-still={url === null ? undefined : blank ? 'cover' : 'picture'}>
      {url === null || misfit === url ? null : (
        <img
          src={url}
          alt=""
          draggable={false}
          className="block h-full w-full object-cover"
          onLoad={(event) => {
            const image = event.currentTarget;
            const sized = image.naturalWidth > 0 && image.naturalHeight > 0;
            if (sized && !stillFitsFilm(image.naturalWidth, image.naturalHeight, filmWidth, filmHeight)) setMisfit(url);
          }}
        />
      )}
    </span>
  );
}

/** The mark on a scene the agent changed while the person was away. */
function ChangedDot({ className = '' }: { className?: string }): ReactElement {
  return <span aria-hidden="true" data-changed-dot="" className={cn('pointer-events-none size-1.5 shrink-0 rounded-full bg-warning', className)} />;
}
