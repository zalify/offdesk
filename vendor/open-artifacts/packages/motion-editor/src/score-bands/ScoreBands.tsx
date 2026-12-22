/**
 * The Music and Sound effects rows under the clips' sound. A row picks its band; its card switches the music's
 * variation, sets the volume, asks for new variations, removes or restores the band and deletes a variation. A right
 * click (or Shift+F10) opens its menu; Delete removes the band, Escape lets it go.
 */

import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { Button, IconButton, Menu, MenuItem, MenuSeparator, Popover, Row, ScrubNumberField, SelectInput, cn, toast } from '@openartifactsai/ui';
import {
  VARIATIONS_LIMIT,
  isLaidBandMuted,
  musicVariationsRequest,
  musicVariationsSay,
  nextScoreTakes,
  pickedScoreTake,
  scoreTakesPresent,
  takesCanBeAsked,
  type LaidBandName,
  type LaidRecord,
} from '@openartifactsai/motion-core';
import { sendAgentRequest } from '../agent/send.ts';
import { filmPending } from '../host/live-film.ts';
import { useComments } from '../comments/comments.ts';
import { waveBarCount, waveBars, wavePath, WAVE_BAR_PX } from '../laid/model.ts';
import { laidBlock, selectLaid, useLaidRecord } from '../laid/state.ts';
import { PROPERTIES } from '../objects/words.ts';
import * as objectWords from '../objects/words.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import { voiceClock } from '../voiceover/lines.ts';
import { BandTiming, EffectFields, EffectMarkers } from './EffectFields.tsx';
import {
  BAND_KEEP_SELECTOR,
  bandRow,
  changeBand,
  dropTake,
  moduleNames,
  openBandCard,
  pickBand,
  removeBand,
  showWaveRows,
  useScoreBands,
  type BandCard,
  type BandWave,
} from './state.ts';
import * as words from './words.ts';

/** A volume typed or stepped is written this long after the last change, so a run of steps is one undo step. */
const VOLUME_COMMIT_MS = 600;

const NO_MODULES: readonly never[] = [];

/** Why the bands cannot be changed now (the agent at work, comment mode, read-only), or null. */
function useBlocked(): string | null {
  useWorking((s) => s.activity);
  useWorking((s) => s.readOnlyReason);
  useComments((s) => s.on);
  return laidBlock();
}

/** The variations the film has: 1, and each score-<n>.js. */
function useTakes(): { takes: number[]; names: string[] } {
  const modules = useFilm((s) => s.film?.modules ?? NO_MODULES);
  return useMemo(() => {
    const names = moduleNames(modules);
    return { takes: scoreTakesPresent(names), names };
  }, [modules]);
}

