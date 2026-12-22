/**
 * Copy, cut and paste of slides and elements.
 *
 * What is copied travels as slide HTML (the file format itself), so a paste
 * into another deck re-compiles and re-validates it. The system clipboard
 * gets `text/html` carrying the payload in a `data-open-artifacts-clipboard` attribute
 * plus plain text; a copy kept in memory covers browsers that drop custom
 * HTML. Pasting files places pictures and clips; pasting a video link adds
 * the clip; other text becomes a text box.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  compileSlide,
  isPinned,
  countSlideCells,
  LIMITS,
  pinNode,
  tableColumns,
  translateConnector,
  pinnedRectOf,
  pxValue,
  serializeNode,
  serializeSlide,
  unlockedCopy,
  type Slide,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { toast } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { copyText, pastedTable, tableMarkup } from '../lib/table-paste.ts';
import { pastedCardAddress, pasteCard } from './linked-artifacts.ts';
import { resolveSrc } from './session.ts';
import { cleanPaste, pasteNote, pictureAltIn } from '../lib/paste-clean.ts';
import { useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { placeFiles, insertVideoLink } from './assets.ts';
import { canChange, centeredRect, currentSlide, deleteSelection, deleteSlides, insertPinned, insertSlides, insertTextBox, refuse, selectedPaths, selectionLockRefusal, targetSlides } from './commands.ts';
import { newTextBox, nodeAt, plainRuns } from '@openartifactsai/slides-core';

/** Where keyboard copy / paste acts: the slide list or the slide on stage. */
export type ClipboardRegion = 'slides' | 'stage';

let region: ClipboardRegion = 'stage';

/** Sets where copy / paste acts (the rail and grid set `slides`, the stage `stage`). */
export function setClipboardRegion(next: ClipboardRegion): void {
  region = next;
}

/** The current copy / paste region. */
export function clipboardRegion(): ClipboardRegion {
  return useView.getState().mode === 'edit' ? region : 'slides';
}

/** What the clipboard carries. */
/** `home`: the deck the copy came from (absent in copies made before it was recorded). */
type Payload =
  | { openArtifacts: 'slides'; v: 1; kind: 'slides'; slides: string[]; home?: string }
  | { openArtifacts: 'slides'; v: 1; kind: 'elements'; from: string; nodes: string[]; home?: string };

const VIDEO_LEFT_OUT = uiText('The video was left out: a video can\u2019t be copied to another presentation.');
const IMAGES_LEFT_OUT = uiText('Images stored in another presentation were left out. Add them here again.');
const PASTED_ONTO_SLIDE = uiText('Pasted onto the slide');

/** This deck, as a copy records where it came from. */
const home = (): string => location.origin + location.pathname;

/** A node with its clips taken out (they stay with their deck), and whether any were. */
function withoutClips(node: SlideNode): { node: SlideNode; left: boolean } {
  if (node.kind === 'image' && node.video) {
    const { video: _clip, ...picture } = node;
    return { node: picture, left: true };
  }
  if (node.kind === 'box') {
    const children = node.children.map(withoutClips);
    return children.some((c) => c.left) ? { node: { ...node, children: children.map((c) => c.node) }, left: true } : { node, left: false };
  }
  return { node, left: false };
}

/** The picture sources a set of nodes shows. */
function pictureSources(nodes: readonly SlideNode[]): string[] {
  return nodes.flatMap((node) => (node.kind === 'image' && node.src && !/^(data|https?):/i.test(node.src) ? [node.src] : node.kind === 'box' ? pictureSources(node.children) : []));
}

/** Says so when pictures pasted from another deck cannot be shown here. */
function reportMissingPictures(nodes: readonly SlideNode[]): void {
  const sources = [...new Set(pictureSources(nodes))];
  if (sources.length === 0) return;
  void Promise.all(
    sources.map(
      (src) =>
        new Promise<boolean>((resolve) => {
          const probe = new Image();
          probe.onload = () => resolve(true);
          probe.onerror = () => resolve(false);
          probe.src = resolveSrc(src);
        }),
    ),
  ).then((shown) => {
    if (shown.includes(false)) toast.add({ title: IMAGES_LEFT_OUT });
  });
}

/**
 * Where a paste onto a slide goes in the grid: the one selected slide (said
 * after the paste). With none or several selected it is refused.
 */
