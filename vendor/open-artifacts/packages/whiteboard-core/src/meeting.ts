
/** Turn a sequence of meeting updates into ordinary, individually editable elements. */
import { elementLayoutBox } from './geometry.ts';
import { collectMinutes, layoutSteps, MEETING_PATH, readMeetingState, type Discussion, type Entry, type MeetingState, type Minutes } from './meeting-records.ts';
import { normalizeElement } from './normalize.ts';
import { MAX_BOARD_ELEMENTS, type BoardContent, type BoardElement, type NoteColor } from './schema.ts';
import { documentSha256 } from './sync/doc-hash.ts';
import type { DocumentMap } from './sync/engine.ts';
import { escapeInlineMarkdown } from './text/inline-markdown.ts';

export { MEETING_PATH, MEETING_INPUT } from './meeting-records.ts';

const WIDTH = 860;
const PAD = 28;
const GAP = 20;
const COLORS: NoteColor[] = ['blue', 'green', 'peach', 'purple'];
const pending = new WeakSet<MeetingState>();
export function needsMeetingSave(state: MeetingState): boolean {
  return pending.has(state);
}

const idOf = (...path: string[]) => 'L1.' + documentSha256(path).slice(0, 16);
const signature = (item: BoardElement) => documentSha256(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)).slice(0, 16);
const height = (words: string, width: number, size = 20): number => {
  const units = words.split('\n').reduce((total, line) => {
    const w = Array.from(line).reduce((sum, letter) => sum + (letter.charCodeAt(0) > 255 ? 1.04 : .58), 0);
    return total + Math.max(1, Math.ceil(w * size / width));
  }, 0);
  return Math.ceil(units * 1.4 * size);
};

const summaryTitles: Record<string, string> = {
  decided: 'Decisions', next: 'Next steps', open: 'Open questions', small: 'Notes', also: 'Also discussed',
};

/** Read labels as text. Never activate a pasted URL or interpret a participant's name as markup. */
function entryText(entry: Entry, omit: Minutes['omit']): string {
  if (omit(entry.text) || omit(entry.value)) return '';
  const label = [entry.mark === '+' ? '\u2713' : entry.mark, entry.text].filter(Boolean).join(' ');
  const line = escapeInlineMarkdown(entry.value ? `${label}: ${entry.value}` : label);
  const items = entry.children.map(child => entryText(child, omit)).filter(Boolean);
  return [line, ...items.map(item => `\u2022 ${item}`)].join('\n').slice(0, 1100);
}

function* sections(story: Minutes): Generator<Discussion> {
  for (const part of story.sections.values()) {
    if (!part.parked && !story.omit(part.title)) yield part;
  }
  for (const [key, items] of story.summary) {
    if (items.size === 0) continue;
    yield {
      id: `summary:${key}`, title: summaryTitles[key] ?? key, subtitle: '', parked: false,
      blocks: new Map([[key, { mode: key === 'small' ? 'cards' : 'bullets', items, title: '', links: [] }]]),
    };
  }
}

