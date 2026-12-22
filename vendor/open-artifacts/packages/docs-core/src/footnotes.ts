/**
 * Footnotes: a number in the text (a `footnote` atom) and its note (paragraphs at the root's end with the same key in
 * their `footnote` attribute). The keys only pair them; the reader sees numbers counted in the order the footnotes first
 * appear in the text.
 */
import { type Atom, type Block, type Char, footnoteKeyOf, isAtom, type Marks, walk } from './model.ts';

/** The key a paragraph is the note of, or null when it is none. */
export const noteKeyOf = (block: Block): number | null => (block.type === 'paragraph' ? footnoteKeyOf(block.attrs?.footnote) : null);

/** The key of a footnote's number, or null. */
export const footnoteAtomKey = (item: Atom): number | null => (item.atom === 'footnote' ? footnoteKeyOf(item.attrs?.footnote) : null);

/** Every footnote number outside the notes, in reading order: its key and the atom. */
function* footnoteAtoms(blocks: Block[]): Generator<{ key: number; item: Atom; block: Block }> {
  for (const top of blocks) {
    if (noteKeyOf(top) !== null) continue;
    for (const { block } of walk([top])) {
      for (const item of block.inline ?? []) {
        if (!isAtom(item)) continue;
        const key = footnoteAtomKey(item);
        if (key !== null) yield { key, item, block };
      }
    }
  }
}

/** What the reader sees each key as: 1, 2, 3… in the order the numbers first appear in the text. */
export function footnoteNumbers(blocks: Block[]): Map<number, number> {
  const numbers = new Map<number, number>();
  for (const { key } of footnoteAtoms(blocks)) if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
  return numbers;
}

/** How many numbers in the text carry each key. */
export function footnoteNumberCounts(blocks: Block[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const { block } of walk(blocks))
    for (const item of block.inline ?? []) {
      const key = isAtom(item) && item.atom === 'footnote' ? footnoteAtomKey(item) : null;
      if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  return counts;
}

/** Every key the tab uses, in numbers or notes. */
export function footnoteKeysIn(blocks: Block[]): Set<number> {
  const keys = new Set<number>();
  for (const { block } of walk(blocks)) {
    const note = noteKeyOf(block);
    if (note !== null) keys.add(note);
    for (const item of block.inline ?? []) if (isAtom(item) && footnoteAtomKey(item) !== null) keys.add(footnoteAtomKey(item)!);
  }
  return keys;
}

/** A key made from some words (a label, an id): FNV-1a, moved on until it is not taken. */
export function footnoteKeyFrom(seed: string, taken: ReadonlySet<number>): number {
  let hash = 2166136261;
  for (const ch of seed) hash = Math.imul(hash ^ ch.codePointAt(0)!, 16777619) >>> 0;
  let key = hash || 1;
  while (taken.has(key)) key = key === 4294967295 ? 1 : key + 1;
  return key;
}

/**
 * Keeps a suggested footnote's two parts together after a write made while suggesting. A note whose every number is
 * proposed for removal is proposed for removal with them, in the same suggestion: taking it takes both, turning it down
 * keeps both. A note proposed as an addition goes when this write took away the last number with its key (the
 * person's own added number goes outright). Returns whether a note changed.
 */
export function settleProposedNotes(before: Block[], blocks: Block[]): boolean {
  const standing = new Set<number>();
  const proposals = new Map<number, NonNullable<Block['suggest']>>();
  for (const { key, item } of footnoteAtoms(blocks)) {
    if (item.suggest?.op !== 'del') standing.add(key);
    else if (!proposals.has(key)) proposals.set(key, item.suggest);
  }
  const had = new Set([...footnoteAtoms(before)].map(found => found.key));
  let changed = false;
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index]!;
    const key = noteKeyOf(block);
    if (key === null || standing.has(key)) continue;
    const proposal = proposals.get(key);
    if (proposal && !block.suggest) {
      block.suggest = structuredClone(proposal);
      changed = true;
    } else if (!proposal && block.suggest?.op === 'ins' && had.has(key)) {
      blocks.splice(index, 1);
      changed = true;
    }
  }
  return changed;
}

/**
 * After an agent's write: the notes stand at the root's end, in the order they were in, and are plain paragraphs (no
 * heading). A note paragraph anywhere but the root, and a number inside a note, is not one: it is plain text, and
 * the number goes. Returns whether anything moved.
 */
