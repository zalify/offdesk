/**
 * Three-way merge for a slide's HTML. Match elements within their parent,
 * independently merge start tags, content and child order, and splice the
 * original bytes back together. Ambiguous edits are left for the person
 * editing the slide to resolve.
 */
import { attributeValue, buildStartTag, escapeAttribute, escapeText, parseHtml, VOID_ELEMENTS, type HtmlElement, type HtmlNode } from '@openartifactsai/dc/html';
import { parseDeclarationBlock } from './css/sheet.ts';
import { mintedId } from './ids.ts';
import { isFlatSlideHtml } from './source.ts';

const disagreement = Symbol('conflicting edits');
function reject(): never { throw disagreement; }

function choose<T>(base: T, mine: T, other: T): T {
  if (mine === other || mine === base) return other;
  if (other === base) return mine;
  return reject();
}

/** One contiguous replacement per side. Adjacent insertions at a common
 * boundary are ambiguous, including two additions to the same empty run. */
function words(base: string, mine: string, other: string): string {
  if (base === mine || base === other || mine === other) return choose(base, mine, other);
  const chars = Array.from(base);
  function range(text: string) {
    const edit = Array.from(text);
    let a = 0, n = 0;
    const length = Math.min(chars.length, edit.length);
    while (a < length && chars[a] === edit[a]) a++;
    while (n + a < length && chars[chars.length - 1 - n] === edit[edit.length - 1 - n]) n++;
    return { start: a, end: chars.length - n, insert: edit.slice(a, edit.length - n).join('') };
  }
  let left = range(mine), right = range(other);
  if (left.start > right.start) [left, right] = [right, left];
  if (left.end >= right.start) reject();
  return chars.slice(0, left.start).join('') + left.insert + chars.slice(left.end, right.start).join('') + right.insert + chars.slice(right.end).join('');
}

function properties(text: string) {
  if (text.includes('/*')) reject();
  const out = new Map<string, string>();
  for (const { name, value, important } of parseDeclarationBlock(text)) {
    if (out.has(name)) reject();
    out.set(name, value + (important ? ' !important' : ''));
  }
  return out;
}

function styles(base: string, mine: string, other: string): string {
  const [old, local, remote] = [properties(base), properties(mine), properties(other)] as const;
  const result: string[] = [];
  const keys = new Set([...remote.keys(), ...local.keys(), ...old.keys()]);
  const localOnly: string[] = [], remoteOnly: string[] = [];
  for (const key of keys) {
    const initial = old.get(key);
    const a = local.get(key), b = remote.get(key);
    const value = choose(initial, a, b);
    if (value !== undefined) result.push(`${key}: ${value}`);
    if (a !== b) (a === initial ? remoteOnly : localOnly).push(key);
  }
  // Order-dependent shorthands may reset a more specific property.
  for (const a of localOnly) for (const b of remoteOnly) {
    if (a.startsWith(b + '-') || b.startsWith(a + '-') || a === 'all' || b === 'all') reject();
  }
  return result.join('; ');
}

function attrs(element: HtmlElement): Map<string, string | null> {
  const entries = new Map(element.attrs.map(attr => [attr.name, attr.value]));
  if (entries.size !== element.attrs.length) reject();
  return entries;
}

function opening(base: Part, mine: Part, other: Part): string {
  const [b, m, t] = [base.element!, mine.element!, other.element!] as const;
  const open = (value: Part) => value.source.slice(value.node.start, value.element!.openEnd);
  const before = open(base), ours = open(mine), theirs = open(other);
  if (before === ours || before === theirs || ours === theirs) return choose(before, ours, theirs);
  if (t.selfClosing !== m.selfClosing || b.selfClosing !== t.selfClosing) reject();
  const initial = attrs(b), local = attrs(m), remote = attrs(t);
  const merged = [];
  for (const name of new Set([...remote.keys(), ...local.keys(), ...initial.keys()])) {
    const a = local.get(name), c = remote.get(name), original = initial.get(name);
    const value = name === 'style' && a && c && a !== c && a !== original && c !== original
      ? styles(original ?? '', a, c)
      : choose(original, a, c);
    if (value !== undefined) merged.push({ name, value, start: -1, end: -1 });
  }
  return buildStartTag({ ...t, attrs: merged });
}

interface Part {
  source: string;
  node: HtmlNode;
  element?: HtmlElement;
  raw: string;
  space: string;
  kind: string;
  id?: string;
}

function children(source: string, nodes: HtmlNode[]) {
  const parts: Part[] = [];
  let space = '';
  for (const node of nodes) {
    const raw = source.slice(node.start, node.end);
    if (node.type === 'text' && !raw.trim()) { space += raw; continue; }
    const element = node.type === 'element' ? node : undefined;
    parts.push({ source, node, element, raw, space, kind: element?.tag ?? '#' + node.type, id: element && attributeValue(element, 'id') });
    space = '';
  }
  return { parts, space };
}

