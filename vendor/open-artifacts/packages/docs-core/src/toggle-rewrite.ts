import { type Block, blockText } from './model.ts';

/**
 * Carry folds through a markdown rewrite. Within each list, match titles before using positions, so a moved
 * item doesn't turn the bullet at its old position into a second toggle. Repeated titles match in reading order.
 */
export function keepToggles(before: Block[], after: Block[]): void {
  const key = (block: Block) => block.type === 'listItem' ? 'item:' + (block.children?.[0] ? blockText(block.children[0]) : '') : block.type;
  const available = new Map<string, Block[]>();
  for (const block of before.toReversed()) {
    if (!block.children) continue;
    const name = key(block);
    const group = available.get(name) ?? [];
    group.push(block);
    available.set(name, group);
  }
  const matches = after.map(block => block.children && available.get(key(block))?.pop());
  const used = new Set(matches);
  for (const [index, block] of after.entries()) {
    if (!block.children) continue;
    const old = before[index];
    const sameSlot = block.type === 'listItem' && old?.type === 'listItem' && before.length === after.length && !used.has(old);
    const from = matches[index] ?? (sameSlot ? old : undefined);
    if (!from?.children) continue;
    if (block.type === 'listItem' && from.attrs?.toggle === true) block.attrs = { ...block.attrs, toggle: true };
    if (block.type !== 'list' || block.attrs?.kind === 'bullet') keepToggles(from.children, block.children);
  }
}