export function settleFootnotes(blocks: Block[], newId?: () => string): boolean {
  let changed = false;
  // A number with no note gets an empty one, proposed with the number when the number is a proposal.
  if (newId) {
    const noted = new Set<number>();
    for (const block of blocks) if (noteKeyOf(block) !== null) noted.add(noteKeyOf(block)!);
    for (const { block } of walk(blocks)) {
      if (noteKeyOf(block) !== null) continue;
      for (const item of block.inline ?? []) {
        const key = isAtom(item) && item.atom === 'footnote' ? footnoteAtomKey(item) : null;
        if (key === null || noted.has(key)) continue;
        noted.add(key);
        const note: Block = { id: newId(), type: 'paragraph', attrs: { footnote: key }, inline: [] };
        if (isAtom(item) && item.suggest) note.suggest = structuredClone(item.suggest);
        blocks.push(note);
        changed = true;
      }
    }
  }
  for (const { block, depth } of walk(blocks)) {
    if (depth > 0 && block.attrs?.footnote !== undefined) {
      delete block.attrs.footnote;
      changed = true;
    }
  }
  // The body, then the notes, each note's paragraphs together, in the order of the numbers (notes without one last).
  const numbers = footnoteNumbers(blocks);
  const body: Block[] = [];
  const notes: Block[] = [];
  for (const block of blocks) (noteKeyOf(block) === null ? body : notes).push(block);
  const rank = (block: Block) => numbers.get(noteKeyOf(block)!) ?? Number.MAX_SAFE_INTEGER;
  const sorted = notes.map((block, index) => ({ block, index })).sort((a, b) => rank(a.block) - rank(b.block) || a.index - b.index);
  const settled = body.length ? [...body, ...sorted.map(entry => entry.block)] : blocks;
  if (settled.some((block, index) => block !== blocks[index])) {
    blocks.splice(0, blocks.length, ...settled);
    changed = true;
  }
  for (const block of blocks) {
    if (noteKeyOf(block) === null) continue;
    if (block.attrs?.heading) {
      delete block.attrs.heading;
      changed = true;
    }
    const inline = block.inline ?? [];
    const kept = inline.filter(item => !(isAtom(item) && item.atom === 'footnote'));
    if (kept.length !== inline.length) {
      block.inline = kept;
      changed = true;
    }
  }
  return changed;
}

const raised = (marks: Marks | undefined): Marks => ({ ...(marks ?? {}), baseline: 'super' });

/**
 * A tab for a printed file: each footnote number as raised digits, and each note opening with its own number. Notes no
 * number in the text points to are left out.
 */
export function footnotesForPrint(blocks: Block[]): Block[] {
  const numbers = footnoteNumbers(blocks);
  if (!numbers.size && !blocks.some(block => noteKeyOf(block) !== null)) return blocks;
  const digits = (id: string, number: number, marks: Marks | undefined): Char[] => Array.from(String(number), (ch, index) => ({ id: `${id}~${index}`, ch, marks: raised(marks) }));
  const inBody = (block: Block): Block => {
    const copy: Block = { ...block };
    if (block.inline)
      copy.inline = block.inline.flatMap(item => {
        if (!isAtom(item) || item.atom !== 'footnote') return [item];
        const number = numbers.get(footnoteAtomKey(item) ?? 0);
        return number ? digits(item.id, number, item.marks) : [];
      });
    if (block.children) copy.children = block.children.map(inBody);
    return copy;
  };
  const out: Block[] = [];
  let previous: number | null = null;
  for (const block of blocks) {
    const key = noteKeyOf(block);
    if (key === null) {
      out.push(inBody(block));
      previous = null;
      continue;
    }
    const number = numbers.get(key);
    if (!number) continue;
    const inline = (block.inline ?? []).filter(item => !(isAtom(item) && item.atom === 'footnote'));
    const lead = previous === key ? [] : [...digits(block.id, number, undefined), { id: `${block.id}~ `, ch: ' ' }];
    const { footnote: _footnote, ...attrs } = block.attrs ?? {};
    const note: Block = { ...block, inline: [...lead, ...inline] };
    if (Object.keys(attrs).length) note.attrs = attrs;
    else delete note.attrs;
    out.push(note);
    previous = key;
  }
  return out;
}