const BandWaveShape = memo(function BandWaveShape({ wave, dur, px, level }: { wave: BandWave; dur: number; px: number; level: number }): ReactElement | null {
  const count = waveBarCount(px);
  const path = useMemo(() => (count === 0 ? '' : wavePath(waveBars(wave, 0, dur, count, level))), [wave, dur, count, level]);
  if (path === '') return null;
  return (
    <svg aria-hidden="true" data-score-wave="" viewBox={`0 0 ${count * WAVE_BAR_PX} 1`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full opacity-70">
      <path d={path} fill="currentColor" />
    </svg>
  );
});

interface RowPress {
  selected: boolean;
  open: boolean;
  locked: boolean;
  onClick(event: ReactMouseEvent<HTMLButtonElement>): void;
  onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void;
  onContextMenu(event: ReactMouseEvent<HTMLButtonElement>): void;
}

function BandRow({
  band,
  label,
  wave,
  level,
  off,
  dur,
  context,
  press,
}: {
  band: LaidBandName;
  label: string;
  wave: BandWave | null;
  level: number;
  off: boolean;
  dur: number;
  context: LaneContext;
  press: RowPress | null;
}): ReactElement {
  const quiet = off || level <= 0;
  const across = Math.max(0.001, context.total);
  const inner = (
    <>
      {quiet ? (
        <span aria-hidden="true" className="absolute inset-x-1 top-1/2 h-px bg-current opacity-50" />
      ) : wave !== null ? (
        <BandWaveShape wave={wave} dur={dur} px={dur * context.pxPerSecond} level={level} />
      ) : null}
      <span aria-hidden="true" className="absolute truncate" style={{ left: `calc(${(Math.min(context.offset, dur) / Math.max(0.001, dur)) * 100}% + 3px)` }}>
        {label}
      </span>
    </>
  );
  const shared = {
    'data-score-part': band,
    'data-silent': quiet ? '' : undefined,
    'aria-label': words.bandSpan(label, voiceClock(0), voiceClock(dur)),
    className: cn(
      'absolute inset-y-0.5 flex items-center overflow-hidden rounded-md border border-chrome-line bg-chrome px-1 text-left text-[10px] text-chrome-muted',
      off && 'border-dashed opacity-60',
    ),
    style: { left: 0, width: `max(4px, calc(${(dur / across) * 100}% - 2px))` },
  };
  return (
    <div data-score-row={band} className="relative h-[26px] min-w-0">
      {press === null ? (
        <div role="img" {...shared}>
          {inner}
        </div>
      ) : (
        <button
          type="button"
          {...shared}
          className={cn(shared.className, 'focus-visible:outline-2 focus-visible:outline-accent', press.selected && 'border-accent text-chrome-fg ring-1 ring-accent')}
          data-selected={press.selected ? '' : undefined}
          aria-pressed={press.selected}
          aria-haspopup="dialog"
          aria-expanded={press.open}
          aria-keyshortcuts={[off || press.locked ? '' : 'Delete Backspace', 'Shift+F10'].join(' ').trim()}
          onClick={press.onClick}
          onKeyDown={press.onKeyDown}
          onContextMenu={press.onContextMenu}
        >
          {inner}
        </button>
      )}
      {band === 'effects' && press && !off ? <EffectMarkers context={context} locked={press.locked} /> : null}
    </div>
  );
}

interface OpenMenu {
  band: LaidBandName;
  at: { x: number; y: number };
}

/** The rows, their menu and the card of the band picked. */
export function ScoreBands({ context }: { context: LaneContext }): ReactElement | null {
  const parts = useScoreBands((s) => s.parts);
  const waves = useScoreBands((s) => s.waves);
  const picked = useScoreBands((s) => s.picked);
  const card = useScoreBands((s) => s.card);
  const record = useLaidRecord();
  const { takes } = useTakes();
  const editable = useWorking(editingShown);
  const blocked = useBlocked();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const shown = { music: parts !== null && (parts.music || takes.length > 1), effects: parts?.effects === true };
  const pickGone = picked !== null && (!shown[picked] || !editable);

  useEffect(() => {
    if (!pickGone) return;
    const inCard = document.activeElement?.closest('[data-score-card]') != null;
    pickBand(null);
    if (document.activeElement === document.body || inCard) document.querySelector<HTMLElement>('button[data-score-part]')?.focus({ preventScroll: true });
  }, [pickGone]);

  useEffect(() => {
    if (picked === null) return;
    const away = new AbortController();
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (event.target instanceof Element && event.target.closest(BAND_KEEP_SELECTOR) === null) pickBand(null);
      },
      { capture: true, signal: away.signal },
    );
    return () => away.abort();
  }, [picked]);

  useEffect(() => () => pickBand(null), []);
  useEffect(() => showWaveRows(), []);

  if (parts === null || !(context.total > 0)) return null;
  const take = pickedScoreTake(record, takes);
  const broken = take > 1 && parts.failed === take;
  const dur = Math.min(context.total, useScoreBands.getState().duration || context.total);

  const row = (band: LaidBandName): ReactElement => {
    const off = record[band]?.off === true;
    const level = record[band]?.level ?? 1;
    const label = off
      ? words.bandRemoved(band)
      : level <= 0
        ? words.bandMuted(band)
        : band === 'music' && takes.length > 1
          ? words.musicTake(broken ? 1 : take)
          : words.bandName(band);
    const wave = band === 'effects' ? waves.effects : parts.music && (broken || parts.take === take) ? waves.music : null;
    const openMenu = (at: { x: number; y: number }): void => {
      openBandCard(null);
      selectLaid(null);
      pickBand(band);
      setMenu({ band, at });
    };
    const press: RowPress | null = !editable
      ? null
      : {
          selected: picked === band,
          open: card?.band === band,
          locked: blocked !== null,
          onClick: (event) => {
            if (card?.band === band) return openBandCard(null);
            const box = event.currentTarget.getBoundingClientRect();
            const byKey = event.detail === 0;
            const windowLeft = event.currentTarget.closest('[data-timeline-window]')?.getBoundingClientRect().left ?? box.left;
            selectLaid(null);
            pickBand(band);
            openBandCard({ band, x: (byKey ? Math.max(windowLeft, box.left) : event.clientX) - box.left, byKey });
          },
          onKeyDown: (event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
              event.preventDefault();
              event.stopPropagation();
              const box = event.currentTarget.getBoundingClientRect();
              openMenu({ x: box.left + Math.min(box.width / 2, 24), y: box.bottom });
              return;
            }
            if (event.key === 'Escape' && picked === band && card === null) {
              event.preventDefault();
              event.stopPropagation();
              pickBand(null);
              announce(words.NOTHING_SELECTED);
              return;
            }
            if ((event.key !== 'Delete' && event.key !== 'Backspace') || off) return;
            event.preventDefault();
            event.stopPropagation();
            if (blocked !== null) return void toast.add({ title: blocked });
            removeBand(band);
          },
          onContextMenu: (event) => {
            event.preventDefault();
            event.stopPropagation();
            openMenu({ x: event.clientX, y: event.clientY });
          },
        };
    return <BandRow key={band} band={band} label={label} wave={wave} level={level} off={off} dur={dur} context={context} press={press} />;
  };

  return (
    <div role="group" aria-label={words.MUSIC} data-score-bands="" className="relative flex min-w-0 flex-col">
      {shown.music ? row('music') : null}
      {shown.effects ? row('effects') : null}
      {menu !== null ? <BandMenu open={menu} record={record} blocked={blocked} onClose={() => setMenu(null)} /> : null}
      {card !== null && editable ? <BandCardView card={card} takes={takes} broken={broken ? take : null} record={record} blocked={blocked} /> : null}
    </div>
  );
}

