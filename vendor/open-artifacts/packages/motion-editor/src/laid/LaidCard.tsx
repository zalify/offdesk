/**
 * The card of the item picked: when it plays, where it sits, how it looks, which layer it is on; Delete. The same
 * fields show in the Properties panel.
 */

import { uiText } from '../i18n/labels.ts';
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { bendLine } from '@openartifactsai/motion-core';
import { Film, Trash2, X } from 'lucide-react';
import { Button, ColorPicker, IconButton, ScrubNumberField, Segmented, Tooltip, cn, type ColorSwatch } from '@openartifactsai/ui';
import {
  laidVideosLeftOutWhy,
  pitchFile,
  DEFAULT_LAID_WEIGHT,
  MAX_LAID_ROUND,
  MAX_LAID_WEIGHT,
  MIN_LAID_ALPHA,
  MIN_LAID_WEIGHT,
  isLaidTake,
  isStrokeShape,
  laidAtEdge,
  laidDurationLimit,
  laidLatestStart,
  laidPositionRange,
  MAX_LAID_BOX_SIDE,
  MIN_LAID_BOX_SIDE,
  laidLineEnds,
  laidSpan,
  moveLaidLineEnd,
  placeLaidAt,
  removeLaidItem,
  roundLaid,
  setLaidDuration,
  setLaidFrom,
  setLaidLayer,
  setLaidLevel,
  type LaidBox,
  type LaidInk,
  type LaidItem,
  type LaidLayer,
} from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';
import { canRestore, restoreSound } from './sound.ts';
import { fitBox, laidDisplayName, laidInkValue, soundOutOfStep } from './model.ts';
import { VIDEO_FILE_ACCEPT, openReplaceVideo } from '../clips/add-video.ts';
import { replaceBlock, replaceMediaFile } from './add.ts';
import { changeItem, changeLaid, editInPanel, isVideoAsset, laidName, laidNow, laidParts, laidItem, selectLaid, showLaidCard, useLaidEnd, useLaidInPanel, useLaidInks, useLaidRecord, useLaidUi } from './state.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { editOnPicture, stateLabel, stateOn, toggleState, type ObjectState } from '../objects/actions.ts';
import { useFilmSize } from '../player/StageView.tsx';
import { lookSwatchNames } from '../colors/looks.ts';
import * as titleWords from '../titles/words.ts';
import * as words from './words.ts';
import { flushLaidKeys } from './LaidRows.tsx';
import { LaidCaptionRows, LaidDescRow, laidCaptionsAction } from '../captions/LaidCaptions.tsx';
import { RowSteps } from './RowSteps.tsx';
import { useTitleIds } from './rows.ts';
import { TakeControls } from '../recording/VoiceViews.tsx';
import * as voiceWords from '../recording/voice-words.ts';

const HEX = /^#[0-9a-f]{6}$/i;

const FULL: LaidBox = { x: 0, y: 0, w: 1, h: 1 };

/** Bring to front and Send to back: over or under titles and everything else laid. */
function OrderButtons({ item }: { item: LaidItem }): ReactElement {
  const record = useLaidRecord();
  const titleIds = useTitleIds();
  const top = laidAtEdge(record, item.id, 'front', titleIds);
  const bottom = laidAtEdge(record, item.id, 'back', titleIds);
  const send = (layer: LaidLayer): void =>
    void changeLaid(layer === 'front' ? words.BRING_TO_FRONT : words.SEND_TO_BACK, (now) => setLaidLayer(now, item.id, layer), layer === 'front' ? words.IN_FRONT : words.AT_THE_BACK);
  return (
    <div className="contents" data-laid-order="">
      <Tooltip label={words.IN_FRONT_HINT} side="top">
        <Button size="sm" data-laid-front="" aria-disabled={top} className={cn('flex-1', top && 'opacity-40')} onClick={() => !top && send('front')}>
          {words.BRING_TO_FRONT}
        </Button>
      </Tooltip>
      <Tooltip label={words.BEHIND_HINT} side="top">
        <Button size="sm" data-laid-back="" aria-disabled={bottom} className={cn('flex-1', bottom && 'opacity-40')} onClick={() => !bottom && send('back')}>
          {words.SEND_TO_BACK}
        </Button>
      </Tooltip>
      <RowSteps of={item.id} off={item.locked === true} variant="secondary" before={flushLaidKeys} />
    </div>
  );
}

