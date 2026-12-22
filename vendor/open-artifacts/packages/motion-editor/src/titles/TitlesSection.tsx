import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Eye, EyeOff, Lock, LockOpen, Plus, Trash2 } from 'lucide-react';
import { IconButton, NumberInput, SwitchInput, cn, isComposingKey } from '@openartifactsai/ui';
import { FoldSection } from '../panels/FoldSection.tsx';
import { unfoldSection } from '../panels/folds.ts';
import { MAX_HAND_TITLE_LENGTH, MAX_HAND_TITLE_SIZE, MIN_HAND_TITLE_SIZE, NEW_TITLE, type HandTitle, type TitleInk, type TitlePart } from '@openartifactsai/motion-core';
import { pause } from '../engine/actions.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { addTitle, currentInks, pickTitle, previewTitle, removeTitle, setTitle, settleTitle } from './actions.ts';
import { useSceneTitles, useTitleParts, useTitles } from './store.ts';
import { TitleTimes } from './TitleTimes.tsx';
import * as words from './words.ts';
import * as objectWords from '../objects/words.ts';

/** Asks whose focus was given already, so a row that mounts again does not take it twice. */
const focusedAsks = new Set<number>();

/** Puts the focus on the Titles section's add button (a deleted title's row is gone). */
export function focusAddTitle(): void {
  document.querySelector<HTMLElement>('[data-title-add]')?.focus();
}

/** Characters a field may hold: the title's limit counts an emoji as one, the field counts it as two. */
const fieldLength = (text: string): number => MAX_HAND_TITLE_LENGTH + text.length - Array.from(text).length;

function TitleWords({ title, number, off }: { title: HandTitle; number: number; off: boolean }): ReactElement {
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const asked = useTitles((s) => (s.picked === title.id ? s.asked : null));
  useEffect(() => {
    if (asked === null || focusedAsks.has(asked)) return;
    focusedAsks.add(asked);
    const input = field.current;
    input?.focus();
    // New words are picked to be typed over; words already typed (on the veil) are typed on.
    if (input?.value === NEW_TITLE.text) input.select();
    else input?.setSelectionRange(input.value.length, input.value.length);
  }, [asked]);
  const commit = (): void => {
    const typed = draftRef.current;
    draftRef.current = null;
    if (typed !== null) setTitle(title.id, { text: typed });
    setDraft(null);
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  // A row that goes while its words are typed keeps them.
  useEffect(() => () => commitRef.current(), []);
  const value = draft ?? title.text;
  return (
    <input
      ref={field}
      type="text"
      dir="auto"
      aria-label={words.titleNumber(number)}
      disabled={off}
      value={value}
      maxLength={fieldLength(value)}
      className={cn(
        'h-[26px] min-w-0 flex-1 rounded-[5px] bg-chrome-field px-2 text-[13px] leading-4 text-chrome-fg ring-1 ring-chrome-ring outline-none',
        'focus:ring-2 focus:ring-chrome-focus disabled:opacity-50',
      )}
      onChange={(event) => {
        const typed = event.target.value;
        if (typed === title.text) {
          setDraft(null);
          previewTitle(title.id, null);
        } else {
          setDraft(typed);
          previewTitle(title.id, { text: typed });
        }
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) {
          event.stopPropagation();
          return;
        }
        if (event.key === 'Escape' && draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          draftRef.current = null;
          setDraft(null);
          previewTitle(title.id, null);
        } else if (event.key === 'Enter') commit();
      }}
    />
  );
}

/** Arrow keys move along the swatches: right and down to the next, left and up to the one before. */
const SWATCH_STEPS: Partial<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

