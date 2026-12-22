import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { useRef, type ReactElement } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { ChromeButton, Tip, ToolButton } from '@openartifactsai/editor-kit/react';
import type { ClockPart } from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { pause, seekTo } from '../engine/actions.ts';
import { recordsWithChanges } from '../engine/records.ts';
import { LaidPanel } from '../laid/LaidSection.tsx';
import { useLaidInPanel } from '../laid/state.ts';
import { LayersSection } from '../layers/LayersSection.tsx';
import { useKeyFocus } from '../panels/key-focus.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { TextSection } from '../text/TextSection.tsx';
import { useText } from '../text/text-store.ts';
import { TitlesSection } from '../titles/TitlesSection.tsx';
import { ScriptSection } from '../recording/ScriptSection.tsx';
import { VoiceoverSection } from '../voiceover/VoiceoverSection.tsx';
import { resetAllChanges } from './reset-all.ts';
import { ControlGroups } from '../controls/ControlGroups.tsx';
import { HiddenScenes } from './HiddenScenes.tsx';
import { SceneRowsFocus, SceneSection } from './SceneSection.tsx';
import { SceneDescSection } from '../clips/PhotoDescRow.tsx';
import { SaidSection } from '../captions/SaidSection.tsx';
import { hasScenes, partAt, sceneStep } from './scene-place.ts';
import * as words from './words.ts';

const NO_PARTS: readonly ClockPart[] = [];

function stepScene(parts: readonly ClockPart[], index: number, by: number): void {
  const to = sceneStep(parts, index, by);
  if (to === null) return;
  pause();
  seekTo(to.time);
}

function SceneNavigation({ parts, index }: { parts: readonly ClockPart[]; index: number }): ReactElement {
  const title = useFilm((s) => s.film?.meta?.title ?? '');
  const placed = index >= 0;
  const heading = useRef<HTMLHeadingElement>(null);
  useKeyFocus(() => heading.current, useText((s) => s.waiting));
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-chrome-line pr-1 pl-4">
      <div className="flex min-w-0 flex-1 flex-col">
        <h2
          ref={heading}
          tabIndex={-1}
          className="truncate rounded-sm text-xs font-medium text-chrome-fg outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus"
          data-video-tweaks-head=""
        >
          {placed ? words.sceneOf(index + 1, parts.length) : words.ON_SCREEN_NOW}
        </h2>
        {title !== '' ? <span className="truncate text-[11px] text-chrome-muted">{title}</span> : null}
      </div>
      {placed ? (
        <>
          <ToolButton label={words.PREVIOUS_SCENE} size="md" disabled={index <= 0} icon={<ChevronLeft />} onClick={() => stepScene(parts, index, -1)} />
          <ToolButton
            label={words.NEXT_SCENE}
            size="md"
            disabled={index >= parts.length - 1}
            icon={<ChevronRight />}
            onClick={() => stepScene(parts, index, 1)}
          />
        </>
      ) : null}
    </div>
  );
}

function ResetAll(): ReactElement | null {
  const shown = useFilm((s) => s.stage === 'ready' && recordsWithChanges(s.records).length > 0);
  const paused = usePlayback((s) => !s.playing);
  const writable = useWorking(editingShown);
  const agent = useWorking((s) => s.name);
  if (!shown || !paused || !writable) return null;
  return (
    <div className="flex px-3 py-3">
      <Tip label={words.resetAllTip(agent)} side="top">
        <ChromeButton onClick={() => void resetAllChanges()}>
          <RotateCcw className="size-4" />
          {words.RESET_ALL}
        </ChromeButton>
      </Tip>
    </div>
  );
}

export function ControlsPanel(): ReactElement {
  const parts = useFilm((s) => s.clock?.parts ?? NO_PARTS);
  const index = usePlayback((s) => partAt(parts, s.time));
  const enabled = useWorking((s) => editingShown(s) && s.activity !== 'working');
  const comments = useComments((s) => s.on);
  const part = parts[index];
  return (
    <div className="flex min-h-full flex-col" data-motion-controls="">
      <SceneNavigation parts={parts} index={index} />
      {part && enabled && !comments ? (
        <ControlGroups part={part} index={index} />
      ) : (
        <div className="p-4 text-xs text-chrome-muted">
          {comments ? uiText('Leave comment mode to change the animation.') : uiText('Nothing to tweak here right now.')}
        </div>
      )}
      <ResetAll />
    </div>
  );
}

/** Properties: the scene on show (name, length, pace), its text, its layers (not in full screen), the voiceover, and a way to take it all back. */
export function TweaksPanel(): ReactElement {
  const parts = useFilm((s) => s.clock?.parts ?? NO_PARTS);
  const sceneFile = useFilm((s) => s.scenes !== null);
  const scenes = hasScenes(parts.length, sceneFile);
  const index = usePlayback((s) => (scenes ? partAt(parts, s.time) : -1));
  const playing = usePlayback((s) => s.playing);
  const commentsOn = useComments((s) => s.on);
  const writable = useWorking(editingShown);
  const fullscreen = useUi((s) => s.fullscreen);
  const laidOn = useLaidInPanel();
  if (laidOn)
    return (
      <div className="flex min-h-full flex-col" data-video-tweaks="">
        <LaidPanel />
        <ResetAll />
      </div>
    );
  return (
    <div className="flex min-h-full flex-col" data-video-tweaks="">
      <SceneNavigation parts={parts} index={index} />
      <SceneRowsFocus>
        {index >= 0 && !commentsOn && writable ? (
          <>
            <SceneSection parts={parts} index={index} off={playing} />
            {videoFlags().clipCaptions && parts[index]?.key ? <SaidSection key={parts[index].key} sceneId={parts[index].key} off={playing} /> : null}
            <SceneDescSection sceneId={parts[index]?.key ?? null} off={playing} />
          </>
        ) : null}
      </SceneRowsFocus>
      {videoFlags().hideScenes && <HiddenScenes />}
      {videoFlags().titles && <TitlesSection />}
      <TextSection />
      {!fullscreen && videoFlags().layers && <LayersSection />}
      {videoFlags().script && <ScriptSection />}
      {videoFlags().voiceover && <VoiceoverSection />}
      <ResetAll />
    </div>
  );
}