/** Where a line's two ends are, each as a share of the picture's width and height. */
function LineEnds({ item }: { item: LaidItem }): ReactElement {
  const ends = laidLineEnds(item.box ?? FULL, item.points ?? ['w', 'e']);
  const field = (which: 'start' | 'end', axis: 'x' | 'y'): ReactElement => {
    const label = words.LINE_ENDS[which][axis];
    const end = which === 'start' ? ends[0] : ends[1];
    return (
      <Row key={`${which}-${axis}`} label={label}>
        <ScrubNumberField
          aria-label={label}
          value={Math.round(end[axis] * 1000) / 10}
          unit="%"
          step={1}
          min={0}
          max={100}
          onCommit={(value) => void changeItem(item.id, words.MOVE_LAID, (now) => moveLaidLineEnd(now, which, { ...end, [axis]: value / 100 }))}
        />
      </Row>
    );
  };
  return (
    <Group title={words.ENDS}>
      <WideRow label={uiText('Line')}>
        <Segmented
          aria-label={uiText('Line shape')}
          value={item.bend ? 'curved' : 'straight'}
          options={[
            { value: 'straight', label: uiText('Straight') },
            { value: 'curved', label: uiText('Curved') },
          ]}
          onChange={(v) => changeItem(item.id, uiText('Line shape'), (now) => bendLine(now, v === 'curved' ? { u: 0.5, v: -0.2 } : undefined))}
        />
      </WideRow>
      {item.bend &&
        (['u', 'v'] as const).map((key) => {
          const label = key === 'u' ? uiText('Curve at') : uiText('Bend');
          return (
            <Row key={key} label={label}>
              <ScrubNumberField
                aria-label={label}
                value={Math.round(item.bend![key] * 1000) / 10}
                min={key === 'u' ? -25 : -75}
                max={key === 'u' ? 125 : 75}
                step={1}
                unit="%"
                onCommit={(value) =>
                  void changeItem(item.id, uiText('Line shape'), (now) =>
                    bendLine(now, { ...(now.bend ?? { u: 0.5, v: -0.2 }), [key]: value / 100 }),
                  )
                }
              />
            </Row>
          );
        })}
      {field('start', 'x')}
      {field('start', 'y')}
      {field('end', 'x')}
      {field('end', 'y')}
    </Group>
  );
}

function Row({ label, description, children }: { label: string; description?: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 flex-col">
        <span className="text-[11px] text-chrome-muted">{label}</span>
        {description === undefined ? null : <span className="text-[10px] leading-tight text-chrome-muted opacity-80" aria-hidden="true">{description}</span>}
      </span>
      <div className="w-28 shrink-0">{children}</div>
    </div>
  );
}

/** A row whose control takes the card's width, its label above it. */
function WideRow({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] text-chrome-muted">{label}</span>
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-1.5">
      <div className="text-[11px] font-medium text-chrome-fg">{title}</div>
      {children}
    </div>
  );
}

/** A typed share of the short side, kept to four places and within its bounds. */
const shareOf = (px: number, short: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round((px / short) * 1e4) / 1e4));

/**
 * How a shape looks: its color (one of the film's inks, or a color of its own), filled or outlined, the stroke's
 * thickness and a rectangle's corners in pixels of the film, and its opacity.
 */
