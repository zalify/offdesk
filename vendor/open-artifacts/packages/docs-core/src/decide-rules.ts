/**
 * What accepting a suggestion leaves alone. A list item's first line struck while the item holds more (other lines, or
 * another open suggestion) can't go: the item would be left with no first line. A line break the suggestion takes out
 * stays when another suggestion strikes one of the two lines: joining them would carry struck text into the other.
 */
import { type Block, isText, walk } from './model.ts';

const struckBy = (block: Block, id: string) => block.suggest?.op === 'del' && block.suggest.id !== id;

function openIn(block: Block, id: string): boolean {
  for (const { block: inner } of walk([block])) {
    if (inner.suggest && inner.suggest.id !== id) return true;
    if (inner.inline?.some(item => item.suggest && item.suggest.id !== id)) return true;
  }
  return false;
}

/** The list items whose first line suggestion `id` strikes while they hold more: accepting it is refused. */
export function leadsHeld(blocks: Block[], id: string): string[] {
  const held: string[] = [];
  for (const { block } of walk(blocks)) {
    if (block.type !== 'listItem') continue;
    const [lead, ...rest] = block.children ?? [];
    if (!lead || lead.suggest?.id !== id || lead.suggest.op !== 'del') continue;
    if (rest.some(child => !(child.suggest?.id === id && child.suggest.op === 'del')) || openIn(block, id)) held.push(block.id);
  }
  return held;
}

/** The blocks whose break suggestion `id` takes out but which stay apart: one of the two lines is struck by another. */
export function breaksKeptApart(blocks: Block[], id: string): string[] {
  const texts = [...walk(blocks)].map(place => place.block).filter(isText);
  const kept: string[] = [];
  texts.forEach((block, at) => {
    if (block.suggest?.id !== id || block.suggest.op !== 'join') return;
    const before = texts[at - 1];
    if (struckBy(block, id) || (before && struckBy(before, id))) kept.push(block.id);
  });
  return kept;
}
