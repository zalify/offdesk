import type { ReactElement } from 'react';
import { Volume2, VolumeOff } from 'lucide-react';
import { SliderInput, type SliderLook } from '@openartifactsai/ui';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { setVolume, toggleMuted } from '../engine/actions.ts';
import { usePlayback } from '../stores/playback.ts';
import { usePopupSide } from './placement.ts';
import * as words from './words.ts';

const VOLUME_SLIDER_LOOK: SliderLook = {
  root: 'group/slider flex w-full items-center data-[disabled]:opacity-40',
  control: 'relative flex h-6 w-full cursor-pointer touch-none select-none items-center',
  track: 'relative h-5 w-full rounded-[6px] bg-[var(--vid-slider-track)]',
  indicator: 'h-full rounded-[6px] bg-[var(--vid-slider-fill)]',
  thumb:
    'h-5 w-4 rounded-[6px] border border-[var(--vid-slider-handle-ring)] bg-[var(--vid-slider-handle)] shadow-[0_0_12px_var(--vid-slider-handle-depth)] outline-none transition-transform duration-100 ease-out data-[dragging]:scale-[1.08] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-chrome-focus',
};

/** Mute (M) and, on hover or focus, the volume slider. */
export function VolumeControl(): ReactElement {
  const muted = usePlayback((s) => s.muted);
  const volume = usePlayback((s) => s.volume);
  const tipSide = usePopupSide();
  const silent = muted || volume === 0;
  const icon = silent ? <VolumeOff /> : <Volume2 />;
  return (
    <div className="group flex items-center">
      <ToolButton label={silent ? words.UNMUTE : words.MUTE} shortcut="M" size="lg" tipSide={tipSide} icon={icon} onClick={toggleMuted} />
      <div
        data-volume-slider=""
        className="w-0 overflow-hidden opacity-0 transition-[width,opacity] duration-150 ease-out group-focus-within:w-20 group-focus-within:opacity-100 group-hover:w-20 group-hover:opacity-100"
      >
        <div className="w-20 px-2 py-0.5">
          <SliderInput
            value={silent ? 0 : Math.round(volume * 100)}
            min={0}
            max={100}
            step={5}
            unit="%"
            thumbAlignment="edge-client-only"
            look={VOLUME_SLIDER_LOOK}
            aria-label={words.VOLUME}
            onChange={(value) => setVolume(value / 100)}
          />
        </div>
      </div>
    </div>
  );
}
