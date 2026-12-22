/**
 * The waves drawn in the sound rows: a file's sound read once, then bars for the stretch a bar on the row plays.
 */

import { useEffect, useState } from 'react';
import { MOST_FOOTAGE_FILE_BYTES } from '@openartifactsai/motion-audio';
import { originalFile, playbackRef } from '../footage/files.ts';
import { assetBytes } from '../host/assets.ts';
import { useFilm } from '../stores/film.ts';
import { decodeWave, type DecodedWave } from './model.ts';

const decoded = new Map<string, Promise<DecodedWave | null>>();

function decode(ref: string): Promise<DecodedWave | null> {
  let found = decoded.get(ref);
  if (found === undefined) {
    found = (async () => {
      if ((originalFile(ref)?.size ?? 0) > MOST_FOOTAGE_FILE_BYTES) return null;
      const bytes = await assetBytes(ref);
      if (bytes === null || typeof OfflineAudioContext === 'undefined') return null;
      return decodeWave(bytes, new OfflineAudioContext(1, 1, 44_100));
    })().catch(() => null);
    decoded.set(ref, found);
  }
  return found;
}

/** The sound of the film's asset `name`, once read; `null` until then, or when it has none. */
export function useWave(name: string | undefined): DecodedWave | null {
  const asset = useFilm((s) => name && s.film?.assets.find((file) => file.name === name));
  const ref = asset ? playbackRef(asset) : null;
  const [wave, setWave] = useState<{ ref: string; wave: DecodedWave | null } | null>(null);
  useEffect(() => {
    if (ref === null) return;
    let live = true;
    void decode(ref).then((found) => {
      if (live) setWave({ ref, wave: found });
    });
    return () => {
      live = false;
    };
  }, [ref]);
  return wave !== null && wave.ref === ref ? wave.wave : null;
}