/** A group is at most one page high. Split long lists across consecutive frames. */
function drawMinutes(story: Minutes, left: number, top: number, room: number): BoardElement[] {
  const output: BoardElement[] = [];
  const append = (item: BoardElement) => {
    if (output.length >= room) return;
    const checked = normalizeElement(item);
    if (checked) output.push(checked);
  };
  const cover = story.omit(story.title) ? '' : escapeInlineMarkdown(story.title);
  if (cover) {
    append({ type: 'text', id: idOf('cover'), text: cover, x: left, y: top, color: 'ink', wrap: WIDTH * 2, size: 'huge', by: 'agent' });
    top += height(cover, WIDTH * 2, 52) + 14;
  }
  if (story.people.length) {
    const text = escapeInlineMarkdown(story.people.join(' \u00b7 ')).slice(0, 1400);
    append({ type: 'text', id: idOf('people'), text, x: left, y: top, color: 'ink', wrap: WIDTH * 2, size: 'body', by: 'agent' });
    top += height(text, WIDTH * 2) + 12;
  }

  const bottom: [number, number] = [top + 80, top + 80];
  let ordinal = 0;
  for (const part of sections(story)) {
    if (output.length >= room) break;
    let page = 0;
    const hue = COLORS[ordinal++ % COLORS.length]!;
    let side: 0 | 1 = bottom[0] <= bottom[1] ? 0 : 1;
    let x = left + side * (WIDTH + 66);
    let y = bottom[side];
    let current = y + PAD;
    let start = output.length;
    const caption = escapeInlineMarkdown(part.title).slice(0, 180);
    function close(): void {
      if (start === output.length && !caption) return;
      if (output.length >= room) output.splice(start);
      else {
        const h = Math.max(116, current + PAD - y);
        const group = idOf('frame', part.id, String(page));
        output.splice(start, 0, { id: group, type: 'container', color: 'white', text: caption, x, y, w: WIDTH, h, by: 'agent' });
        bottom[side] = y + h + 110;
      }
    }
    const ensureRoom = (h: number) => {
      if (current - y + h < 7700 || start === output.length) return;
      close();
      page++;
      side = bottom[0] <= bottom[1] ? 0 : 1;
      x = left + side * (WIDTH + 66);
      y = bottom[side];
      current = y + PAD;
      start = output.length;
    };
    function line(key: string, raw: string, large = false): void {
      if (!raw || story.omit(raw)) return;
      const text = escapeInlineMarkdown(raw);
      const h = height(text, WIDTH - PAD * 2, large ? 30 : 20);
      ensureRoom(h);
      append({ type: 'text', id: idOf(part.id, 'heading', key), x: x + PAD, y: current, text,
        wrap: WIDTH - PAD * 2, color: 'ink', size: large ? 'large' : 'body', by: 'agent' });
      current += h + GAP;
    }
    line('subtitle', part.subtitle, true);
    for (const [key, block] of part.blocks) {
      if (output.length >= room) break;
      line('block-' + key, block.title, true);
      const mode = block.mode;
      const nodes = Array.from(block.items.values(), item => ({
        item, id: idOf(part.id, 'card', key, item.id), text: entryText(item, story.omit),
      })).filter(node => node.text);
      if (nodes.length === 0) continue;
      const ribbon = ['flow', 'cycle', 'timeline', 'funnel'].includes(mode);
      const graph = ribbon || ['tree', 'map', 'hub'].includes(mode);
      const strips = ['bars', 'bullets', 'layers', 'lanes'].includes(mode);
      const columns = Math.min(nodes.length, strips ? 1 : graph ? 3 : 2);
      const gap = graph ? 42 : GAP;
      const w = Math.floor((WIDTH - PAD * 2 - (columns - 1) * gap) / columns);
      const max = Math.max(1, ...nodes.map(n => Math.abs(parseFloat(n.item.value)) || 0));
      const visible = new Map<string, string>();
      for (let row = 0; row < nodes.length; row += columns) {
        if (output.length >= room) break;
        const group = nodes.slice(row, row + columns);
        const h = Math.max(strips ? 48 : 106, ...group.map(n => 36 + height(n.text, w - 40)));
        ensureRoom(h);
        group.forEach(({ item, id, text }, col) => {
          const offset = ribbon && (row / columns) % 2 ? columns - 1 - col : col;
          const here = { id, x: x + PAD + offset * (w + gap), y: current };
          if (mode === 'bullets') {
            append({ type: 'text', ...here, wrap: w, color: 'ink', text: `\u2022 ${text}`, size: 'body', by: 'agent' });
          } else if (mode === 'bars' && Number.isFinite(parseFloat(item.value))) {
            const bar = Math.max(8, Math.round(w * Math.abs(parseFloat(item.value)) / max));
            append({ type: 'shape', ...here, w: bar, h: 14, text: '', kind: 'rect', color: hue, by: 'agent' });
            append({ type: 'text', ...here, id: idOf('label', id), y: current + 18, wrap: w, size: 'body', text, color: 'ink', by: 'agent' });
          } else {
            const color = item.mark === '+' ? 'green' : item.mark === '?' ? 'yellow' : item.mark === '-' ? 'pink' : hue;
            const card = { ...here, w, h, color, text, by: 'agent' } as const;
            if (mode === 'cards') append({ ...card, type: 'note', tilt: 0 });
            else append({ ...card, type: 'shape', kind: 'rect' });
            visible.set(item.id, id);
          }
        });
        current += h + (graph ? 44 : mode === 'bullets' ? 0 : GAP);
      }
      const edges = [...block.links];
      if (!edges.length && graph) {
        const ids = [...visible.keys()];
        for (let i = 1; i < ids.length; i++) edges.push([ids[ribbon ? i - 1 : 0]!, ids[i]!, '']);
        if (mode === 'cycle' && ids.length > 2) edges.push([ids.at(-1)!, ids[0]!, '']);
      }
      for (const [a, b, label] of edges) {
        const from = visible.get(a);
        const to = visible.get(b);
        if (!from || !to || from === to || story.omit(label)) continue;
        append({ type: 'arrow', id: idOf('edge', from, to), from, to, color: 'ink', label: escapeInlineMarkdown(label), dash: false, head: 'end', by: 'agent' });
      }
    }
    close();
  }
  return output;
}

