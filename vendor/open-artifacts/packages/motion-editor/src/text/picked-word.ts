import type { EditableWord, TextBox } from '@openartifactsai/motion-core';
import type { LayerBox, LayerRow } from '@openartifactsai/motion-stage';

const bare = (text: string): string => text.replace(/\s+/g, '');
function middleIn(box: TextBox, area: LayerBox | null): boolean {
  if (area === null) return false;
  const [x, y, w, h] = area;
  const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
  return mx >= x && mx <= x + w && my >= y && my <= y + h;
}

/** The picked layer's words that can be typed into: all of a text layer's, or the only words of another. */
export function pickedWord(row: LayerRow, listed: readonly EditableWord[]): EditableWord | null {
  const says = new Set(row.texts.map(bare));
  const own = listed.filter((word) => word.boxes.length > 0 && (says.has(bare(word.text)) || word.boxes.some((box) => middleIn(box, row.box))));
  if (row.kind !== 'text' && own.length > 1) return null;
  return own[0] ?? null;
}

/** The box of the word that lies in the picked layer, or its first. */
export const pickedPlace = (word: EditableWord, row: LayerRow): TextBox => word.boxes.find((box) => middleIn(box, row.box)) ?? (word.boxes[0] as TextBox);