function groups(parts: Part[], key: (part: Part) => string | undefined, taken: ReadonlySet<number>): Map<string, number[]> {
  const result = new Map<string, number[]>();
  parts.forEach((part, index) => {
    if (taken.has(index)) return;
    const name = key(part);
    if (name === undefined) return;
    const indexes = result.get(name) ?? [];
    indexes.push(index);
    result.set(name, indexes);
  });
  return result;
}

/** Give each side the base sibling numbers. An unmatched child is an
 * addition. Repeated, unlabelled siblings need equal counts or other anchors. */
function match(base: Part[], side: Part[]): Map<number, number> {
  const used = new Set<number>(), assigned = new Set<number>();
  const found = new Map<number, number>();
  for (const key of [byId, byContent, byClass, byKind]) {
    const before = groups(base, key, used), after = groups(side, key, assigned);
    for (const [name, indexes] of before) {
      const candidates = after.get(name);
      if (!candidates) continue;
      if (indexes.length !== candidates.length) {
        if (key === byKind) reject();
        continue;
      }
      if (key !== byKind && indexes.length > 1) continue;
      indexes.forEach((n, i) => {
        const j = candidates[i]!;
        const a = base[n]!, b = side[j]!;
        if (a.kind !== b.kind || (a.id && b.id && a.id !== b.id)) return;
        used.add(n);
        assigned.add(j);
        found.set(j, n);
      });
    }
  }
  return found;
}

const byId = (part: Part) => part.id;
const byContent = (part: Part) => part.raw;
const byClass = (part: Part) => {
  const name = part.element && attributeValue(part.element, 'class');
  return name ? part.kind + '/' + name : undefined;
};
const byKind = (part: Part) => part.kind;

function additions(list: Part[], mapping: Map<number, number>, retained: Set<number>) {
  const slots = new Map<number, Part[]>();
  const order: number[] = [];
  let next = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    const n = mapping.get(i);
    if (n !== undefined) {
      if (retained.has(n)) { order.push(n); next = n; }
      continue;
    }
    const slot = slots.get(next) ?? [];
    slot.push(list[i]!);
    slots.set(next, slot);
  }
  for (const slot of slots.values()) slot.reverse();
  return { slots, order: order.reverse().join(',') };
}

function combine(base: Part, mine: Part, other: Part, depth: number): string {
  if (depth > 128) reject();
  if (base.raw === mine.raw || base.raw === other.raw || mine.raw === other.raw) return choose(base.raw, mine.raw, other.raw);
  if (base.node.type === 'text' && mine.node.type === 'text' && other.node.type === 'text') {
    return escapeText(words(base.node.value, mine.node.value, other.node.value));
  }
  if (!base.element || !mine.element || !other.element || base.kind !== mine.kind || base.kind !== other.kind) reject();
  const start = opening(base, mine, other);
  if (VOID_ELEMENTS.has(base.kind) || other.element.selfClosing) return start;
  if (base.kind === 'svg' || base.kind === 'style' || base.kind === 'script') reject();
  const content = (p: Part) => {
    if (p.element!.closeStart < 0) reject();
    return children(p.source, p.element!.children);
  };
  const original = content(base), ours = content(mine), theirs = content(other);
  const old = original.parts, local = ours.parts, remote = theirs.parts;
  const m = match(old, local), t = match(old, remote);
  const invert = (pairs: Map<number, number>, side: Part[]) => new Map([...pairs].map(([j, i]) => [i, side[j]!]));
  const left = invert(m, local), right = invert(t, remote);
  const kept = new Set<number>();
  old.forEach((part, index) => {
    const a = left.get(index), b = right.get(index);
    if (a && b) kept.add(index);
    else if ((a && a.raw !== part.raw) || (b && b.raw !== part.raw)) reject();
  });
  const a = additions(local, m, kept), b = additions(remote, t, kept);
  const sequence = choose([...kept].join(','), a.order, b.order);
  // The table editor can pretty-print an unchanged row. Keep the indentation of the file on disk.
  const spacing = /^(table|thead|tbody|tfoot|tr|colgroup)$/.test(base.kind)
    ? (_: string, _mine: string, remote: string) => remote
    : choose<string>;
  const out = [start];
  for (const n of [...(sequence ? sequence.split(',').map(Number) : []), -1]) {
    const here = a.slots.get(n) ?? [], there = b.slots.get(n) ?? [];
    const duplicates = new Map<string, number>();
    for (const part of there) duplicates.set(part.raw, (duplicates.get(part.raw) ?? 0) + 1);
    const extra = here.filter(part => {
      const count = duplicates.get(part.raw) ?? 0;
      if (count === 0) return true;
      duplicates.set(part.raw, count - 1);
      return false;
    });
    if (there.length && extra.length) {
      if (base.kind !== 'section' && base.kind !== 'div') reject();
      const inserts = [...there, ...extra];
      if (inserts.some(p => !p.element) || inserts.filter(p => p.kind === 'aside').length > 1) reject();
    }
    for (const part of [...there, ...extra]) out.push(part.space, part.raw);
    if (n === -1) break;
    const child = old[n]!, l = left.get(n)!, r = right.get(n)!;
    out.push(spacing(child.space, l.space, r.space), combine(child, l, r, depth + 1));
  }
  out.push(spacing(original.space, ours.space, theirs.space), other.source.slice(other.element.closeStart, other.element.end));
  return out.join('');
}

