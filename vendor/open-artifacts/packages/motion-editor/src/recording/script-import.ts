import { uiText } from '../i18n/labels.ts';
import {
  applyTakeWords,
  isPlainObject,
  LAID_MODULE,
  TAKE_WORDS_MODULE,
  moduleDocumentPath,
  filmModule,
  serializeLaidRecord,
} from '@openartifactsai/motion-core';
import { toast } from '@openartifactsai/ui';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { useComments } from '../comments/comments.ts';
import { changeLaid, laidBlock, laidNow } from '../laid/state.ts';
import { recordText, writeRecord } from '../tweaks/record-documents.ts';
import { filmSource, whenFilmWritten } from '../host/live-film.ts';
import { useVoiceTake, voiceTakeBusy } from './voice-take.ts';

/**
 * A script or transcription can arrive while a film is open. Wait for the current edit to be
 * durable before consuming the input. Undo then takes back the edit without re-importing it.
 */
export function installTakeWords(): () => void {
  let disposed = false;
  let consuming = false;
  let waiting = false;
  let refused: string | null = null;
  async function consume(): Promise<void> {
    if (disposed || consuming || voiceTakeBusy() || laidBlock() !== null) return;
    const { stage, film } = useFilm.getState();
    if (stage !== 'ready' || film === null) return;
    const input = filmModule(film, TAKE_WORDS_MODULE)?.text;
    if (input === undefined || refused === input || input !== recordText(TAKE_WORDS_MODULE)) return;
    let data: unknown;
    try {
      data = JSON.parse(input);
    } catch {
      return;
    }
    if (!isPlainObject(data) || (!isPlainObject(data.script) && !isPlainObject(data.takes))) return;
    consuming = true;
    const path = moduleDocumentPath(TAKE_WORDS_MODULE);
    const pending = filmSource.documents().get(path);
    try {
      const before = laidNow();
      const updated = applyTakeWords(before, data);
      const changed = serializeLaidRecord(before) !== serializeLaidRecord(updated);
      const hasScript = JSON.stringify(before.script) !== JSON.stringify(updated.script);
      if (changed) {
        if (
          changeLaid(hasScript ? uiText('Script') : uiText('Recorded voice captions'), () => updated) === null ||
          (await whenFilmWritten([moduleDocumentPath(LAID_MODULE)])) !== 'saved'
        ) {
          refused = input;
          return;
        }
      }
      if (disposed || filmSource.documents().get(path) !== pending || recordText(TAKE_WORDS_MODULE) !== input || laidBlock() !== null) return;
      if (!writeRecord(TAKE_WORDS_MODULE, null)) refused = input;
      else if (changed) toast.add({ title: hasScript ? uiText('Your script is ready') : uiText('Captions saved') });
    } finally {
      consuming = false;
      if (waiting) {
        waiting = false;
        schedule();
      }
    }
  }
  const schedule = (): void => {
    if (consuming) waiting = true;
    else queueMicrotask(() => void consume());
  };
  const stops = [useFilm.subscribe(schedule), useWorking.subscribe(schedule), useComments.subscribe(schedule), useVoiceTake.subscribe(schedule)];
  schedule();
  return () => {
    disposed = true;
    for (const stop of stops) stop();
  };
}
