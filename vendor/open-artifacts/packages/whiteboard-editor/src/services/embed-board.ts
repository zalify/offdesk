/**
 * The board's side of embeds that read or change it (`board` on an `html`
 * element; the format is in the core's `embed-board.ts`).
 *
 * Each running embed that may read joins here once its frame hands over its
 * private port. The first readers of the open page get a copy of the page
 * when they join and again as it changes (at most every
 * {@link EMBED_COPY_EVERY_MS}, and not while the page is hidden); the rest
 * get `null`.
 *
 * Edits and view requests are taken only while the embed is in use (see
 * `lib/embed-use.ts`), and edits only from people who can edit, from an
 * embed with `board: "change"`, up to {@link EMBED_BOARD_LIMITS.editsPerPress}
 * edits per click or key. The edits of one click or key make one undo step.
 * A taken list sends the embed its fresh copy before the answer. What an
 * embed did, and where it moved the view, is said aloud (`lib/embed-news.ts`);
 * when the person leaves the embed, a view it moved goes back, unless they
 * moved it since.
 */

import { uiText } from '../i18n/locale.ts';
import {
  applyEmbedEdits,
  centerCameraOn,
  embedBoardAccess,
  embedBoardCopy,
  embedBoardReaders,
  EMBED_BOARD_LIMITS,
  fitsInViewport,
  htmlDocumentTitle,
  panCameraToReveal,
  ridesHost,
  type BoardElement,
  type ElementId,
} from '@openartifactsai/whiteboard-core';
import { describeElement } from '../elements/describe.ts';
import type { EmbedBoardMessage } from '../elements/embed.ts';
import { sameCamera, type Camera } from '../lib/camera.ts';
import {
  alreadyInViewNews,
  clipName,
  createEmbedNews,
  embedNewsName,
  EMBED_NEWS_MS,
  mixedItemsNews,
  oneItemNews,
  sameItemsNews,
  viewMovedNews,
  whatEmbedDid,
  type EmbedDid,
} from '../lib/embed-news.ts';
import { canTellActivation, createEmbedUse, EMBED_LAPSED_MESSAGE, personJustActed, type EmbedUse } from '../lib/embed-use.ts';
import { changeElements, useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useEmbedReaders } from '../state/embed-readers.ts';
import { currentMeasures, useMeasures } from '../state/measures.ts';
import { announce, lastAnnouncedAt } from './announce.ts';
import { contentBounds } from './navigation.ts';
import { maybeSession } from './session.ts';
import { lastLocalChangeRefused } from './sync.ts';
import { glideCamera, setCamera, stopCameraGlide } from './viewport.ts';

/** Least time between two copies of a changing page, ms. */
export const EMBED_COPY_EVERY_MS = 400;

/** How long a request waits for the embed's use to be heard before it is judged again, ms. */
const ASK_AGAIN_MS = 25;

/** Longest item name in news, characters. */
const NAME_CHARS = 70;

/** How the frame reaches the embed, for this service. */
export interface EmbedBoardLink {
  /** Sends the embed a message on its private port. */
  send(message: EmbedBoardMessage): void;
  /** Whether the embed may hold the keyboard. */
  owns(): boolean;
  /** Whether its frame holds the keyboard now. */
  holds(): boolean;
}

/** A request an embed sends. */
export type EmbedRequest = { kind: 'change'; edits: string; nth: number } | { kind: 'show'; id: string };

/** A joined embed, as its frame uses it. */
export interface EmbedBoardReader {
  /** The board heard from the embed (a heartbeat while it holds the keyboard). */
  heard(): void;
  /** A press or control key in the embed was taken. */
  pressed(): void;
  /** Whether its last copy said it can change the board. */
  canChange(): boolean;
  /** Handles one of its requests. */
  ask(request: EmbedRequest): void;
  /** The person left the embed. */
  left(): void;
  /** The frame ended. */
  leave(): void;
}

interface Joined {
  id: ElementId;
  link: EmbedBoardLink;
  use: EmbedUse;
  /** The copy last sent (`null`: told it gets none; `undefined`: nothing sent yet). */
  sent: string | null | undefined;
  canChange: boolean;
  /** The click or key its requests count under. */
  press: number;
  /** The view before the embed first moved it, and where its last move came to rest. */
  home?: Camera;
  rested?: Camera;
}

