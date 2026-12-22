import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { useState, type ReactElement } from 'react';
import { Check, Music2, Volume2, VolumeX } from 'lucide-react';
import { Button, Popover, toast } from '@openartifactsai/ui';
import { CLIP_MUSIC_MODULE, musicKey, musicReport, type MusicReview } from '@openartifactsai/motion-core';
import { seekTo } from '../engine/actions.ts';
import { useFilm } from '../stores/film.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { chooseMusic, currentChoice, useHeard } from './check.ts';

export function useHasClipMusic(): boolean {
  return useFilm(({ film }) => {
    if (!videoFlags().musicCheck || !film) return false;
    const report = musicReport(film.modules.find((m) => m.name === CLIP_MUSIC_MODULE)?.text);
    return film.assets.some((asset) => report.get(musicKey(asset.ref))?.music);
  });
}

export function ClipMusic(): ReactElement | null {
  const [open, setOpen] = useState(false);
  const film = useFilm((s) => s.film);
  const at = useHeard((s) => s.start);
  const report = musicReport(film?.modules.find((m) => m.name === CLIP_MUSIC_MODULE)?.text);
  if (!film || !report.size) return null;
  const found = new Set<string>();
  const clips = film.assets.flatMap((asset) => {
    const key = musicKey(asset.ref);
    const state = report.get(key);
    if (!state?.music || found.has(key)) return [];
    found.add(key);
    return [{ ...asset, at: at.get(key), choice: currentChoice(state) }];
  });
  if (!clips.length) return null;
  const pending = clips.filter((c) => !c.choice).length;
  const label = clips.length === 1 ? uiText('Music in 1 clip') : uiText('Music in {0} clips', clips.length);
  function change(ref: string, choice: MusicReview['choice']): void {
    if (chooseMusic(ref, choice))
      toast.add({
        title:
          choice === 'muted'
            ? uiText('Clip sound muted')
            : choice === 'rights'
              ? uiText('Rights confirmed for this film')
              : uiText('Clip sound enabled'),
      });
  }
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      className="w-[min(340px,calc(100vw-20px))] p-3"
      trigger={
        <button
          type="button"
          data-clip-music=""
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2 text-xs font-medium hover:bg-chrome-hover aria-expanded:bg-chrome-hover"
          aria-label={pending ? uiText('{0}, {1} to review', label, pending) : label}
        >
          <Music2 size={15} />
          <span className="hidden sm:inline">{uiText('Clip music')}</span>
          {pending > 0 && <span className="rounded-full bg-amber-500/20 px-1.5 text-[11px] tabular-nums">{pending}</span>}
        </button>
      }
    >
      <section data-clip-music-list="" className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="text-xs text-fg-muted">{uiText('These clips may contain music. Keep the sound only if you have permission to use it.')}</p>
        <ul className="max-h-[min(56dvh,430px)] divide-y divide-line overflow-y-auto">
          {clips.map(({ name, ref, at: time, choice }) => (
            <li className="space-y-2 py-3" key={ref}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium" title={name}>
                  {name}
                </span>
                {time !== undefined && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      seekTo(time);
                      setOpen(false);
                    }}
                  >
                    {formatPlaybackTime(time)}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => change(ref, choice === 'muted' ? undefined : 'muted')}>
                  {choice === 'muted' ? <Volume2 /> : <VolumeX />}
                  {choice === 'muted' ? uiText('Turn sound back on') : uiText('Mute clip sound')}
                </Button>
                {choice === 'rights' ? (
                  <span className="inline-flex items-center gap-1 text-xs">
                    <Check size={14} />
                    {uiText('Rights confirmed')}
                  </span>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => change(ref, 'rights')}>
                    {uiText('I have the rights')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </Popover>
  );
}
