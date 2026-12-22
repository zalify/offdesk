import { splitScenes, goneSceneIds, parseRecutRecord, parseScenesFile, type FilmClock } from '@openartifactsai/motion-core';
import { useCallback, useEffect, useRef, useState } from 'react';

/** How often a waiting action looks again whether it may run (ms). */
export const READY_POLL_MS = 200;

/**
 * Runs `act` once `ready()` holds: at once, or on a later look. `waiting` hears when a wait starts and when it ends.
 * The result stops a wait that has not run yet.
 */
export function whenReady(ready: () => boolean, act: () => void, waiting?: (on: boolean) => void): () => void {
  if (ready()) {
    act();
    return () => undefined;
  }
  let open = true;
  waiting?.(true);
  const finish = (): void => {
    if (!open) return;
    open = false;
    clearInterval(timer);
    waiting?.(false);
  };
  const timer = setInterval(() => {
    if (!ready()) return;
    finish();
    act();
  }, READY_POLL_MS);
  return finish;
}

export interface ReadyWait {
  /** An action is waiting for the page. */
  waiting: boolean;
  /** Runs `act` once the page is ready; a press while one waits takes its place. */
  press: (act: () => void) => void;
  cancel: () => void;
}

/** {@link whenReady} for a control: what it does waits while `ready` says no, and the control shows it waits. */
export function useWhenReady(ready: () => boolean): ReadyWait {
  const [waiting, setWaiting] = useState(false);
  const check = useRef(ready);
  check.current = ready;
  const stop = useRef<() => void>(() => undefined);
  const cancel = useCallback(() => {
    stop.current();
    stop.current = () => undefined;
  }, []);
  const press = useCallback((act: () => void) => {
    stop.current();
    stop.current = whenReady(() => check.current(), act, setWaiting);
  }, []);
  useEffect(() => cancel, [cancel]);
  return { waiting, press, cancel };
}

/**
 * The parts on show are not yet the scenes `scenes.json` lists (in play order, leaving out hidden ones, a later piece
 * of a split scene goes with that scene). `scenes` and `recut` are the files' JSON, `undefined` when missing.
 */
export function partsBehind(clock: Pick<FilmClock, 'parts'>, scenesJson: unknown, recutJson: unknown): boolean {
  const read = parseScenesFile(scenesJson);
  if (!read.ok) return false;
  const record = parseRecutRecord(recutJson);
  const scenes = splitScenes(read.file.scenes, record);
  const gone = goneSceneIds(record, scenes);
  const listed = scenes.map((scene) => scene.id).filter((id) => !gone.has(id));
  const known = new Set(scenes.map((scene) => scene.id));
  const shown: string[] = [];
  for (const part of clock.parts) {
    if (part.key === null) continue;
    if (known.has(part.key)) shown.push(part.key);
    else if (part.piece === undefined || !(part.piece.from > 0) || !known.has(part.piece.of)) return true;
  }
  return shown.join('\n') !== listed.join('\n');
}
