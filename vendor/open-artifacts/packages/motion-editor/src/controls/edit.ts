import { uiText } from '../i18n/labels.ts';
import { useMemo } from 'react';
import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  SCENES_MODULE,
  TUNED_MODULE,
  WHOLE_FILM,
  KEY_COUNT,
  MAX_FILM_SECONDS,
  controlBoard,
  filmModule,
  placeKey,
  setControl,
  tuningText,
  type ControlBoard,
  type ControlSetting,
  type FilmControl,
  type MotionKey,
  type SliderField,
  type Tuning,
} from '@openartifactsai/motion-core';
import { filmEngine } from '../engine/engine-context.ts';
import { pushUndo, type UndoDeclined } from '../engine/undo.ts';
import { KeyAxis, type KeyMark } from './key-time.ts';
import { selectParts, useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { recordText, refusesLaterRecord, writeRecord } from '../tweaks/record-documents.ts';
import { pause, seekTo } from '../engine/actions.ts';

interface ControlView {
  focus: { scope: string; id: string } | null;
  preview: { scenes: string; text: string | null; saved: string | null } | null;
}

export const useControls = create<ControlView>()(() => ({ focus: null, preview: null }));

export function useBoard(): ControlBoard {
  const film = useFilm((s) => s.film);
  const draft = useControls((s) => s.preview);
  return useMemo(() => {
    const text = film && filmModule(film, SCENES_MODULE)?.text;
    const saved = film && filmModule(film, TUNED_MODULE)?.text;
    return controlBoard(text, draft && draft.scenes === text && (saved ?? null) === draft.saved ? draft.text : saved);
  }, [film, draft]);
}

export function cancelTuning(): void {
  if (!useControls.getState().preview) return;
  useControls.setState({ preview: null });
  filmEngine()?.stage.tune(recordText(TUNED_MODULE));
}

export function useAxis(): KeyAxis {
  const parts = useFilm(selectParts);
  return useMemo(() => new KeyAxis(parts), [parts]);
}

export function goToKey(time: number): void {
  pause();
  seekTo(time);
}

const stale = uiText('The animation is still updating. Try again in a moment.');

function change(text: string | null, expected: string | null): UndoDeclined | undefined {
  const working = useWorking.getState();
  if (!editingShown(working) || working.activity === 'working') return { said: stale, keep: true };
  if (recordText(TUNED_MODULE) !== expected) return { said: uiText('The controls have changed since.'), keep: false };
  if (!writeRecord(TUNED_MODULE, text)) return { said: null, keep: true };
  filmEngine()?.stage.tune(text);
  return;
}

function notify(message: string): false {
  toast.add({ title: message });
  return false;
}

export function saveTuning(rows: Tuning[], label: string, preview = false): boolean {
  const film = useFilm.getState().film;
  const scenes = film && filmModule(film, SCENES_MODULE)?.text;
  const saved = recordText(TUNED_MODULE);
  const current = useControls.getState().preview;
  if (!film || !scenes || (current && (current.saved !== saved || current.scenes !== scenes))) {
    cancelTuning();
    return preview ? false : notify(stale);
  }
  if (refusesLaterRecord(TUNED_MODULE, 'values')) return false;
  const text = tuningText(rows);
  const board = controlBoard(scenes, text);
  if (board.error) {
    cancelTuning();
    if (preview) return false;
    return notify(
      board.error === 'short'
        ? uiText('A scene can\u2019t be shorter than half a second.')
        : uiText('An animation can\u2019t be longer than {0} hours.', MAX_FILM_SECONDS / 3600),
    );
  }
  if (preview) {
    useControls.setState({ preview: { scenes, saved, text } });
    filmEngine()?.stage.tune(text);
    return true;
  }
  useControls.setState({ preview: null });
  if (saved === text) {
    filmEngine()?.stage.tune(text);
    return true;
  }
  const failure = change(text, saved);
  if (failure) {
    filmEngine()?.stage.tune(saved);
    return failure.said ? notify(failure.said) : false;
  }
  pushUndo({
    label,
    undid: uiText('Control change undone'),
    redid: uiText('Control change redone'),
    undo: () => change(saved, text),
    redo: () => change(text, saved),
  });
  return true;
}

export function editSetting(board: ControlBoard, scope: string, field: FilmControl, setting: ControlSetting, preview = false): boolean {
  const values = setControl(board.tuning, scope, field, setting);
  return saveTuning(values, field.label, preview);
}

export function resetFields(board: ControlBoard, scope: string, fields: FilmControl[]): void {
  const removed = new Set(fields.map((item) => item.id));
  if (
    saveTuning(
      board.tuning.filter((entry) => entry.scene !== scope || !removed.has(entry.id)),
      uiText('Reset controls'),
    )
  )
    announce(uiText('Controls reset'));
}

export function spread(rows: Tuning[]): void {
  if (saveTuning(rows, uiText('Use in every scene'))) announce(uiText('Used in every scene'));
}

export function focusField(scope: string, id: string): void {
  const old = useControls.getState().focus;
  if (old?.scope !== scope || old.id !== id) useControls.setState({ focus: { scope, id } });
}

export function updateKey(
  board: ControlBoard,
  scope: string,
  field: SliderField,
  keys: MotionKey[],
  time: number,
  index: number,
  value: number,
  action: 'toggle' | 'value',
  preview = false,
): boolean {
  const removing = action === 'toggle' && index !== -1;
  if (index === -1 && keys.length >= KEY_COUNT) {
    return preview ? false : notify(uiText('A control can hold up to {0} keyframes. Remove one to add another.', KEY_COUNT));
  }
  const next = removing ? keys.filter((_, i) => i !== index) : placeKey(keys, index, keys[index]?.[0] ?? time, value);
  const ok = editSetting(board, scope, field, { value: next.at(-1)?.[1] ?? keys[index]?.[1] ?? value, keys: next }, preview);
  if (ok && !preview && (action === 'toggle' || index < 0))
    announce(removing ? uiText('Keyframe removed, {0}', field.label) : uiText('Keyframe added, {0}', field.label));
  return ok;
}

/** A group can move several controls at once. Always derive the preview and final write from the same starting values. */
export function moveKeys(board: ControlBoard, axis: KeyAxis, marks: KeyMark[], time: number, mode: 'seek' | 'preview' | 'commit'): void {
  const first = marks[0];
  if (!first) return;
  const [from, to] = axis.limits(marks);
  if (from > to) return;
  const target = Math.min(to, Math.max(from, time));
  let rows = board.tuning;
  let seek = first.seek;
  for (const mark of marks) {
    const at = axis.move(mark, target);
    if (mark === first) seek = axis.project(mark.scope, at)?.seek ?? seek;
    if (at === mark.keys[mark.index]![0]) continue;
    const keys = placeKey(mark.keys, mark.index, at, mark.keys[mark.index]![1]);
    rows = setControl(rows, mark.scope, mark.field, { value: keys.at(-1)![1], keys });
  }
  if (rows === board.tuning) cancelTuning();
  else if (!saveTuning(rows, uiText('Keyframes, {0}', first.field.label), mode === 'preview')) return;
  if (mode === 'seek') goToKey(seek);
}