/** Select an empty strip below existing content. Keep its origin as other board items move. */
function origin(content: BoardContent): { left: number; top: number } {
  let left = Infinity;
  let bottom = -Infinity;
  for (const element of content.elements) {
    if (content.paged?.[element.id] !== undefined) continue;
    const box = elementLayoutBox(element);
    if (!box) continue;
    left = Math.min(left, box.x);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return {
    left: Number.isFinite(left) ? Math.max(-100000, Math.min(Math.round(left), 100000)) : 0,
    top: Number.isFinite(bottom) ? Math.max(-100000, Math.min(Math.ceil(bottom) + 120, 100000)) : 0,
  };
}

/**
 * Present the same elements before and after saving. Keep an edited item (including
 * a move to another page) in its own stacking position. A missing item that once
 * belonged to us has been deliberately deleted and remains absent on later turns.
 */
export function projectMeeting(content: BoardContent, documents: DocumentMap): BoardContent {
  const records = layoutSteps(documents);
  const saved = readMeetingState(documents.get(MEETING_PATH));
  if (!records.length) return saved ? { ...content, meeting: saved } : content;
  const digest = documentSha256(records).slice(0, 24);
  if (saved?.digest === digest) return { ...content, meeting: saved };

  const story = collectMinutes(records);
  const { top, left } = saved ?? origin(content);
  const managed: Record<string, string> = {};
  const current = new Map(content.elements.map(item => [item.id, item]));
  const owned = new Set<string>();
  const before = saved?.managed ?? {};
  for (const [id, hash] of Object.entries(before)) {
    const item = current.get(id);
    if (hash === '-' || !item || content.paged?.[id] !== undefined) {
      managed[id] = '-';
      continue;
    }
    const previous = normalizeElement(item);
    if (previous && signature(previous) === hash) owned.add(id);
    else managed[id] = '-';
  }
  const room = MAX_BOARD_ELEMENTS - content.elements.length + owned.size;
  if (room <= 0) return saved ? { ...content, meeting: saved } : content;
  const next = new Map<string, BoardElement>();
  for (const item of drawMinutes(story, left, top, room)) {
    if (managed[item.id] || (current.has(item.id) && !owned.has(item.id))) continue;
    next.set(item.id, item);
    managed[item.id] = signature(item);
  }
  const elements: BoardElement[] = [];
  for (const item of content.elements) {
    if (!owned.has(item.id)) elements.push(item);
    else if (next.has(item.id)) {
      elements.push(next.get(item.id)!);
      next.delete(item.id);
    }
  }
  elements.push(...next.values());
  const meeting: MeetingState = {
    digest, left, top, managed,
    ...(story.at !== undefined ? { at: story.at } : {}),
    ...(story.latest ? { latest: idOf('frame', story.latest, '0') } : {}),
    ...(story.finished ? { finished: true } : {}),
  };
  pending.add(meeting);
  return { ...content, elements, meeting };
}