function InkSwatches({ title, inks, off }: { title: HandTitle; inks: readonly TitleInk[]; off: boolean }): ReactElement {
  const offered = inks.some((ink) => ink.name === title.ink) || !title.ink.startsWith('#') ? inks : [...inks, { name: title.ink, value: title.ink }];
  const on = offered.findIndex((ink) => ink.name === title.ink);
  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = SWATCH_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const count = radios.length;
    const here = radios.findIndex((radio) => radio === event.target);
    const swatch = count === 0 ? undefined : radios[(((here + step) % count) + count) % count];
    if (swatch === undefined) return;
    swatch.focus();
    swatch.click();
  };
  return (
    <div className="flex items-center justify-between gap-2">
      <span className={cn('text-xs text-chrome-muted', off && 'opacity-50')}>{words.COLOR}</span>
      <div role="radiogroup" aria-label={words.COLOR} className="flex flex-wrap gap-1" onKeyDown={move}>
        {offered.map((ink, index) => {
          const name = words.INK_NAMES[ink.name] ?? ink.value.toUpperCase();
          return (
            <button
              key={ink.name}
              type="button"
              role="radio"
              aria-checked={index === on}
              aria-label={name}
              title={name}
              tabIndex={index === on || (on < 0 && index === 0) ? 0 : -1}
              disabled={off}
              data-title-ink={ink.name}
              className={cn(
                'size-5 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.2)] outline-none ring-offset-1 ring-offset-chrome focus-visible:ring-2 focus-visible:ring-chrome-focus disabled:opacity-50',
                index === on && 'ring-2 ring-chrome-fg',
              )}
              style={{ background: ink.value }}
              onClick={() => setTitle(title.id, { ink: ink.name }, undefined, true)}
            />
          );
        })}
      </div>
    </div>
  );
}

