import { uiText } from '../i18n/labels.ts';
import { useEffect, useMemo, useRef, useState, type ReactElement, type KeyboardEvent } from 'react';
import { Play, RotateCcw, Trash2 } from 'lucide-react';
import { Button, IconButton, Row, ScrubNumberField, SelectInput } from '@openartifactsai/ui';
import {
  BAND_EFFECTS,
  FX_NAMES,
  MIN_BAND_SECONDS,
  adjustmentFor,
  soundCueId,
  type LaidBandName,
  type LaidRecord,
} from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';
import { useLaidRecord } from '../laid/state.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import { changeBand, openBandCard, pickBand, useScoreBands, type BandCard } from './state.ts';
import { adjustSound, effectSpans, listenToEffect, moveEffect, stopSample, type CueSpan } from './effects.ts';

function useSpans(): CueSpan[] {
  const score = useScoreBands((s) => s.score);
  return useMemo(() => effectSpans(score?.events ?? []), [score]);
}

export function EffectMarkers({ context, locked }: { context: LaneContext; locked: boolean }): ReactElement {
  const spans = useSpans();
  const [drag, setDrag] = useState<{ id: string; pending: number } | null>(null);
  const start = useRef<{ at: number; id: string } | null>(null);
  const suppressed = useRef(false);
  const open = (item: CueSpan, byKey: boolean): void => {
    pickBand('effects');
    openBandCard({ band: 'effects', cue: item.id, byKey, x: item.from * context.pxPerSecond });
  };
  function keys(e: KeyboardEvent<HTMLButtonElement>, item: CueSpan): void {
    if (locked || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      moveEffect(item, item.from + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1), context.total);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      adjustSound(item.cue, { off: true }, uiText('Delete sound effect'));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  return (
    <>
      {spans.map((item, i) => {
        const at = drag?.id === item.id ? drag.pending : item.from;
        return (
          <button
            key={item.id}
            type="button"
            data-score-cue={item.id}
            data-sound={item.event.patch}
            aria-label={uiText('{0}, sound effect {1}, {2}s', item.event.patch, i + 1, at.toFixed(2))}
            aria-keyshortcuts="ArrowLeft ArrowRight Delete"
            aria-haspopup="dialog"
            style={{ left: at * context.pxPerSecond, width: Math.max(8, Math.min(44, (item.to - item.from) * context.pxPerSecond)) }}
            className="absolute inset-y-1 touch-none cursor-grab rounded-[3px] border border-accent bg-accent/25 hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing"
            onKeyDown={(e) => keys(e, item)}
            onClick={(e) => {
              e.stopPropagation();
              if (!suppressed.current || e.detail === 0) open(item, e.detail === 0);
              suppressed.current = false;
            }}
            onPointerDown={(e) => {
              if (locked || e.button !== 0) return;
              e.stopPropagation();
              suppressed.current = false;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = { at: e.clientX, id: item.id };
            }}
            onPointerMove={(e) => {
              if (start.current?.id !== item.id) return;
              const px = e.clientX - start.current.at;
              if (!suppressed.current && Math.abs(px) < 4) return;
              suppressed.current = true;
              setDrag({ id: item.id, pending: Math.max(0, Math.min(context.total - 0.01, item.from + px / context.pxPerSecond)) });
            }}
            onPointerUp={(e) => {
              if (start.current?.id === item.id && suppressed.current)
                moveEffect(item, item.from + (e.clientX - start.current.at) / context.pxPerSecond, context.total);
              setDrag(null);
              start.current = null;
            }}
            onLostPointerCapture={() => {
              start.current = null;
              setDrag(null);
            }}
          >
            <span className="absolute inset-y-1 left-[2px] w-0.5 bg-accent" />
          </button>
        );
      })}
    </>
  );
}

interface FieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  disabled: boolean;
  commit: (value: number) => void;
}
function Setting({ label, value, min, max, step, unit = 's', disabled, commit }: FieldProps): ReactElement {
  const [draft, setDraft] = useState<number | null>(null);
  const [timer] = useState<{ id: ReturnType<typeof setTimeout> | null }>({ id: null });
  useEffect(
    () => () => {
      if (timer.id !== null) clearTimeout(timer.id);
    },
    [timer],
  );
  const change = (v: number): void => {
    if (timer.id !== null) clearTimeout(timer.id);
    setDraft(v);
    timer.id = setTimeout(() => {
      setDraft(null);
      if (!disabled && Math.abs(v - value) > 1e-6) commit(v);
    }, 200);
  };
  return (
    <Row label={label}>
      <ScrubNumberField
        aria-label={label}
        value={draft ?? value}
        step={step}
        unit={unit}
        min={min}
        max={max}
        disabled={disabled}
        onChange={setDraft}
        onCommit={change}
      />
    </Row>
  );
}