function gridTarget(): 'here' | 'grid' | null {
  const view = useView.getState();
  if (view.mode !== 'grid') return 'here';
  const selected = targetSlides();
  if (view.slideSelection.length !== 1 || selected.length !== 1) {
    toast.add({ title: view.slideSelection.length === 0 ? uiText('Select a slide to insert onto it') : uiText('Select one slide to insert onto it') });
    return null;
  }
  if (view.current !== selected[0]) view.showSlide(selected[0]!, { keepSelection: true });
  return 'grid';
}

let memory: Payload | null = null;

/**
 * The clipboard's attribute and payload key before the rename: a copy made in an editor from then (a tab left open
 * across the update) still pastes.
 */
const LEGACY_CLIPBOARD = { attribute: 'data-open-artifact-clipboard', key: 'openArtifact' } as const;

const escapeAttr = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Builds the payload of the current selection. */
function currentPayload(): { payload: Payload; text: string; markup?: string } | null {
  if (clipboardRegion() === 'slides') {
    const deck = useDeck.getState();
    const slides = targetSlides()
      .map((id) => deck.slides[id])
      .filter((entry) => entry && !entry.held)
      .map((entry) => entry!.slide);
    if (slides.length === 0) return null;
    return { payload: { openArtifacts: 'slides', v: 1, kind: 'slides', slides: slides.map((s) => serializeSlide(s)), home: home() }, text: slides.map((s) => s.id).join('\n') };
  }
  const slide = currentSlide();
  const paths = selectedPaths().filter((p, _, all) => !all.some((q) => q.length < p.length && q.every((n, i) => p[i] === n)));
  if (!slide || paths.length === 0) return null;
  const nodes = paths.map((p) => nodeAt(slide, p)).filter((n): n is SlideNode => Boolean(n));
  return {
    payload: { openArtifacts: 'slides', v: 1, kind: 'elements', from: slide.id, nodes: nodes.map((n) => serializeNode(unlockedCopy(n))), home: home() },
    text: nodes.map(copyText).filter(Boolean).join('\n'),
    markup: nodes.length === 1 && nodes[0]?.kind === 'table' ? tableMarkup(nodes[0], slide.dir === 'rtl') : undefined,
  };
}

/** Writes the payload into a clipboard event. */
function write(event: ClipboardEvent, payload: Payload, text: string, markup?: string): void {
  memory = payload;
  if (!event.clipboardData) return;
  event.clipboardData.setData('text/plain', text);
  event.clipboardData.setData('text/html', `<div data-open-artifacts-clipboard="${escapeAttr(JSON.stringify(payload))}">${markup ?? escapeAttr(text)}</div>`);
  event.preventDefault();
}

/** Reads our payload from pasted HTML. */
function readPayload(html: string): Payload | null {
  if (!html.includes('data-open-artifacts-clipboard') && !html.includes(LEGACY_CLIPBOARD.attribute)) return null;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const raw =
      doc.querySelector('[data-open-artifacts-clipboard]')?.getAttribute('data-open-artifacts-clipboard') ??
      doc.querySelector(`[${LEGACY_CLIPBOARD.attribute}]`)?.getAttribute(LEGACY_CLIPBOARD.attribute);
    const read = raw ? (JSON.parse(raw) as Payload & { [LEGACY_CLIPBOARD.key]?: unknown }) : null;
    const value = read && read.openArtifacts === undefined && read[LEGACY_CLIPBOARD.key] === 'slides' ? ({ ...read, openArtifacts: 'slides' } as Payload) : read;
    return value && value.openArtifacts === 'slides' && value.v === 1 ? value : null;
  } catch {
    return null;
  }
}

/** True when the event target edits text itself (inputs, text editing). */
function inTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.closest?.('[contenteditable="true"]')));
}

/** Compiles pasted slides under fresh compile (ids are made unique on insert). */
function compileSlides(sources: readonly string[]): Slide[] {
  const faces = Object.values(useDeck.getState().index.faces).map((f) => f.family.toLowerCase());
  return sources
    .map((source) => compileSlide(source, { faces: new Set(faces), lints: false }))
    .filter((result) => !result.diagnostics.some((d) => d.level === 'error'))
    .map((result) => result.slide);
}

/** Compiles pasted element markup into nodes. */
function compileNodes(sources: readonly string[]): SlideNode[] {
  const faces = Object.values(useDeck.getState().index.faces).map((f) => f.family.toLowerCase());
  const result = compileSlide(`<section id="paste">${sources.join('\n')}</section>`, { faces: new Set(faces), lints: false });
  return result.slide.children;
}

