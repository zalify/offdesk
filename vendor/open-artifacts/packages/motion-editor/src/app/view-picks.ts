/**
 * What the person has picked on the picture, for the view context: the film's own thing (`picture`) picked in Layers,
 * a thing they added by hand (`laid.json`) or a title they wrote (`hand-titles.json`), with its box in film pixels.
 */

import { highlightedWords, parseHandTitles, type PickedEntry } from '@openartifactsai/motion-core';
import { shownLaid, useLaidUi } from '../laid/state.ts';
import { useLayers } from '../layers/store.ts';
import { useText } from '../text/text-store.ts';
import { useFilm } from '../stores/film.ts';
import { readTitlesText, useTitles } from '../titles/store.ts';

export interface Picks {
  entries: PickedEntry[];
  box: { x: number; y: number; w: number; h: number } | null;
  /** The part of a text they highlighted while retyping it. */
  highlight: { words: string; at: number } | null;
}

type Box = { x: number; y: number; w: number; h: number };

function around(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function currentPicks(): Picks {
  const meta = useFilm.getState().meta;
  const width = meta?.width ?? 1920;
  const height = meta?.height ?? 1080;
  const entries: PickedEntry[] = [];
  const boxes: Box[] = [];

  let highlight: Picks['highlight'] = null;
  const held = useText.getState().held;
  if (held !== null) {
    entries.push({ id: 'picture', kind: 'text', label: held.text });
    boxes.push(...held.boxes);
    const field = document.activeElement;
    if (field instanceof HTMLTextAreaElement && field.dataset['videoText'] === held.id)
      highlight = highlightedWords(field.value, field.selectionStart, field.selectionEnd);
  }

  const { pickedId, report } = useLayers.getState();
  const row = pickedId === null ? undefined : report?.rows?.find((each) => each.id === pickedId);
  if (row) {
    entries.push({ id: 'picture', kind: row.kind, label: row.texts.join(' ').trim() || row.name });
    if (row.box) {
      const [x, y, w, h] = row.box;
      boxes.push({ x, y, w, h });
    }
  }

  const laidId = useLaidUi.getState().selected;
  const item = laidId === null ? undefined : shownLaid().items.find((each) => each.id === laidId);
  if (item) {
    entries.push({ id: item.id, kind: item.kind, label: item.name ?? item.asset ?? item.kind });
    if (item.box) boxes.push({ x: item.box.x * width, y: item.box.y * height, w: item.box.w * width, h: item.box.h * height });
  }

  const { picked, boxes: titleBoxes, live } = useTitles.getState();
  const text = picked === null ? null : readTitlesText();
  const title = picked === null || text === null ? undefined : live?.id === picked ? live.title : parseHandTitles(text).find((each) => each.id === picked);
  if (title) {
    entries.push({ id: title.id, kind: 'title', label: title.text });
    const size = titleBoxes.get(title.id);
    if (size) boxes.push({ x: title.x * width - size.w / 2, y: title.y * height - size.h / 2, w: size.w, h: size.h });
  }
  return { entries, box: around(boxes), highlight };
}
