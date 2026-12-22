/** A preview control. Moving the playhead never edits the design. */
import { useEffect, useState, type ReactNode } from 'react';
import { SliderInput } from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { clockTime, scrubRefusal } from '../lib/video-settings.ts';
import { PRow } from './fields.tsx';

interface VideoTimeProps {
  read: () => HTMLVideoElement | null;
  waiting?: boolean;
  children?: ReactNode;
}

export function VideoTime({ read, waiting = false, children }: VideoTimeProps) {
  const [, tick] = useState(0);
  const video = read();
  useEffect(() => {
    const update = () => tick(n => n + 1);
    if (!video) return;
    const events = ['loadedmetadata', 'timeupdate', 'durationchange', 'seeked', 'emptied', 'error'];
    for (const type of events) video.addEventListener(type, update);
    update();
    return () => { for (const type of events) video.removeEventListener(type, update); };
  }, [video]);

  const duration = video?.duration ?? NaN;
  const why = scrubRefusal({ mounted: !!video, waiting, loaded: !!video?.readyState, duration });
  const time = why ? 0 : Math.min(duration, Math.round(video!.currentTime * 10) / 10);
  const description = why ?? `${clockTime(time)} / ${clockTime(duration)}`;
  return (
    <PRow label={uiText('Time')} title={description}>
      {children}
      <span className="min-w-0 flex-1" title={description}>
        <SliderInput
          aria-label={uiText('Video time')}
          value={time}
          valueText={value => why ?? uiFormat`${clockTime(value)} elapsed, ${clockTime(duration)} total`}
          min={0}
          max={why ? 1 : duration}
          step={0.1}
          keyStep={1}
          disabled={why !== null}
          onChange={value => {
            if (why || !video || read() !== video) return;
            video.currentTime = value;
            tick(n => n + 1);
          }}
        />
      </span>
      <span className="shrink-0 text-[11px] tabular-nums text-chrome-muted">{why ? '\u2013:\u2013\u2013' : clockTime(time)}</span>
    </PRow>
  );
}
