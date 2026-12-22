import { componentFiles, dirOf } from './frame.ts';

/** FNV-1a of a string, as 8 hex digits. */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

type BoardSource = { readonly source: string | null };
type Sources = Readonly<Record<string, BoardSource>>;
const keys = new WeakMap<Sources, Map<string, string>>();
const parsed = new WeakMap<BoardSource, { hash: string; files: string[] }>();

/** Includes imports at any depth, even for a board with no frame. Board records are immutable. */
export function snapshotSourceKey(boards: Sources, root: string): string | null {
  if (boards[root]?.source == null) return null;
  let cache = keys.get(boards);
  if (!cache) {
    cache = new Map();
    keys.set(boards, cache);
  }
  const cached = cache.get(root);
  if (cached !== undefined) return cached;

  const parts: string[] = [];
  const files = new Set([root]);
  for (const path of files) {
    const board = boards[path];
    if (board?.source == null) {
      parts.push('-');
      continue;
    }
    let input = parsed.get(board);
    if (!input) {
      input = { hash: hash(board.source), files: componentFiles(board.source) };
      parsed.set(board, input);
    }
    parts.push(input.hash);
    for (const file of input.files) files.add(dirOf(path) + file);
  }
  const key = parts.length === 1 ? parts[0]! : hash(parts.join(':'));
  cache.set(root, key);
  return key;
}