/** What one embed's changes did, gathered until they are said. */
interface ChangeNews {
  before: readonly BoardElement[];
  items: Map<ElementId, [before: BoardElement | undefined, after: BoardElement | undefined]>;
  named: Set<string>;
}

/** The embeds joined on this page, by id. */
const joined = new Map<ElementId, Joined>();
/** Clicks and keys counted so far; the last that led to a change, and when the last came. */
let presses = 0;
let lastChangePress = -1;
let pressedAt = -Infinity;
/** Edits taken per embed and click (`<id>:<press>`). */
const editsByPress = new Map<string, number>();
/** What each embed's changes did, until it is said. */
const gathered = new Map<ElementId, ChangeNews>();
/** The last copy made, and when copies were last sent. */
let made: { content: unknown; title: string; measures: unknown; text: string } | undefined;
let lastCopyAt = -Infinity;
let copyTimer: number | undefined;

const news = createEmbedNews({
  now: () => performance.now(),
  later: (run, ms) => setTimeout(run, ms),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  sayIfIdle(words) {
    const at = lastAnnouncedAt();
    if (at !== undefined && Date.now() - at < 1000) return false;
    announce(words);
    return true;
  },
});

const pageElements = (): readonly BoardElement[] => useBoard.getState().board.content.elements;
const canEdit = (): boolean => maybeSession()?.canEdit ?? true;

/** The open page's copy, made once per change of the page, its title or its measures. */
function copyText(): string {
  const { board } = useBoard.getState();
  const measures = useMeasures.getState().measures;
  if (made?.content !== board.content || made.title !== board.title || made.measures !== measures) {
    made = { content: board.content, title: board.title, measures, text: embedBoardCopy(board.content, board.title, measures) };
  }
  return made.text;
}

/** Sends each joined embed its copy (or `null`), when it differs from what it has. */
function sendCopies(only?: Joined): void {
  if (typeof document !== 'undefined' && document.hidden) return;
  lastCopyAt = performance.now();
  const elements = pageElements();
  const readers = new Set(embedBoardReaders(elements));
  const byId = useBoard.getState().byId;
  const able = canEdit() && canTellActivation();
  const { mark } = useEmbedReaders.getState();
  for (const entry of only === undefined ? joined.values() : [only]) {
    if (!readers.has(entry.id)) {
      if (entry.sent !== null) entry.link.send({ copy: null });
      entry.sent = null;
      entry.canChange = false;
      mark(entry.id, false);
      continue;
    }
    const text = copyText();
    const canChange = able && embedBoardAccess(byId.get(entry.id)) === 'change';
    mark(entry.id, canChange);
    if (entry.sent === text && entry.canChange === canChange) continue;
    entry.sent = text;
    entry.canChange = canChange;
    entry.link.send({ copy: text, self: entry.id, canChange });
  }
}

/** Sends the copies now, or once {@link EMBED_COPY_EVERY_MS} has passed since the last. */
function refreshSoon(): void {
  if (joined.size === 0 || copyTimer !== undefined) return;
  const wait = lastCopyAt + EMBED_COPY_EVERY_MS - performance.now();
  if (wait <= 0) {
    sendCopies();
    return;
  }
  copyTimer = window.setTimeout(() => {
    copyTimer = undefined;
    sendCopies();
  }, wait);
}

/** Keeps the joined embeds' copies current; returns a function that stops. */
export function startEmbedBoard(): () => void {
  const stops = [
    useBoard.subscribe((state, previous) => {
      if (state.board !== previous.board) refreshSoon();
    }),
    useMeasures.subscribe(refreshSoon),
  ];
  const onVisible = (): void => {
    if (!document.hidden) refreshSoon();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    for (const stop of stops) stop();
    document.removeEventListener('visibilitychange', onVisible);
    if (copyTimer !== undefined) window.clearTimeout(copyTimer);
    copyTimer = undefined;
    news.dispose();
    gathered.clear();
  };
}

/* ------------------------------------------------------------------------ */
/* What an embed did                                                        */
/* ------------------------------------------------------------------------ */

/** Items whose change goes without saying unless the embed named them: stickers and highlights carried along. */
const goesAlong = (element: BoardElement): boolean => ridesHost(element);

const embedName = (id: ElementId): string => {
  const element = useBoard.getState().byId.get(id);
  if (element?.type === 'link') return embedNewsName(element.title);
  return embedNewsName(element?.type === 'html' ? htmlDocumentTitle(element.html) : undefined);
};