function Amount({ label, unit, value, min, max, off, onValue }: { label: string; unit: string; value: number; min: number; max: number; off: boolean; onValue: (value: number) => void }): ReactElement {
  return (
    <label className={cn('flex items-center justify-between gap-2 text-xs text-chrome-muted', off && 'opacity-50')}>
      <span>{label}</span>
      <span className={cn('w-24', off && 'pointer-events-none')}>
        <NumberInput
          aria-label={label}
          unit={unit}
          step={1}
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

type TitleState = 'hide' | 'lock';

/** A title's hide or lock button: shown while that state is on, and after it was just pressed until it loses focus. */
function StateButton({ title, number, state, shown, off, onPress, onLeave }: { title: HandTitle; number: number; state: TitleState; shown: boolean; off: boolean; onPress: () => void; onLeave: () => void }): ReactElement | null {
  const on = state === 'hide' ? title.hidden === true : title.locked === true;
  if (!on && !shown) return null;
  const name = words.titleNumber(number);
  const label = state === 'hide' ? (on ? objectWords.showName(name) : objectWords.hideName(name)) : on ? objectWords.unlockName(name) : objectWords.lockName(name);
  const Icon = state === 'hide' ? (on ? EyeOff : Eye) : on ? Lock : LockOpen;
  return (
    <IconButton
      label={label}
      size="sm"
      icon={<Icon className="size-3.5" />}
      data-title-state={state}
      disabled={off}
      onBlur={onLeave}
      onClick={() => {
        onPress();
        setTitle(title.id, state === 'hide' ? { hidden: !on } : { locked: !on }, state === 'hide' ? (on ? objectWords.SHOWN : objectWords.HIDDEN) : on ? objectWords.UNLOCKED : objectWords.LOCKED);
      }}
    />
  );
}

function TitleRow({ title, number, short, off: playing, inks, parts, locked, at }: { title: HandTitle; number: number; short: number; off: boolean; inks: readonly TitleInk[]; parts: readonly TitlePart[]; locked: boolean; at: number }): ReactElement {
  const picked = useTitles((s) => s.picked === title.id);
  const [pressed, setPressed] = useState<TitleState | null>(null);
  // A locked title keeps its words editable; where it sits, its look and its delete wait until it is unlocked.
  const off = playing || title.locked === true;
  return (
    <div
      role="group"
      aria-label={words.titleNumber(number)}
      data-title-row={title.id}
      className="flex flex-col gap-1.5"
      onFocus={(event) => {
        if (!(event.target instanceof HTMLElement && (event.target.hasAttribute('data-title-delete') || event.target.hasAttribute('data-title-state')))) pickTitle(title.id);
      }}
    >
      <div className="flex w-full min-w-0 items-center gap-1">
        <TitleWords title={title} number={number} off={playing} />
        {(['hide', 'lock'] as const).map((state) => (
          <StateButton key={state} title={title} number={number} state={state} shown={pressed === state} off={playing} onPress={() => setPressed(state)} onLeave={() => setPressed(null)} />
        ))}
        <IconButton
          label={words.deleteTitleNumber(number)}
          size="sm"
          icon={<Trash2 className="size-3.5" />}
          data-title-delete=""
          disabled={off}
          onClick={(event) => {
            if (event.detail > 1) return;
            focusAddTitle();
            removeTitle(title.id);
          }}
        />
      </div>
      {picked ? (
        <>
          <Amount
            label={words.SIZE}
            unit="px"
            value={Math.round(title.size * short)}
            min={Math.ceil(MIN_HAND_TITLE_SIZE * short)}
            max={Math.floor(MAX_HAND_TITLE_SIZE * short)}
            off={off}
            onValue={(px) => setTitle(title.id, { size: px / short }, undefined, true)}
          />
          <InkSwatches title={title} inks={inks} off={off} />
          <label className={cn('flex items-center justify-between gap-2 text-xs text-chrome-muted', off && 'opacity-50')}>
            <span>{words.BACKGROUND}</span>
            <SwitchInput aria-label={words.BACKGROUND} disabled={off} checked={title.label === true} onChange={(checked) => setTitle(title.id, { label: checked })} />
          </label>
          <Amount label={words.X} unit="%" value={Math.round(title.x * 100)} min={0} max={100} off={off} onValue={(x) => setTitle(title.id, { x: x / 100 }, undefined, true)} />
          <Amount label={words.Y} unit="%" value={Math.round(title.y * 100)} min={0} max={100} off={off} onValue={(y) => setTitle(title.id, { y: y / 100 }, undefined, true)} />
          {parts.length > 0 ? <TitleTimes title={title} parts={parts} locked={locked || title.locked === true} at={at} /> : null}
        </>
      ) : null}
    </div>
  );
}

/** Titles under Tweaks: the titles on the scene at the playhead, a row each, and a way to add one. */
export function TitlesSection(): ReactElement | null {
  const { on, mine } = useSceneTitles();
  const asked = useTitles((s) => s.asked);
  useEffect(() => {
    if (asked !== null && !focusedAsks.has(asked)) unfoldSection('titles');
  }, [asked]);
  const meta = useFilm((s) => s.meta);
  const film = useFilm((s) => s.film);
  const recolored = useFilm((s) => s.records.recolored);
  const playing = usePlayback((s) => s.playing);
  const at = usePlayback((s) => s.time);
  const working = useWorking((s) => s.activity === 'working');
  const parts = useTitleParts();
  // The inks follow the film and its color changes.
  const inks = useMemo(() => (on ? currentInks() : []), [on, film, recolored]);
  if (!on || meta === null) return null;
  const short = Math.min(meta.width, meta.height);
  return (
    <div data-testid="animation-titles-section" className="shrink-0">
      <FoldSection fold="titles"
        title={words.TITLES}
        actions={
          <IconButton
            label={words.ADD_TITLE}
            size="sm"
            icon={<Plus className="size-3.5" />}
            data-title-add=""
            onClick={() => {
              pause();
              addTitle();
            }}
          />
        }
      >
        {mine.map((title, index) => (
          <TitleRow key={title.id} title={title} number={index + 1} short={short} off={playing} inks={inks} parts={parts} locked={working || playing} at={at} />
        ))}
      </FoldSection>
    </div>
  );
}