export function BandTiming({ band, record, disabled }: { band: LaidBandName; record: LaidRecord; disabled: boolean }): ReactElement | null {
  const total = useScoreBands((s) => s.duration);
  const settings = record[band];
  if (total < MIN_BAND_SECONDS) return null;
  const at = settings?.at ?? 0,
    from = settings?.from ?? 0,
    to = settings?.to ?? total;
  const named = band === 'music' ? uiText('Music') : uiText('sound effects');
  return (
    <>
      <Setting
        label={uiText('Offset')}
        step={0.1}
        value={at}
        min={-to + MIN_BAND_SECONDS}
        max={Math.max(0, total - from - MIN_BAND_SECONDS)}
        disabled={disabled}
        commit={(v) => changeBand(uiText('Move {0}', named), band, { at: v }, uiText('Moved {0}', named))}
      />
      <Setting
        label={uiText('Trim start')}
        step={0.1}
        value={from}
        min={0}
        max={to - MIN_BAND_SECONDS}
        disabled={disabled}
        commit={(v) => changeBand(uiText('Trim {0}', named), band, { from: v }, uiText('Trimmed {0}', named))}
      />
      <Setting
        label={uiText('Trim end')}
        step={0.1}
        value={to}
        min={from + MIN_BAND_SECONDS}
        max={total}
        disabled={disabled}
        commit={(v) => changeBand(uiText('Trim {0}', named), band, { to: v >= total ? null : v }, uiText('Trimmed {0}', named))}
      />
      {at || from || settings?.to ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          data-band-reset=""
          onClick={() => changeBand(uiText('Reset timing'), band, { from: null, to: null, at: null }, uiText('Timing reset'))}
        >
          {uiText('Reset timing')}
        </Button>
      ) : null}
    </>
  );
}

export function EffectFields({ card, blocked }: { card: BandCard; blocked: boolean }): ReactElement | null {
  const spans = useSpans();
  const total = useScoreBands((s) => s.duration);
  const record = useLaidRecord();
  const files = useFilm((s) => s.film?.assets);
  const item = spans.find((e) => e.id === card.cue);
  useEffect(() => () => stopSample(), [card.cue]);
  const choose = (key: string): void => openBandCard({ ...card, cue: key });
  if (!item) {
    const edited = record.fx ?? [];
    if (!spans.length && !edited.length) return null;
    return (
      <div className="flex flex-col gap-1 px-4 pt-2">
        {spans.length > 0 && (
          <SelectInput
            aria-label={uiText('Sound effect')}
            options={[
              { value: '', label: uiText('All sound effects') },
              ...spans.map((span) => ({ value: span.id, label: `${span.from.toFixed(2)}s \u00b7 ${span.event.patch}` })),
            ]}
            value=""
            onChange={choose}
          />
        )}
        {edited
          .filter((edit) => !spans.some((span) => span.id === soundCueId(edit)))
          .map((edit) => (
            <Button
              size="sm"
              variant="ghost"
              key={soundCueId(edit)}
              disabled={blocked}
              onClick={() => adjustSound(edit, null, uiText('Restore sound effect'))}
            >
              {uiText('Restore')} {edit.sound} {'\u00b7'} {edit.scene} {edit.t}s
            </Button>
          ))}
      </div>
    );
  }
  const { cue, event } = item;
  const adjusted = adjustmentFor(record, cue);
  const sounds = new Set([
    cue.sound,
    ...FX_NAMES,
    ...BAND_EFFECTS,
    ...(files ?? []).filter((a) => a.name.endsWith('.sound.mp4')).map((a) => '@' + a.name.slice(0, -10)),
  ]);
  const name = adjusted?.as ?? cue.sound;
  return (
    <div data-effect-fields="" className="flex min-w-0 flex-col gap-2 px-4 py-2">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={() => choose('')}>
          {uiText('All sound effects')}
        </Button>
        <IconButton size="sm" label={uiText('Play sound')} icon={<Play />} onClick={() => void listenToEffect(event)} />
      </div>
      <Row label={uiText('Sound')}>
        <SelectInput
          aria-label={uiText('Sound')}
          value={name}
          options={[...sounds].map((value) => ({ value, label: value, disabled: blocked }))}
          onChange={(as) => adjustSound(cue, { as }, uiText('Swap sound effect'))}
        />
      </Row>
      <Setting
        label={uiText('Start')}
        step={0.1}
        value={item.from}
        min={0}
        max={total - 0.01}
        disabled={blocked}
        commit={(n) => moveEffect(item, n, total)}
      />
      <Setting
        label={uiText('Volume')}
        unit="%"
        step={1}
        value={Math.round((event.level ?? 1) * 100)}
        min={0}
        max={100}
        disabled={blocked}
        commit={(n) => adjustSound(cue, { level: n / 100 }, uiText('Sound effect volume'))}
      />
      <Setting
        label={uiText('Pitch')}
        unit=" st"
        step={1}
        value={event.shift ?? 0}
        min={-12}
        max={12}
        disabled={blocked}
        commit={(n) => adjustSound(cue, { pitch: n }, uiText('Sound effect pitch'))}
      />
      <div className="flex items-center justify-between">
        <Button
          size="sm"
          disabled={!adjusted || blocked}
          variant="ghost"
          icon={<RotateCcw />}
          onClick={() => adjustSound(cue, null, uiText('Reset sound effect'))}
        >
          {uiText('Reset')}
        </Button>
        <IconButton
          size="sm"
          disabled={blocked}
          label={uiText('Delete sound effect')}
          icon={<Trash2 />}
          onClick={() => {
            if (adjustSound(cue, { off: true }, uiText('Delete sound effect'))) openBandCard(null);
          }}
        />
      </div>
    </div>
  );
}