/** Pastes a payload. */
function pastePayload(payload: Payload): void {
  const foreign = payload.home !== undefined && payload.home !== home();
  let leftClips = false;
  const keep = (nodes: SlideNode[]): SlideNode[] =>
    foreign
      ? nodes.map((node) => {
          const kept = withoutClips(node);
          leftClips ||= kept.left;
          return kept.node;
        })
      : nodes;
  const after = (nodes: readonly SlideNode[]): void => {
    if (leftClips) toast.add({ title: VIDEO_LEFT_OUT });
    else if (foreign) reportMissingPictures(nodes);
  };
  if (payload.kind === 'slides') {
    const slides = compileSlides(payload.slides).map((slide) => ({ ...slide, children: keep(slide.children) }));
    if (slides.length === 0) return;
    const at = targetSlides().slice(-1)[0] ?? useView.getState().current;
    const ids = insertSlides(slides, at, slides.length === 1 ? uiText('Paste slide') : uiFormat`Paste ${slides.length} slides`);
    if (ids.length > 1) toast.add({ title: uiFormat`Pasted ${ids.length} slides` });
    after(slides.flatMap((slide) => slide.children));
    return;
  }
  const place = gridTarget();
  if (!place) return;
  const slide = currentSlide();
  if (!slide) return;
  const sameSlide = payload.from === slide.id;
  const nodes = keep(compileNodes(payload.nodes)).map((pasted) => {
    const node = unlockedCopy(pasted);
    if (isPinned(node)) {
      if (sameSlide && node.kind === 'connector') return translateConnector(node, 24, 24, undefined, undefined, true);
      const r = pinnedRectOf(node);
      return r && sameSlide ? ({ ...node, style: { ...node.style, left: pxValue(r.x + 24), top: pxValue(r.y + 24) } } as SlideNode) : node;
    }
    // Flow elements become pinned copies centered on the slide.
    const rect = centeredRect(Number.parseFloat(node.style.width ?? '') || 800, Number.parseFloat(node.style.height ?? '') || 200);
    return { ...node, style: { ...node.style, position: 'absolute', left: pxValue(rect.x), top: pxValue(rect.y), width: pxValue(rect.w), height: pxValue(rect.h) } } as SlideNode;
  });
  insertPinned(nodes.length === 1 ? uiText('Paste') : uiFormat`Paste ${nodes.length} elements`, nodes, { pasted: true });
  if (place === 'grid') announce(PASTED_ONTO_SLIDE);
  after(nodes);
}

/** Pastes plain text: a video link becomes a clip, anything else a text box. */
function pasteText(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const place = gridTarget();
  if (!place) return;
  if (/^https?:\/\/\S+$/.test(trimmed) && insertVideoLink(trimmed)) return;
  const lines = trimmed.split(/\r?\n/).length;
  const box = newTextBox(centeredRect(1100, Math.min(800, 80 + lines * 56)), '', { 'font-size': '40px' });
  const node = { ...box, blocks: [{ kind: 'text' as const, tag: 'p' as const, style: {}, runs: plainRuns(trimmed.slice(0, 20000)) }] };
  insertPinned(uiText('Paste text'), [node]);
  if (place === 'grid') announce(PASTED_ONTO_SLIDE);
}

/** Set by ⇧⌘V (Ctrl+Shift+V): the next paste asked for plain text. */
let plainAsked = false;

/** Whether the paste under way asked for plain text (read once). */
export function takePlainAsked(): boolean {
  const asked = plainAsked;
  plainAsked = false;
  return asked;
}

