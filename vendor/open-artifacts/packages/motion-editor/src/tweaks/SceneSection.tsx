import { videoFlags } from '../host/flags.ts';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { EyeOff, RotateCcw } from 'lucide-react';
import { ChromeButton, ToolButton } from '@openartifactsai/editor-kit/react';
import { announce } from '@openartifactsai/editor-kit';
import { CommitInput, ScrubNumberField, SelectInput, type Option } from '@openartifactsai/ui';
import { FoldSection } from '../panels/FoldSection.tsx';
import { numberLimitMessage } from '@openartifactsai/ui/number-entry';
import {
  ENTER_CHOICES,
  EMPTY_RECUT_RECORD,
  MAX_SCENE_NAME_CHARS,
  SCENE_DURATION_STEP,
  SCENE_SETTINGS,
  SCENE_SPEED_SMALL_STEP,
  SCENE_SPEED_STEP,
  partRecut,
  sceneLengthAtSpeed,
  sceneSpeedRange,
  shownSceneSpeed,
  type SceneLengthRange,
  type ClockPart,
  type EnterChoice,
} from '@openartifactsai/motion-core';
import { ClipRows } from '../clips/ClipRows.tsx';
import { TakeCaptionRows } from '../captions/TakeCaptions.tsx';
import { TrimRows } from '../recut/TrimRows.tsx';
import { hideScene, sceneEntrance, setSceneEnter, setSceneLength, setSceneName, setSceneSpeed } from '../recut/actions.ts';
import { roundTenths, sceneLengthBounds, stableSceneKey } from '../recut/bounds.ts';
import * as recutWords from '../recut/words.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { PanelRow } from './PanelSection.tsx';
import * as words from './words.ts';

function Reset({ label, shown, off, onReset }: { label: string; shown: boolean; off: boolean; onReset: () => void }): ReactElement {
  if (!shown) return <span className="size-8 shrink-0" />;
  return <ToolButton label={label} tipSide="left" size="md" disabled={off} icon={<RotateCcw />} onClick={onReset} />;
}

const SPEED_QUIET_MS = 500;
const speedText = (speed: number): string => `${new Intl.NumberFormat().format(speed)}×`;

/**
 * The scene's pace as a number: typed, or stepped by 0.05 (0.01 with Alt). A burst of steps is written once the keys
 * have rested for half a second; a speed past what the scene's length allows is held there and said.
 */
function SpeedField({ index, filmDur, playDur, lengths, off }: { index: number; filmDur: number; playDur: number; lengths: SceneLengthRange; off: boolean }): ReactElement {
  const [typed, setTyped] = useState<{ speed: number; waiting: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const range = sceneSpeedRange(filmDur, lengths);
  const write = (speed: number): void => {
    timer.current = null;
    setTyped({ speed, waiting: false });
    void setSceneSpeed(index, speed);
  };
  const flush = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (timer.current === null) return;
      clearTimeout(timer.current);
      flush.current?.();
    },
    [],
  );
  const commit = (speed: number): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    setTyped({ speed, waiting: true });
    flush.current = () => void setSceneSpeed(index, speed);
    timer.current = setTimeout(() => write(speed), SPEED_QUIET_MS);
  };
  const keeps = typed !== null && (typed.waiting || Math.abs(sceneLengthAtSpeed(filmDur, lengths, typed.speed) - playDur) < 1e-3);
  return (
    <ScrubNumberField
      aria-label={words.SPEED}
      className="min-w-0 flex-1"
      value={keeps ? typed.speed : shownSceneSpeed(filmDur, playDur)}
      unit="×"
      step={SCENE_SPEED_STEP}
      smallStep={SCENE_SPEED_SMALL_STEP}
      precision={2}
      min={range.min}
      max={range.max}
      disabled={off}
      strict
      onLimit={(limits) => announce(numberLimitMessage(limits, { name: words.SPEED, format: speedText }))}
      onCommit={commit}
    />
  );
}

/** How the scene comes on after the one before: the film's own entrance is marked as the agent's pick. */
function TransitionPicker({ index, off }: { index: number; off: boolean }): ReactElement | null {
  useFilm((s) => s.records.recut);
  useFilm((s) => s.scenes);
  const agent = useWorking((s) => s.name);
  const entrance = sceneEntrance(index);
  if (entrance === null) return null;
  const options: Option<EnterChoice>[] = ENTER_CHOICES.map((choice) => ({
    value: choice,
    label: (
      <span className="flex w-full items-baseline justify-between gap-3">
        <span>{recutWords.ENTER_NAMES[choice]}</span>
        {choice === entrance.own ? <span className="text-[11px] text-chrome-muted">{recutWords.agentsPick(agent)}</span> : null}
      </span>
    ),
    title: recutWords.ENTER_NAMES[choice],
  }));
  return (
    <PanelRow label={recutWords.TRANSITION} whole>
      <SelectInput
        aria-label={recutWords.TRANSITION}
        className="min-w-0 flex-1"
        value={entrance.now}
        options={off ? options.map((option) => ({ ...option, disabled: true })) : options}
        onChange={(value) => void setSceneEnter(index, value === entrance.own ? null : value)}
      />
    </PanelRow>
  );
}