const itemName = (element: BoardElement, among: readonly BoardElement[]): string =>
  clipName(describeElement(element, new Map(among.map((each) => [each.id, each])), currentMeasures()), NAME_CHARS);

/** The words for what an embed's changes did, or `null` when nothing is left to say. */
function changeWords(embedId: ElementId, gather: ChangeNews): string | null {
  const elements = pageElements();
  const now = new Map(elements.map((element) => [element.id, element]));
  const done: { did: EmbedDid; element: BoardElement }[] = [];
  for (const [id, [before, after]] of gather.items) {
    const did = whatEmbedDid(before, after, now.get(id));
    const element = now.get(id) ?? before;
    if (did === undefined || element === undefined) continue;
    if (gather.named.has(id) || !(goesAlong(element) || did === 'changed')) done.push({ did, element });
  }
  const first = done[0];
  if (first === undefined) return null;
  const embed = embedName(embedId);
  const added = done.filter((each) => each.did === 'added').length;
  const deleted = done.filter((each) => each.did === 'deleted').length;
  if (done.length === 1) return oneItemNews(embed, first.did, itemName(first.element, deleted > 0 ? gather.before : elements));
  if (done.every((each) => each.did === first.did)) return sameItemsNews(embed, first.did, done.length);
  return added + deleted > 0 ? mixedItemsNews(embed, added, done.length - added - deleted, deleted) : sameItemsNews(embed, 'changed', done.length);
}

/** Gathers what an embed's taken list did, to be said once its changes settle. */
function noteChange(entry: Joined, edits: string, before: readonly BoardElement[]): void {
  const after = pageElements();
  const was = new Map(before.map((element) => [element.id, element]));
  const is = new Map(after.map((element) => [element.id, element]));
  const ids = [...new Set([...was.keys(), ...is.keys()])].filter((id) => was.get(id) !== is.get(id) && whatEmbedDid(was.get(id), is.get(id), is.get(id)) !== undefined);
  if (ids.length === 0) return;
  const gather = gathered.get(entry.id) ?? { before, items: new Map(), named: new Set<string>() };
  for (const edit of JSON.parse(edits) as { id: string }[]) gather.named.add(edit.id);
  for (const id of ids) gather.items.set(id, [gather.items.get(id)?.[0] ?? was.get(id), is.get(id)]);
  gathered.set(entry.id, gather);
  news.post(`change ${entry.id}`, entry.press !== lastChangePress, () => {
    gathered.delete(entry.id);
    return changeWords(entry.id, gather);
  });
  lastChangePress = entry.press;
}

/* ------------------------------------------------------------------------ */
/* Requests                                                                 */
/* ------------------------------------------------------------------------ */

/** Applies an embed's list of edits as one undo step per click or key; whether the board took it. */
function change(entry: Joined, edits: string): boolean {
  if (!canEdit()) return false;
  const { board, byId } = useBoard.getState();
  if (embedBoardAccess(byId.get(entry.id)) !== 'change' || !embedBoardReaders(board.content.elements).includes(entry.id)) return false;
  const outcome = applyEmbedEdits(edits, board.content, currentMeasures());
  if (outcome === undefined) return false;
  const counted = `${entry.id}:${entry.press}`;
  const used = (editsByPress.get(counted) ?? 0) + outcome.count;
  if (used > EMBED_BOARD_LIMITS.editsPerPress) return false;
  const before = board.content.elements;
  const changed = changeElements(() => outcome.elements, { label: uiText('Embed change'), coalesce: `embed:${entry.id}:#${entry.press}` });
  if (!changed || lastLocalChangeRefused()) return false;
  editsByPress.set(counted, used);
  noteChange(entry, edits, before);
  return true;
}

/** The view that shows `box`, or `undefined` when it already shows. */
function viewShowing(box: { x: number; y: number; w: number; h: number }, around?: { x: number; y: number; w: number; h: number }): Camera | undefined {
  const { camera, width, height, insets } = useCamera.getState();
  const viewport = { w: width, h: height };
  const edges = { top: insets.top, bottom: insets.bottom };
  if (fitsInViewport(camera, box, viewport, edges) && sameCamera(panCameraToReveal(camera, box, viewport, edges), camera)) return undefined;
  if (around !== undefined) {
    const both = { x: Math.min(box.x, around.x), y: Math.min(box.y, around.y), w: 0, h: 0 };
    both.w = Math.max(box.x + box.w, around.x + around.w) - both.x;
    both.h = Math.max(box.y + box.h, around.y + around.h) - both.y;
    if (fitsInViewport(camera, both, viewport, edges)) return centerCameraOn(camera, both, viewport, edges);
  }
  return centerCameraOn(camera, box, viewport, edges);
}