function ShapeLook({ item, stroke }: { item: LaidItem; stroke: boolean }): ReactElement {
  const inks = useLaidInks();
  const film = useFilmSize();
  const short = Math.min(film.width, film.height);
  const swatches = useMemo<ColorSwatch[]>(() => {
    const taken = inks.flatMap((ink) => titleWords.INK_NAMES[ink.name] ?? []);
    const unnamed = inks.filter((ink) => titleWords.INK_NAMES[ink.name] === undefined);
    const looks = lookSwatchNames(unnamed.map((ink) => ink.value), taken);
    return inks.map((ink) => ({ name: titleWords.INK_NAMES[ink.name] ?? looks[unnamed.indexOf(ink)]!, value: ink.value, css: ink.name }));
  }, [inks]);
  const setInk = (value: string): void => {
    const ink = inks.some((each) => each.name === value) ? value : HEX.test(value) ? value.toLowerCase() : null;
    if (ink !== null && ink !== item.ink) void changeItem(item.id, words.CHANGE_LAID, (now) => ({ ...now, ink: ink as LaidInk }));
  };
  return (
    <Group title={words.APPEARANCE}>
      <Row label={words.COLOR}>
        <ColorPicker
          aria-label={words.COLOR}
          value={item.ink ?? 'accent'}
          fallback={laidInkValue(item.ink, inks)}
          format="hex"
          alpha={false}
          swatches={swatches}
          onChange={() => undefined}
          onCommit={setInk}
        />
      </Row>
      {!stroke ? (
        <WideRow label={words.STYLE}>
          <Segmented
            aria-label={words.STYLE}
            value={item.outline ? 'outline' : 'fill'}
            options={[
              { value: 'fill', label: words.FILLED },
              { value: 'outline', label: words.OUTLINED },
            ]}
            onChange={(style) =>
              void changeItem(item.id, words.CHANGE_LAID, (now) => {
                const next: LaidItem = { ...now };
                if (style === 'outline') next.outline = true;
                else delete next.outline;
                return next;
              })
            }
          />
        </WideRow>
      ) : null}
      {stroke || item.outline ? (
        <Row label={words.THICKNESS}>
          <ScrubNumberField
            aria-label={words.THICKNESS}
            value={Math.round((item.weight ?? DEFAULT_LAID_WEIGHT) * short)}
            unit="px"
            step={1}
            min={Math.ceil(MIN_LAID_WEIGHT * short)}
            max={Math.floor(MAX_LAID_WEIGHT * short)}
            onCommit={(value) => void changeItem(item.id, words.CHANGE_LAID, (now) => ({ ...now, weight: shareOf(value, short, MIN_LAID_WEIGHT, MAX_LAID_WEIGHT) }))}
          />
        </Row>
      ) : null}
      {item.shape === 'rect' ? (
        <Row label={words.CORNERS}>
          <ScrubNumberField
            aria-label={words.CORNERS}
            value={Math.round((item.round ?? 0) * short)}
            unit="px"
            step={1}
            min={0}
            max={Math.floor(MAX_LAID_ROUND * short)}
            onCommit={(value) => void changeItem(item.id, words.CHANGE_LAID, (now) => ({ ...now, round: shareOf(value, short, 0, MAX_LAID_ROUND) }))}
          />
        </Row>
      ) : null}
      <Row label={words.OPACITY}>
        <ScrubNumberField
          aria-label={words.OPACITY}
          value={Math.round((item.alpha ?? 1) * 100)}
          unit="%"
          step={1}
          min={MIN_LAID_ALPHA * 100}
          max={100}
          onCommit={(value) => void changeItem(item.id, words.CHANGE_LAID, (now) => ({ ...now, alpha: shareOf(value, 100, MIN_LAID_ALPHA, 1) }))}
        />
      </Row>
    </Group>
  );
}

/** How loud a video or sound plays, in percent. */
function VolumeRow({ item }: { item: LaidItem }): ReactElement {
  return (
    <Row label={words.VOLUME}>
      <ScrubNumberField
        aria-label={words.VOLUME}
        value={Math.round((item.level ?? 1) * 100)}
        unit="%"
        step={1}
        min={0}
        max={100}
        onCommit={(value) => void changeItem(item.id, words.CHANGE_LAID, (now) => setLaidLevel(now, value / 100))}
      />
    </Row>
  );
}

/** The bounds of a Frame field, in percent: a side from 2% to twice the picture, a place keeping a tenth on it. */
function frameLimits(key: keyof LaidBox, box: LaidBox): { min: number; max: number } {
  const percent = (value: number): number => Math.round(value * 1000) / 10;
  if (key === 'w' || key === 'h') return { min: MIN_LAID_BOX_SIDE * 100, max: MAX_LAID_BOX_SIDE * 100 };
  const [min, max] = laidPositionRange(key === 'x' ? box.w : box.h);
  return { min: percent(min), max: percent(max) };
}

/** The fields of one laid item. */
/** Which part of the item's card shows: its fields, its actions, or both. */
export type LaidShow = 'fields' | 'actions' | 'all';

/**
 * The fields of one laid item (Timing, Frame or Ends, Appearance, Audio, captions, description) and its actions (layer
 * and row, Edit in panel, captions, Edit on picture, states, Delete); `show` picks which.
 */
