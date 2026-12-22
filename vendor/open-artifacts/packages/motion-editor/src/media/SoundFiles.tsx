import { uiText } from '../i18n/labels.ts';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { AudioLines, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@openartifactsai/ui';
import { soundStem, type FilmAsset } from '@openartifactsai/motion-core';
import { pause } from '../engine/actions.ts';
import { assetUrl } from '../host/assets.ts';
import { WAVE_BAR_PX, waveBars, wavePath } from '../laid/model.ts';
import { laidNow } from '../laid/state.ts';
import { useWave } from '../laid/waves.ts';
import { useFilm } from '../stores/film.ts';
import { forgetSound, pickSounds, placeFile, soundInUse, useSoundImport } from './sound-files.ts';

function SoundRow({ file, edit }: { file: FilmAsset; edit: boolean }): ReactElement {
  const wave = useWave(file.name);
  const title = soundStem(file.name) ?? file.name;
  const duration = file.dur ?? (wave ? wave.samples.length / wave.rate : 0);
  const used = soundInUse(file.name, laidNow());
  const path = useMemo(() => (wave ? wavePath(waveBars(wave, 0, duration, 48)) : ''), [wave, duration]);
  const [on, setOn] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const node = audio.current;
    return () => node?.pause();
  }, [file.ref]);
  return (
    <li data-sound-file={file.name} className="flex items-center gap-1">
      <audio ref={audio} preload="none" src={assetUrl(file.ref) ?? undefined} onPlay={() => setOn(true)} onPause={() => setOn(false)} />
      <IconButton
        size="sm"
        label={on ? uiText('Pause {0}', title) : uiText('Listen to {0}', title)}
        icon={on ? <Pause /> : <Play />}
        onClick={() => {
          const node = audio.current;
          if (!node) return;
          if (on) {
            node.pause();
            return;
          }
          pause();
          document.querySelectorAll<HTMLAudioElement>('[data-sound-file] audio').forEach((n) => n.pause());
          node.currentTime = 0;
          void node.play().catch(() => setOn(false));
        }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex justify-between gap-1">
          <span className="truncate" title={title}>
            {title}
          </span>
          <span className="text-chrome-muted tabular-nums">{duration ? duration.toFixed(2) + 's' : '\u2026'}</span>
        </div>
        <svg aria-hidden="true" className="h-4 w-full text-chrome-muted" viewBox={`0 0 ${48 * WAVE_BAR_PX} 1`} preserveAspectRatio="none">
          <path d={path} fill="currentColor" />
        </svg>
      </div>
      {edit && (
        <>
          <IconButton
            size="sm"
            label={uiText('Add {0} at playhead', title)}
            icon={<Plus />}
            disabled={!duration}
            onClick={() => placeFile(file, duration)}
          />
          <IconButton
            size="sm"
            label={used ? uiText('Sound in use') : uiText('Remove {0}', title)}
            icon={<Trash2 />}
            disabled={used}
            onClick={() => forgetSound(file)}
          />
        </>
      )}
    </li>
  );
}
export function SoundFiles({ edit }: { edit: boolean }): ReactElement | null {
  const assets = useFilm((s) => s.film?.assets);
  const importing = useSoundImport((s) => s.active);
  const sounds = assets?.filter((a) => soundStem(a.name) !== null) ?? [];
  if (!edit && !sounds.length) return null;
  return (
    <section aria-label={uiText('Sounds')} className="border-b border-chrome-text/10 px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <AudioLines className="size-3.5" />
          {uiText('Sounds')}
        </h3>
        {edit && (
          <Button variant="ghost" size="sm" disabled={importing !== null} onClick={() => pickSounds(false)}>
            {uiText('Import sound')}
          </Button>
        )}
      </div>
      {importing !== null && (
        <p role="status" className="truncate py-2 text-chrome-muted">
          {uiText('Adding')} {importing}
          {'\u2026'}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {sounds.map((file) => (
          <SoundRow file={file} edit={edit} key={file.name} />
        ))}
      </ul>
    </section>
  );
}