/** Installs the document copy / cut / paste handlers. Returns the uninstaller. */
export function installClipboard(): () => void {
  const onKey = (event: KeyboardEvent): void => {
    plainAsked = (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && (event.code === 'KeyV' || event.key.toLowerCase() === 'v');
  };
  const onCopy = (event: ClipboardEvent): void => {
    if (document.querySelector('[aria-modal="true"]') || inTextField(event.target) || useView.getState().presenting) return;
    const current = currentPayload();
    if (current) write(event, current.payload, current.text, current.markup);
  };
  const onCut = (event: ClipboardEvent): void => {
    if (document.querySelector('[aria-modal="true"]') || inTextField(event.target) || useView.getState().presenting || !canChange()) return;
    const refusal = clipboardRegion() === 'slides' ? null : selectionLockRefusal();
    if (refusal) {
      event.preventDefault();
      refuse(refusal);
      return;
    }
    const current = currentPayload();
    if (!current) return;
    write(event, current.payload, current.text, current.markup);
    if (current.payload.kind === 'slides') deleteSlides(targetSlides());
    else deleteSelection();
  };
  const onPaste = (event: ClipboardEvent): void => {
    if (document.querySelector('[aria-modal="true"]') || inTextField(event.target) || useView.getState().presenting || !canChange()) return;
    const data = event.clipboardData;
    if (!data) return;
    const before = { text: data.getData('text/plain'), html: data.getData('text/html'), files: Array.from(data.files) };
    const payload = readPayload(before.html);
    if (payload) {
      event.preventDefault();
      pastePayload(payload);
      return;
    }
    const plain = takePlainAsked();
    const cleaned = cleanPaste(before, plain);
    const note = pasteNote(before, cleaned, false);
    if (note) toast.add({ title: note });
    if (cleaned === 'nothing') {
      event.preventDefault();
      return;
    }
    const files = cleaned.files;
    if (files.length) {
      event.preventDefault();
      const place = gridTarget();
      if (!place) return;
      void placeFiles(files, undefined, cleaned.text === '' ? pictureAltIn(cleaned.html) : '').then(() => {
        if (place === 'grid') announce(PASTED_ONTO_SLIDE);
      });
      return;
    }
    const address = !plain && pastedCardAddress(cleaned.text);
    if (address) {
      event.preventDefault();
      const place = gridTarget();
      if (!place) return;
      pasteCard(address);
      if (place === 'grid') announce(PASTED_ONTO_SLIDE);
      return;
    }
    const table = plain ? undefined : pastedTable(cleaned.text, cleaned.html);
    if (table) {
      event.preventDefault();
      const slide = currentSlide();
      if (!slide || !gridTarget()) return;
      if (table === 'over' || countSlideCells(slide) + table.rows.length * tableColumns(table) > LIMITS.slideCells) {
        toast.add({ title: uiText('That has a table with too many rows or columns for a slide, so it wasn\u2019t pasted.') });
        return;
      }
      const rect = centeredRect(Math.min(1600, tableColumns(table) * 320), Math.min(900, table.rows.length * 72));
      const placed = pinNode(table, rect);
      delete placed.style.height;
      insertPinned(uiText('Paste table'), [placed]);
      return;
    }
    const text = cleaned.text;
    if (text) {
      event.preventDefault();
      if (memory && text === currentPayloadText(memory)) pastePayload(memory);
      else pasteText(text);
    }
  };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCut);
  document.addEventListener('paste', onPaste);
  return () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCut);
    document.removeEventListener('paste', onPaste);
  };
}

/** The plain text a payload was copied with (to match a paste that lost its HTML). */
function currentPayloadText(payload: Payload): string {
  if (payload.kind === 'slides') return compileSlides(payload.slides).map((s) => s.id).join('\n');
  return compileNodes(payload.nodes).map(copyText).filter(Boolean).join('\n');
}

/** Menu Paste (no clipboard event): uses the copy kept in memory. */
export function pasteFromMemory(): boolean {
  if (!memory || !canChange()) return false;
  pastePayload(memory);
  return true;
}

/** True when a copy is kept in memory (enables the Paste menu items). */
export function hasMemory(kind?: Payload['kind']): boolean {
  return Boolean(memory && (!kind || memory.kind === kind));
}

/** Compiles element nodes currently held in memory clipboard, or null if none. */
export function readMemoryElements(): SlideNode[] | null {
  if (!memory || memory.kind !== 'elements') return null;
  const nodes = compileNodes(memory.nodes);
  return nodes.length > 0 ? nodes : null;
}

/** Menu Copy for slides (no clipboard event): keeps the copy and writes plain text. */
export function copySlidesToMemory(ids: readonly string[]): void {
  const deck = useDeck.getState();
  const slides = ids.map((id) => deck.slides[id]).filter((e) => e && !e.held).map((e) => e!.slide);
  if (slides.length === 0) return;
  memory = { openArtifacts: 'slides', v: 1, kind: 'slides', slides: slides.map((s) => serializeSlide(s)) };
  toast.add({ title: slides.length === 1 ? uiText('Slide copied') : uiFormat`${slides.length} slides copied` });
}

/** Inserts a text box (the T tool's click without a drag). */
export { insertTextBox };