/** The scene on show: its name, how long it plays, and its pace. `off` while the film plays. */
export function SceneSection({ parts, index, off }: { parts: readonly ClockPart[]; index: number; off: boolean }): ReactElement | null {
  const recut = useFilm((s) => s.records.recut);
  const part = parts[index];
  const bounds = sceneLengthBounds(parts, index);
  if (part === undefined || bounds === null) return null;
  const byHand = partRecut(recut ?? EMPTY_RECUT_RECORD, parts, index);
  const key = stableSceneKey(part, index);
  return (
    <FoldSection fold="scene" title={words.SCENE}>
      <PanelRow label={words.NAME}>
        <CommitInput
          key={key}
          aria-label={words.NAME}
          value={part.label}
          maxLength={MAX_SCENE_NAME_CHARS}
          disabled={off}
          className="min-w-0 flex-1"
          onCommit={(name) => setSceneName(index, name.trim() === '' ? null : name)}
        />
        <Reset label={words.RESET_NAME} shown={byHand.name !== null} off={off} onReset={() => setSceneName(index, null)} />
      </PanelRow>
      <PanelRow label={words.LENGTH}>
        <span className="contents" data-scene-length="">
        <ScrubNumberField
          key={key}
          aria-label={words.LENGTH}
          className="min-w-0 flex-1"
          value={roundTenths(part.playDur)}
          unit={words.SECONDS_UNIT}
          step={SCENE_DURATION_STEP}
          largeStep={1}
          precision={1}
          min={bounds.min}
          max={bounds.max}
          disabled={off}
          onCommit={(seconds) => void setSceneLength(index, seconds)}
        />
        </span>
        <Reset label={words.RESET_LENGTH} shown={byHand.dur !== null} off={off} onReset={() => void setSceneLength(index, null)} />
      </PanelRow>
      <PanelRow label={words.SPEED}>
        <SpeedField key={key} index={index} filmDur={part.filmDur} playDur={part.playDur} lengths={bounds} off={off} />
        <span className="size-8 shrink-0" />
      </PanelRow>
      {videoFlags().transitions && <TransitionPicker index={index} off={off} />}
      {videoFlags().trimClips && <ClipRows sceneId={part.key} number={index + 1} off={off} />}
      {videoFlags().clipCaptions && <TakeCaptionRows off={off} />}
      <TrimRows index={index} off={off} />
      {videoFlags().hideScenes && part.key !== null && parts.length > 1 ? (
        <div className="flex px-3 pt-1">
          <ChromeButton disabled={off} onClick={() => hideScene(index)}>
            <EyeOff className="size-4" />
            {recutWords.HIDE_SCENE}
          </ChromeButton>
        </div>
      ) : null}
    </FoldSection>
  );
}

/** Where focus goes when the scene's rows go away with it inside them: the layer list's own stop, else the next section's heading. */
const FOCUS_AFTER_ROWS = ['[data-video-tweaks] [role="treeitem"][tabindex="0"]', '[data-video-tweaks] [data-ui-section-head] > button'];
const POPUP = '[role="listbox"], [role="menu"], [role="dialog"]';

/**
 * Holds the scene's rows. When they go away (the agent starts working, comments come on, the playhead leaves the
 * scenes) with focus in them, or in a list one of them opened, focus moves to a fixed place in the panel instead of
 * being lost.
 */
export function SceneRowsFocus({ children }: { children: ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rows = box.current;
    if (rows === null) return;
    let held: Element | null = null;
    const focused = (event: FocusEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && rows.contains(target)) held = target;
      else if (target !== null && target.closest(POPUP) !== null) held = rows.querySelector('[aria-expanded="true"]') ?? null;
      else held = null;
    };
    const handOff = (): void => {
      const active = document.activeElement;
      if (!document.hasFocus() || (active !== null && active !== document.body && active.isConnected)) return;
      for (const selector of FOCUS_AFTER_ROWS) {
        const target = document.querySelector<HTMLElement>(selector);
        target?.focus({ preventScroll: true });
        if (target !== null && document.activeElement === target) {
          target.scrollIntoView?.({ block: 'nearest' });
          return;
        }
      }
    };
    const changed = new MutationObserver(() => {
      if (held === null || held.isConnected) return;
      held = null;
      setTimeout(handOff, 0);
    });
    changed.observe(rows, { childList: true, subtree: true });
    document.addEventListener('focusin', focused, true);
    return () => {
      changed.disconnect();
      document.removeEventListener('focusin', focused, true);
    };
  }, []);
  return (
    <div ref={box} className="contents" data-scene-rows="">
      {children}
    </div>
  );
}