export function LaidFields({ item, show = 'all', onClose }: { item: LaidItem; show?: LaidShow; onClose?: () => void }): ReactElement {
  const parts = laidParts();
  const end = useLaidEnd();
  const span = laidSpan(item, parts, end);
  const box = item.box ?? FULL;
  const stroke = item.kind === 'shape' && isStrokeShape(item.shape);
  const setBox = (next: LaidBox, said: string): void => void changeItem(item.id, words.MOVE_LAID, (now) => ({ ...now, box: fitBox(next) }), said);
  const sounds = item.kind === 'video' || item.kind === 'sound';
  const sourceLength = useFilm((s) => s.film?.assets.find((asset) => asset.name === item.asset)?.dur);
  const clockParts = useFilm((s) => s.clock?.parts ?? null);
  const drift = clockParts !== null && soundOutOfStep(item, clockParts);
  const record = useLaidRecord();
  const outWhy = item.kind === 'video' ? laidVideosLeftOutWhy(record.items, parts, isVideoAsset).get(item.id) : undefined;
  const whyId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-3">
    <fieldset
      disabled={item.locked === true}
      hidden={show === 'actions'}
      className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
      data-laid-fields={item.id}
      aria-describedby={outWhy === undefined || show === 'actions' ? undefined : whyId}
    >
      {show === 'actions' ? null : (
      <>
      {outWhy === undefined ? null : (
        <p id={whyId} data-laid-out-why={outWhy} className="m-0 text-xs text-chrome-fg">
          {outWhy === 'most' ? words.TOO_MANY_VIDEOS : words.TOO_MANY_AT_ONCE}
        </p>
      )}
      <Group title={words.TIMING}>
        <Row label={words.START}>
          <ScrubNumberField
            aria-label={words.START}
            value={span === null ? null : roundLaid(span.start)}
            unit="s"
            step={0.1}
            min={0}
            max={roundLaid(Math.max(0, laidLatestStart(parts, record.items, item)))}
            onCommit={(value) => void changeItem(item.id, words.RETIME_LAID, (now) => placeLaidAt(now, parts, value, laidLatestStart(parts, laidNow().items, now)), words.startsAt(value))}
          />
        </Row>
        <Row label={words.LENGTH}>
          <ScrubNumberField
            aria-label={words.LENGTH}
            value={span === null ? item.dur : roundLaid(span.end - span.start)}
            unit="s"
            step={0.1}
            min={0.1}
            max={laidDurationLimit(item, sourceLength)}
            onCommit={(value) => void changeItem(item.id, words.RETIME_LAID, (now) => setLaidDuration(now, value, sourceLength), words.lasts(value))}
          />
        </Row>
        {sounds ? (
          <Row label={words.FROM} description={words.FROM_HINT}>
            <ScrubNumberField
              aria-label={`${words.FROM}. ${words.FROM_HINT}`}
              value={item.from ?? 0}
              unit="s"
              step={0.1}
              min={0}
              onCommit={(value) => void changeItem(item.id, words.CHANGE_LAID, (now) => setLaidDuration(setLaidFrom(now, value, sourceLength), now.dur, sourceLength))}
            />
          </Row>
        ) : null}
        {item.kind === 'sound' ? <VolumeRow item={item} /> : null}
        {item.kind === 'sound' && !isLaidTake(item) && !item.of ? <Row label={uiText('Pitch')}>
          <ScrubNumberField aria-label={uiText('Pitch')} value={item.pitch ?? 0} step={1} min={-12} max={12}
            onCommit={(n) => void changeItem(item.id, uiText('Pitch sound'), (now) => pitchFile(now,n))} />
        </Row> : null}
        {drift ? (
          <p className="text-[11px] text-chrome-muted" data-laid-drift="">
            {words.OUT_OF_STEP}
          </p>
        ) : null}
      </Group>
      {item.kind !== 'sound' && stroke ? <LineEnds item={item} /> : null}
      {item.kind !== 'sound' && !stroke ? (
        <Group title={words.FRAME}>
          {(
            [
              ['x', words.LEFT],
              ['y', words.TOP],
              ['w', words.WIDTH],
              ['h', words.HEIGHT],
            ] as const
          ).map(([key, label]) => (
            <Row key={key} label={label}>
              <ScrubNumberField
                aria-label={label}
                value={Math.round(box[key] * 1000) / 10}
                unit="%"
                step={1}
                {...frameLimits(key, box)}
                onCommit={(value) => {
                  const next = { ...box, [key]: value / 100 };
                  setBox(next, key === 'x' || key === 'y' ? words.movedTo(next.x, next.y) : words.resizedTo(next.w, next.h));
                }}
              />
            </Row>
          ))}
          {item.kind === 'video' || item.kind === 'photo' ? (
            <WideRow label={words.SIZING}>
              <Segmented
                aria-label={words.SIZING}
                value={item.fit ?? 'cover'}
                options={[
                  { value: 'cover', label: words.FILL },
                  { value: 'contain', label: words.FIT },
                ]}
                onChange={(fit) => void changeItem(item.id, words.CHANGE_LAID, (now) => ({ ...now, fit }))}
              />
            </WideRow>
          ) : null}
        </Group>
      ) : null}
      {item.kind === 'shape' ? <ShapeLook item={item} stroke={stroke} /> : null}
      {item.kind === 'video' ? (
        <Group title={words.AUDIO}>
          <VolumeRow item={item} />
        </Group>
      ) : null}
      <LaidCaptionRows item={item} off={item.locked === true} />
      <LaidDescRow item={item} />
      <TakeControls item={item} />
      </>
      )}
    </fieldset>
      {show === 'fields' ? null : <LaidActions item={item} onClose={onClose} />}
    </div>
  );
}