/** Brings item `targetId` into view for an embed, and says so. */
function show(entry: Joined, targetId: string): void {
  const elements = pageElements();
  const target = elements.find((element) => element.id === targetId);
  const box = target && contentBounds([target]);
  if (target === undefined || box === undefined) return;
  const askedAt = performance.now();
  const prompted = askedAt - pressedAt < EMBED_NEWS_MS.most;
  pressedAt = -Infinity;
  const embed = useBoard.getState().byId.get(entry.id);
  const next = viewShowing(box, embed && contentBounds([embed]));
  const from = useCamera.getState().camera;
  if (entry.rested !== undefined && !sameCamera(entry.rested, from)) delete entry.home;
  if (next === undefined) {
    entry.rested = from;
    if (!prompted) return;
  } else {
    entry.home ??= from;
    delete entry.rested;
    glideCamera(next, () => {
      entry.rested = useCamera.getState().camera;
    });
  }
  news.drop('view');
  news.post('view', prompted, () => {
    const now = pageElements();
    const shown = now.find((element) => element.id === targetId);
    if (shown === undefined) return null;
    const name = clipName(describeElement(shown, new Map(now.map((element) => [element.id, element])), currentMeasures()), NAME_CHARS);
    if (performance.now() - askedAt > EMBED_NEWS_MS.glide && viewShowing(contentBounds([shown]) ?? box) !== undefined) return null;
    return next === undefined ? alreadyInViewNews(name) : viewMovedNews(embedName(entry.id), name);
  });
}

/** Handles a request when the embed is in use; judges once more a moment later when it is not yet. */
function ask(entry: Joined, request: EmbedRequest, again = false): void {
  if (!joined.has(entry.id)) return;
  entry.use.heard();
  const reading = entry.sent !== null && entry.sent !== undefined;
  const inUse = entry.use.inUse() && reading;
  if (!inUse && !again) {
    setTimeout(() => ask(entry, request, true), ASK_AGAIN_MS);
    return;
  }
  let took = false;
  try {
    if (!inUse) {
      if (reading && (request.kind !== 'change' || entry.canChange) && entry.use.ranOut()) announce(EMBED_LAPSED_MESSAGE);
      return;
    }
    if (request.kind === 'show') {
      if (request.id.length <= EMBED_BOARD_LIMITS.idChars) show(entry, request.id);
      return;
    }
    took = entry.canChange && request.edits.length <= EMBED_BOARD_LIMITS.requestChars && change(entry, request.edits);
    // The fresh copy goes before the answer, so `done` reads the changed board.
    if (took) sendCopies(entry);
  } finally {
    if (request.kind === 'change') entry.link.send({ answered: request.nth, took });
  }
}

/** Joins an embed whose frame handed over its port (see the module comment). */
export function joinEmbedBoard(id: ElementId, link: EmbedBoardLink): EmbedBoardReader {
  const entry: Joined = {
    id,
    link,
    use: createEmbedUse({
      owns: () => link.owns() && document.hasFocus(),
      holds: () => link.holds(),
      acted: () => canTellActivation() && personJustActed(),
      now: () => performance.now(),
    }),
    sent: undefined,
    canChange: false,
    press: 0,
  };
  joined.get(id)?.link.send({ copy: null });
  joined.set(id, entry);
  sendCopies(entry);
  return {
    heard: () => entry.use.heard(),
    pressed() {
      entry.press = ++presses;
      pressedAt = performance.now();
      news.pressed();
      entry.use.heard();
    },
    canChange: () => entry.canChange,
    ask: (request) => ask(entry, request),
    left() {
      news.drop('view');
      const { home, rested } = entry;
      delete entry.home;
      delete entry.rested;
      if (home === undefined || (rested !== undefined && !sameCamera(rested, useCamera.getState().camera))) return;
      stopCameraGlide();
      setCamera(home);
    },
    leave() {
      if (joined.get(id) !== entry) return;
      joined.delete(id);
      useEmbedReaders.getState().mark(id, false);
    },
  };
}