function section(html: string): Part {
  const parsed = children(html, parseHtml(html));
  const roots = parsed.parts.filter(part => part.node.type !== 'comment');
  const root = roots[0];
  if (roots.length !== 1 || root?.kind !== 'section' || !root.element) reject();
  return root;
}

function ids(root: Part): Map<string, HtmlElement> {
  const byName = new Map<string, HtmlElement>();
  const stack = [root.element!];
  while (stack.length) {
    const item = stack.pop()!;
    const id = attributeValue(item, 'id');
    if (id) {
      if (byName.has(id)) reject();
      byName.set(id, item);
    }
    if (item.tag !== 'svg') for (const child of item.children) if (child.type === 'element') stack.push(child);
  }
  return byName;
}

/** Two insertions can independently receive the same generated element id.
 * Rename the local insertion and its endpoints together before matching. */
function separateIds(base: Part, mine: Part, other: Part): Part {
  const previous = ids(base), occupied = ids(other), added = ids(mine);
  const renamed = new Map<string, string>();
  // Both editors may also have assigned the same id to a previously anonymous child.
  function existing(side: Part) {
    const old = children(base.source, base.element!.children).parts;
    const list = children(side.source, side.element!.children).parts;
    return new Map([...match(old, list)].map(([index, n]) => [list[index]!.id, n]));
  }
  let m: ReturnType<typeof existing> | undefined;
  let t: ReturnType<typeof existing> | undefined;
  let next = 0;
  for (const [id, element] of added) {
    const remote = occupied.get(id);
    if (previous.has(id) || !remote || mine.source.slice(element.start, element.end) === other.source.slice(remote.start, remote.end)) continue;
    const n = /^e(\d+)-/.exec(id)?.[1];
    if (!mine.id || !n || id !== mintedId(mine.id, Number(n))) continue;
    m ??= existing(mine);
    t ??= existing(other);
    if (m.has(id) && m.get(id) === t.get(id)) continue;
    let name: string;
    do { name = mintedId(mine.id, ++next); } while (previous.has(name) || added.has(name) || occupied.has(name));
    renamed.set(id, name);
  }
  if (!renamed.size) return mine;
  const patches: { start: number; end: number; value: string }[] = [];
  const visit = [mine.element!];
  while (visit.length) {
    const item = visit.pop()!;
    for (const attr of item.attrs) {
      if (!attr.value || !['id', 'from', 'to'].includes(attr.name)) continue;
      const id = attr.value.split(/\s+/)[0]!;
      const name = renamed.get(id);
      if (name) patches.push({ start: attr.start, end: attr.end, value: `${attr.name}="${name}${escapeAttribute(attr.value.slice(id.length))}"` });
    }
    if (item.tag !== 'svg') for (const node of item.children) if (node.type === 'element') visit.push(node);
  }
  let source = mine.source;
  for (const p of patches.sort((a, b) => b.start - a.start)) source = source.slice(0, p.start) + p.value + source.slice(p.end);
  return section(source);
}

/** Null means the result would be ambiguous. No files are changed. */
export function mergeSlideFiles(base: string, mine: string, other: string): string | null {
  if (base === mine || base === other || mine === other) return choose(base, mine, other);
  if (isFlatSlideHtml(mine) !== isFlatSlideHtml(other)) return null;
  try {
    const original = section(base), remote = section(other);
    const local = separateIds(original, section(mine), remote);
    const before = (part: Part) => part.source.slice(0, part.node.start);
    const after = (part: Part) => part.source.slice(part.node.end);
    const result = choose(before(original), before(local), before(remote)) + combine(original, local, remote, 0)
      + choose(after(original), after(local), after(remote));
    ids(section(result));
    return result;
  } catch (error) {
    if (error === disagreement || error instanceof RangeError) return null;
    throw error;
  }
}
