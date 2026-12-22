import { uiText } from '../i18n/labels.ts';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Play, Square } from 'lucide-react';
import { changeNarrator } from '@openartifactsai/motion-core';
import { Button, IconButton, SelectInput, toast } from '@openartifactsai/ui';
import { sendAgentRequest } from '../agent/send.ts';
import { pause } from '../engine/actions.ts';
import { assetUrl } from '../host/assets.ts';
import { useFilm } from '../stores/film.ts';
import { useVoiceover } from './store.ts';

/** Preview local samples only. Making new recordings goes through the film's agent. */
export function NarratorPicker({ keys, locked }: { keys: readonly string[]; locked: boolean }): ReactElement | null {
  const group = useFilm((s) => s.meta?.narrators);
  const assets = useFilm((s) => s.film?.assets);
  const [picked, pick] = useState('');
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const asked = useVoiceover((s) => s.asked);
  const first = useVoiceover((s) => s.lines?.[0]?.audio);
  const list = group?.voices ?? [];
  const active = list.find((v) => v.id === picked) ?? list[0];
  const sample = active?.sample ?? (active?.id === group?.voice ? first : null);
  const asset = assets?.find((a) => a.name === sample && a.mime.startsWith('audio/'));
  const url = asset ? assetUrl(asset.ref) : null;
  useEffect(() => {
    setPlaying(false);
    return () => {
      audio.current?.pause();
      audio.current = null;
    };
  }, [url]);
  useEffect(() => {
    pick('');
  }, [group?.voice]);
  if (!active || list.length < 2) return null;
  const play = (): void => {
    if (!url) return;
    const was = audio.current;
    if (was && !was.paused) {
      was.pause();
      setPlaying(false);
      return;
    }
    pause();
    const player = new Audio(url);
    audio.current = player;
    const done = (): void => {
      if (audio.current === player) setPlaying(false);
    };
    player.onended = done;
    setPlaying(true);
    void player.play().catch(() => {
      done();
      toast.add({ title: uiText('Could not play this sample') });
    });
  };
  const record = async (): Promise<void> => {
    const next = changeNarrator(active.id);
    if (!next || locked) return;
    audio.current?.pause();
    setPlaying(false);
    useVoiceover.getState().sent(keys);
    const result = await sendAgentRequest(next);
    if (result !== 'sent') useVoiceover.getState().settled();
  };
  return (
    <div data-narrator="" className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-1 text-[12px]">
        <span>{uiText('Voice')}</span>
        <SelectInput
          className="min-w-0 flex-1"
          aria-label={uiText('Voice')}
          value={active.id}
          options={list.map(({ id }) => ({ value: id, label: id, disabled: asked }))}
          onChange={pick}
        />
        {url && (
          <IconButton
            size="sm"
            label={playing ? uiText('Stop sample') : uiText('Play voice sample')}
            icon={playing ? <Square /> : <Play />}
            onClick={play}
          />
        )}
      </div>
      {active.id !== group?.voice && (
        <Button size="sm" data-narrator-ask="" disabled={locked} onClick={() => void record()}>
          {asked ? uiText('Waiting for the recording\u2026') : uiText('Record all in {0}', active.id)}
        </Button>
      )}
    </div>
  );
}