/** The states a laid item's actions offer: hide and lock (lock and mute for a sound, all three for a video). */
const STATES_OF = (item: LaidItem): ObjectState[] => (item.kind === 'sound' ? ['lock', 'mute'] : item.kind === 'video' ? ['hide', 'lock', 'mute'] : ['hide', 'lock']);

/**
 * Show, Unlock: a state's button, only while it is on (or was when the card opened, so it can be turned back on).
 * Muting is left to the row's own sound button.
 */
function StateButtons({ item }: { item: LaidItem }): ReactElement {
  const [was] = useState(() => STATES_OF(item).filter((state) => state !== 'mute' && stateOn(item, state)));
  const states = STATES_OF(item).filter((state) => was.includes(state) || (state !== 'mute' && stateOn(item, state)));
  return (
    <>
      {states.map((state) => (
        <Button
          key={state}
          size="sm"
          variant="secondary"
          data-laid-state={state}
          onClick={() => {
            flushLaidKeys();
            toggleState({ kind: 'laid', id: item.id }, state);
          }}
        >
          {stateLabel(state, stateOn(item, state))}
        </Button>
      ))}
    </>
  );
}

/**
 * The item's actions, in one row: Bring to front, Send to back and the row steps (not for a sound); Edit in panel while
 * the panel shows it; its captions; Edit on picture; Show and Unlock; Restore audio; Delete.
 */
function LaidActions({ item, onClose }: { item: LaidItem; onClose?: () => void }): ReactElement {
  const record = useLaidRecord();
  const inPanel = useLaidInPanel();
  const captions = inPanel ? laidCaptionsAction(item) : null;
  const off = item.locked === true;
  const close = (): void => (onClose ?? (() => showLaidCard(false)))();
  return (
    <div className="flex flex-wrap gap-1.5" data-laid-actions="">
      {item.kind !== 'sound' ? <OrderButtons item={item} /> : null}
      {inPanel && onClose !== undefined ? (
        <Button size="sm" variant="secondary" data-laid-on-panel="" onClick={() => (flushLaidKeys(), close(), editInPanel())}>
          {words.EDIT_IN_PANEL}
        </Button>
      ) : null}
      {captions !== null ? (
        <Button size="sm" variant="secondary" data-laid-captions="" onClick={() => (flushLaidKeys(), close(), captions.go())}>
          {captions.label}
        </Button>
      ) : null}
      {item.kind !== 'sound' && onClose !== undefined ? (
        <Button size="sm" variant="secondary" data-laid-on-picture="" onClick={() => (flushLaidKeys(), close(), editOnPicture(item.id))}>
          {words.EDIT_ON_PICTURE}
        </Button>
      ) : null}
      <StateButtons key={item.id} item={item} />
      {canRestore(item) ? (
        <Button size="sm" variant="secondary" data-laid-restore="" onClick={() => restoreSound(item.id)}>
          {words.RESTORE_AUDIO}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        icon={<Trash2 className="size-3.5" />}
        aria-label={words.deleteNamed(laidDisplayName(record.items, item))}
        aria-disabled={off || undefined}
        className={cn(off && 'opacity-40')}
        data-laid-delete=""
        onClick={() => {
          if (off) return;
          const said = isLaidTake(item) ? voiceWords.RECORDING_DELETED : words.deleted(item);
          if (changeLaid(words.DELETE_LAID, (now) => removeLaidItem(now, item.id), said, words.restored(item)) !== null) selectLaid(null);
        }}
      >
        {words.DELETE}
      </Button>
    </div>
  );
}

/** The card's widest, and how far above its row it sits. */
const CARD_MAX_WIDTH = 320;
const CARD_GAP = 6;

/** Replace: a file put in the place of a laid photo (shown small) or video; none for what cannot be replaced. */
function ReplaceButton({ item }: { item: LaidItem }): ReactElement | null {
  const record = useLaidRecord();
  const file = useRef<HTMLInputElement>(null);
  const src = useFilm((s) => (item.kind === 'photo' ? (s.film?.assets.find((asset) => asset.name === item.asset)?.ref ?? null) : null));
  const block = replaceBlock(item, record);
  if (block === null || (item.kind !== 'photo' && item.kind !== 'video')) return null;
  const kind = item.kind;
  const label = block ?? words.replaceLabel(kind);
  const off = block !== undefined;
  const pick = (): void => file.current?.click();
  return (
    <>
      <input
        ref={file}
        type="file"
        hidden
        accept={kind === 'video' ? VIDEO_FILE_ACCEPT : 'image/*'}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = '';
          if (picked === undefined) return;
          if (kind === 'video') openReplaceVideo(item, picked);
          else void replaceMediaFile(picked, item);
        }}
      />
      {kind === 'photo' && src !== null ? (
        <Tooltip label={label} side="bottom">
          <button
            type="button"
            aria-label={label}
            disabled={off}
            data-laid-replace=""
            className="size-7 shrink-0 overflow-hidden rounded-md ring-1 ring-chrome-ring hover:ring-chrome-focus disabled:opacity-40"
            onClick={pick}
          >
            <img src={src} alt="" className="size-full object-cover" draggable={false} />
          </button>
        </Tooltip>
      ) : (
        <IconButton label={label} icon={<Film />} disabled={off} data-laid-replace="" onClick={pick} />
      )}
    </>
  );
}