function BandMenu({ open, record, blocked, onClose }: { open: OpenMenu; record: LaidRecord; blocked: string | null; onClose: () => void }): ReactElement {
  const { band } = open;
  const off = record[band]?.off === true;
  const muted = isLaidBandMuted(record[band]);
  const kept = useRef(false);
  const close = (): void => {
    onClose();
    if (!kept.current) requestAnimationFrame(() => bandRow(band)?.focus({ preventScroll: true }));
  };
  return (
    <Menu
      open
      at={open.at}
      onOpenChange={(next) => (next ? undefined : close())}
      trigger={<span aria-hidden="true" className="pointer-events-none fixed size-0" style={{ left: open.at.x, top: open.at.y }} />}
    >
      <div role="none" aria-label={objectWords.OBJECT_ACTIONS} data-score-menu={band}>
        {off ? null : (
          <>
            <MenuItem
              disabled={blocked !== null}
              title={blocked ?? undefined}
              onSelect={() => void changeBand(words.UNDO_LABELS.volume, band, { muted: !muted }, muted ? objectWords.UNMUTED : objectWords.MUTED)}
            >
              {muted ? objectWords.UNMUTE : objectWords.MUTE}
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        <MenuItem
          onSelect={() => {
            kept.current = true;
            pickBand(band);
            const box = bandRow(band)?.getBoundingClientRect();
            openBandCard({ band, x: box === undefined ? 0 : Math.max(0, open.at.x - box.left), byKey: true });
          }}
        >
          {PROPERTIES}
        </MenuItem>
        <MenuSeparator />
        {off ? (
          <MenuItem
            disabled={blocked !== null}
            title={blocked ?? undefined}
            onSelect={() => void changeBand(words.UNDO_LABELS.restore, band, { off: false }, words.bandRestored(band))}
          >
            {words.RESTORE}
          </MenuItem>
        ) : (
          <MenuItem keys={{ key: 'Backspace' }} hintOnly danger disabled={blocked !== null} title={blocked ?? undefined} onSelect={() => void removeBand(band)}>
            {words.REMOVE}
          </MenuItem>
        )}
      </div>
    </Menu>
  );
}

/** The card of the picked band, over its row where it was pressed. */
function BandCardView({ card, takes, broken, record, blocked }: { card: BandCard; takes: readonly number[]; broken: number | null; record: LaidRecord; blocked: string | null }): ReactElement {
  const { band } = card;
  const { names } = useTakes();
  const asking = useScoreBands((s) => s.asking);
  const working = useWorking((s) => s.activity === 'working');
  const asked = useWorking((s) => s.asked !== null);
  const arrived = asking.length > 0 && asking.every((take) => takes.includes(take));
  const busy = asking.length > 0 && !arrived;
  const musicShown = band === 'music';

  useEffect(() => {
    if (!arrived) return;
    announce(words.VARIATIONS_READY);
    useScoreBands.setState({ asking: [] });
  }, [arrived]);
  // A turn that ends without them lets the button go.
  const wasWorking = useRef(working);
  useEffect(() => {
    if (wasWorking.current && !working && busy) useScoreBands.setState({ asking: [] });
    wasWorking.current = working;
  }, [working, busy]);
  useEffect(() => {
    if (musicShown && broken !== null) announce(words.variationBroken(broken));
  }, [musicShown, broken]);

  const close = (): void => {
    const inCard = document.activeElement?.closest('[data-score-card]') != null;
    openBandCard(null);
    if (card.byKey || inCard) bandRow(band)?.focus({ preventScroll: true });
  };
  const next = nextScoreTakes(names, record);
  const askForMore = (): void => {
    if (busy) return;
    if (blocked !== null || asked || filmPending() > 0) return void toast.add({ title: objectWords.WAIT_FOR_AGENT });
    if (next.length === 0) return announce(VARIATIONS_LIMIT);
    useScoreBands.setState({ asking: next });
    void sendAgentRequest(musicVariationsRequest(next), { say: musicVariationsSay(next) }).then((outcome) => {
      if (outcome !== 'sent') useScoreBands.setState({ asking: [] });
    });
  };
  const ask =
    musicShown && takesCanBeAsked(names) ? { go: askForMore, busy, hint: next.length === 0 ? VARIATIONS_LIMIT : null, off: asked || next.length === 0 } : undefined;
  return (
    <Popover
      open
      onOpenChange={(next) => (next ? undefined : close())}
      side="top"
      align={card.byKey ? 'start' : 'center'}
      initialFocus={card.byKey}
      finalFocus={false}
      className="w-[min(18rem,calc(100vw-24px))] p-0"
      trigger={<span aria-hidden="true" className="pointer-events-none invisible absolute top-1.5 h-px w-px" style={{ left: card.x }} />}
    >
      <div role="group" aria-label={words.bandName(band)} data-score-card={band} className="flex min-w-0 flex-col">
        <div className="flex min-w-0 items-center gap-2 px-4 pt-3">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{words.bandName(band)}</span>
          <IconButton size="sm" label={words.CLOSE} icon={<X />} noTooltip onClick={close} />
        </div>
        {band === 'effects' ? <EffectFields card={card} blocked={blocked !== null} /> : null}
        {!card.cue && (
          <BandFields
            band={band}
            takes={takes}
            record={record}
            blocked={blocked}
            note={musicShown && broken !== null ? words.variationBroken(broken) : null}
            ask={ask}
          />
        )}
      </div>
    </Popover>
  );
}

interface AskMore {
  go(): void;
  busy: boolean;
  hint: string | null;
  off: boolean;
}

function BandFields({
  band,
  takes,
  record,
  blocked,
  note,
  ask,
}: {
  band: LaidBandName;
  takes: readonly number[];
  record: LaidRecord;
  blocked: string | null;
  note: string | null;
  ask: AskMore | undefined;
}): ReactElement {
  const locked = blocked !== null;
  const off = record[band]?.off === true;
  const take = pickedScoreTake(record, takes);
  const [volume, setVolume] = useState<number | null>(null);
  const held = useRef<{ value: number | null; timer: ReturnType<typeof setTimeout> | null }>({ value: null, timer: null });
  const commitVolume = useRef((): void => undefined);
  commitVolume.current = (): void => {
    const now = held.current;
    if (now.timer !== null) clearTimeout(now.timer);
    const value = now.value;
    held.current = { value: null, timer: null };
    setVolume(null);
    if (value !== null) changeBand(words.UNDO_LABELS.volume, band, { level: value / 100 }, words.volumeSaid(Math.round(value)));
  };
  useEffect(() => () => commitVolume.current(), []);
  const holdVolume = (value: number, timed: boolean): void => {
    const now = held.current;
    if (now.timer !== null) clearTimeout(now.timer);
    held.current = { value, timer: timed ? setTimeout(() => commitVolume.current(), VOLUME_COMMIT_MS) : null };
    setVolume(value);
  };
  const dim = (on: boolean): string | undefined => (on ? 'opacity-40' : undefined);
  const hintId = `score-ask-hint-${band}`;
  return (
    <div className="flex min-w-0 flex-col" onBlur={(event) => (event.currentTarget.contains(event.relatedTarget) ? undefined : commitVolume.current())}>
      <fieldset disabled={locked} className="m-0 flex min-w-0 flex-col gap-2 border-0 px-4 pt-2">
        {band === 'music' && takes.length > 1 ? (
          <Row label={words.VARIATION}>
            <SelectInput
              aria-label={words.VARIATION}
              value={String(take)}
              options={takes.map((number) => ({ value: String(number), label: String(number) }))}
              onChange={(value) => {
                commitVolume.current();
                changeBand(words.UNDO_LABELS.take, 'music', { take: Number(value), off: false }, off ? words.MUSIC_RESTORED : words.variationSelected(Number(value)));
              }}
            />
          </Row>
        ) : null}
        <Row label={words.VOLUME}>
          <ScrubNumberField
            aria-label={words.VOLUME}
            value={volume ?? Math.round((record[band]?.level ?? 1) * 100)}
            unit="%"
            step={1}
            min={0}
            max={100}
            disabled={locked || off}
            onChange={(value) => holdVolume(value, false)}
            onCommit={(value) => holdVolume(value, true)}
          />
        </Row>
        <BandTiming record={record} band={band} disabled={locked || off} />
      </fieldset>
      {note !== null ? <span className="px-4 py-1 text-xs text-fg-muted">{note}</span> : null}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-2 pb-3">
        {ask !== undefined ? (
          <Button
            size="sm"
            data-score-ask=""
            aria-busy={ask.busy || undefined}
            aria-disabled={(!ask.busy && (locked || ask.off)) || undefined}
            aria-describedby={ask.hint !== null ? hintId : undefined}
            icon={ask.busy ? <Loader2 className="animate-spin" /> : undefined}
            onClick={ask.go}
          >
            <span className={dim(!ask.busy && (locked || ask.off))}>{words.NEW_VARIATIONS}</span>
          </Button>
        ) : null}
        <Button
          size="sm"
          data-score-toggle=""
          aria-disabled={locked || undefined}
          onClick={() => {
            if (locked) return void toast.add({ title: blocked ?? '' });
            commitVolume.current();
            changeBand(off ? words.UNDO_LABELS.restore : words.UNDO_LABELS.remove, band, { off: !off }, off ? words.bandRestored(band) : words.bandRemoved(band));
          }}
        >
          <span className={dim(locked)}>{off ? words.RESTORE : words.REMOVE}</span>
        </Button>
        {band === 'music' && take > 1 ? (
          <IconButton
            size="sm"
            label={words.deleteVariation(take)}
            icon={<Trash2 />}
            data-score-drop=""
            aria-disabled={locked || undefined}
            className={cn('ms-auto', dim(locked))}
            onClick={() => {
              if (locked) return void toast.add({ title: blocked ?? '' });
              commitVolume.current();
              dropTake(take);
            }}
          />
        ) : null}
      </div>
      {ask?.hint != null ? (
        <span id={hintId} className="px-4 pb-3 text-xs text-fg-muted">
          {ask.hint}
        </span>
      ) : null}
    </div>
  );
}