/**
 * The card over the picked item's timeline row, opened by pressing the row: its name and its actions, with its fields
 * too while the Properties panel does not show them. Escape, Close or a press outside closes it.
 */
export function LaidRowCard({ item }: { item: LaidItem }): ReactElement | null {
  const name = laidName(item);
  const inPanel = useLaidInPanel();
  const card = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; bottom: number; width: number } | null>(null);
  const close = (): void => {
    showLaidCard(false);
    document.querySelector<HTMLElement>(`[data-laid-rows] [data-laid-id="${item.id}"], [data-laid-id="${item.id}"]`)?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    let frame = 0;
    const follow = (): void => {
      const bar = document.querySelector<HTMLElement>(`[data-laid-id="${item.id}"]`);
      const rect = bar?.getBoundingClientRect();
      const width = Math.min(CARD_MAX_WIDTH, window.innerWidth - 16);
      const next = rect === undefined || rect.width === 0 ? null : { left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), bottom: window.innerHeight - rect.top + CARD_GAP, width };
      setPlace((was) => (was !== null && next !== null && was.left === next.left && was.bottom === next.bottom && was.width === next.width ? was : next));
      frame = requestAnimationFrame(follow);
    };
    follow();
    const away = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target === null || card.current?.contains(target) === true || target.closest(`[data-laid-id="${item.id}"]`) !== null) return;
      showLaidCard(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', away, true);
    };
  }, [item.id]);
  if (place === null) return null;
  return createPortal(
    <div
      ref={card}
      role="dialog"
      aria-label={name}
      data-laid-card={item.id}
      className="fixed z-50 flex flex-col gap-2 rounded-xl bg-chrome text-chrome-fg shadow-chrome"
      style={{ left: place.left, bottom: place.bottom, width: place.width }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 pt-3">
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{name}</span>
        <ReplaceButton item={item} />
        <IconButton label={words.CLOSE} icon={<X />} data-laid-close="" onClick={close} />
      </div>
      <div className="overflow-y-auto overscroll-contain px-3 pb-3" style={{ maxHeight: 'calc(100dvh - 9rem)' }}>
        <LaidFields item={item} show={inPanel ? 'actions' : 'all'} onClose={() => showLaidCard(false)} />
      </div>
    </div>,
    document.body,
  );
}

/** The card of the picked item while it is open over its row; for the page to mount once. */
export function LaidCardHost(): ReactElement | null {
  const record = useLaidRecord();
  const open = useLaidUi((s) => s.card);
  const selected = useLaidUi((s) => s.selected);
  const writable = useWorking(editingShown);
  const item = laidItem(record, selected);
  if (!open || item === undefined || !writable) return null;
  return <LaidRowCard key={item.id} item={item} />;
}
