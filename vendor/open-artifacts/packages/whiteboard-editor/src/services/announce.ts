/**
 * Spoken feedback and refusals.
 *
 * {@link announce} speaks a short message to screen readers through a
 * polite live region (moved, deleted, grouped, the active tool…).
 * {@link refuse} also shows the message as a toast, for edits the board
 * turned down ("Locked: unlock first"). The message builders keep the
 * wording of every announcement in one place.
 *
 * The toast kit is loaded on first use, so this module (and everything that
 * reports through it) also runs where there is no DOM, such as tests.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { MAX_BOARD_ELEMENTS, type BoardElement, type BoardTextSize, type ElementType, type TextAlign } from '@openartifactsai/whiteboard-core';
import { textSizeName } from '../lib/text-style-chip.ts';

/** Receives every announcement (tests and debugging). */
export type AnnouncementListener = (message: string) => void;

const listeners = new Set<AnnouncementListener>();
let region: HTMLElement | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | undefined;

/** The visually hidden live region, created on first use. */
function liveRegion(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (region?.isConnected) return region;
  region = document.createElement('div');
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.className = 'wb-announcer';
  Object.assign(region.style, {
    position: 'absolute',
    width: '1px',
    height: '1px',
    margin: '-1px',
    padding: '0',
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    border: '0',
  });
  document.body.append(region);
  return region;
}

/** Longest announcement read out, in characters (longer ones are cut at a word). */
export const MAX_ANNOUNCEMENT_CHARS = 200;

/** A message as read out: whitespace collapsed, and cut before {@link MAX_ANNOUNCEMENT_CHARS} at a word boundary with "…". */
export function clipAnnouncement(message: string, max = MAX_ANNOUNCEMENT_CHARS): string {
  const text = message.split(/\s+/).filter(Boolean).join(' ');
  const points = Array.from(text);
  if (points.length <= max) return text;
  const room = points.slice(0, max - 1).join('');
  const wholeWords = room.replace(/\s+\S*$/, '');
  return (wholeWords === '' ? room : wholeWords) + '…';
}

let announcedAt: number | undefined;

/** When the last announcement was made (epoch ms), if ever. */
export function lastAnnouncedAt(): number | undefined {
  return announcedAt;
}

/**
 * Speaks a message to screen readers. The region is cleared first so the
 * same message said twice is read twice.
 */
export function announce(text: string | null | undefined, max: number = MAX_ANNOUNCEMENT_CHARS): void {
  if (!text) return;
  const message = clipAnnouncement(text, max);
  if (message === '') return;
  announcedAt = Date.now();
  for (const listener of listeners) listener(message);
  const element = liveRegion();
  if (!element) return;
  element.textContent = '';
  if (pendingTimer !== undefined) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => {
    pendingTimer = undefined;
    element.textContent = message;
  }, 40);
}

/**
 * Speaks an item as the keyboard reaches it: its description (cut like any
 * announcement) and then its key hints, which are never cut.
 */
export function announceItem(description: string, hints: string): void {
  const said = clipAnnouncement(description);
  announce(hints === '' ? said : said === '' ? hints : `${said} ${hints}`, MAX_ANNOUNCEMENT_CHARS + hints.length + 1);
}

/** How long after an announcement {@link announceIfIdle} keeps quiet, ms. */
const IDLE_AFTER_MS = 1000;

/** Speaks a message unless another was spoken just now (it would cut that one short). */
export function announceIfIdle(text: string | null | undefined): void {
  if (announcedAt !== undefined && Date.now() - announcedAt < IDLE_AFTER_MS) return;
  announce(text);
}

/** Listens to announcements; returns a function that stops listening. */
export function onAnnouncement(listener: AnnouncementListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows a short notice as a toast (loaded lazily; silently skipped without a page). */
export function notify(title: string, description?: string): void {
  if (typeof document === 'undefined') return;
  void import('@openartifactsai/ui')
    .then(({ toast }) => {
      toast.add({ title, ...(description !== undefined ? { description } : {}) });
    })
    .catch(() => {
      /* No toast kit: the announcement is enough. */
    });
}

/** Reports something that went wrong: speaks it and shows it as an error toast. */
export function fail(message: string): void {
  announce(message);
  if (typeof document === 'undefined') return;
  void import('@openartifactsai/ui')
    .then(({ errorToast }) => {
      errorToast(message);
    })
    .catch(() => {
      /* No toast kit: the announcement is enough. */
    });
}

/** Turns an edit down: speaks the reason and shows it as a toast. Returns `false` for chaining. */
export function refuse(message: string): false {
  announce(message);
  notify(message);
  return false;
}

/* ------------------------------------------------------------------------ */
/* Messages                                                                 */
/* ------------------------------------------------------------------------ */

/** What each kind of element is called when spoken. */
export const ELEMENT_TYPE_LABELS: Readonly<Record<ElementType, string>> = {
  note: uiText('Sticky note'),
  shape: uiText('Shape'),
  text: uiText('Text'),
  container: uiText('Section'),
  arrow: uiText('Arrow'),
  sticker: uiText('Sticker'),
  image: uiText('Image'),
  stroke: uiText('Sketch'),
  timer: uiText('Timer'),
  html: uiText('Web embed'),
  link: uiText('Link card'),
  table: uiText('Table'),
};

/** Plural names of the kinds that cannot be turned. */
export const UNTURNABLE_TYPE_PLURALS: Readonly<Partial<Record<ElementType, string>>> = {
  container: uiText('sections'),
  table: uiText('tables'),
  html: uiText('web embeds'),
  timer: uiText('shared timers'),
};

/** Refusal shown when locked items would change. */
export const LOCKED_MESSAGE = uiText('Locked: unlock first');
/** Refusal shown to viewers who may only look. */
export const READ_ONLY_MESSAGE = uiText('You can view this board but not change it');
/** Refusal shown when the board holds as many items as it can. */
export const BOARD_FULL_MESSAGE = uiFormat`Too many items. A board holds up to ${MAX_BOARD_ELEMENTS.toLocaleString('en-US')} across all its pages. You can start a new board, or duplicate this one and make room in the copy.`;
/** Said when a command needs a selection. */
export const NOTHING_SELECTED_MESSAGE = uiText('Nothing selected');
/** Said when an empty board has nothing to fit or select. */
export const EMPTY_BOARD_MESSAGE = uiText('Nothing on the board yet');
/** Said when aligning moved nothing. */
export const ALREADY_ALIGNED_MESSAGE = uiText('Already aligned');
/** Said after a cut. */
export const CUT_MESSAGE = uiText('Cut');
/** Said when an arrow's route handle moved. */
export const ARROW_ROUTE_MOVED_MESSAGE = uiText('Arrow route moved');
/** Said when a typed key pauses comment mode. */
export const COMMENT_MODE_PAUSED_MESSAGE = uiText('Comment mode paused');
/** Said when the keyboard moves to the item a comment shown from the list is on. */
export const NOW_ON_COMMENT_ITEM = uiText('Now on the item with this comment.');

/** What showing a comment says as the keyboard moves to its item, with the new zoom when the view zoomed. */
export function commentItemMessage(zoomed: boolean, zoom: number): string {
  return zoomed ? uiFormat`${NOW_ON_COMMENT_ITEM} Zoom ${Math.round(zoom * 100)}%` : NOW_ON_COMMENT_ITEM;
}

/** Said when comment mode ends because a tool was picked in it (or the comment key pressed). */
export const COMMENT_MODE_OFF_MESSAGE = uiText('Comment mode off');

/** Layer moves and what is said after each. */
export const ARRANGE_MESSAGES = {
  front: uiText('Brought to front'),
  back: uiText('Sent to back'),
  forward: uiText('Brought forward'),
  backward: uiText('Sent backward'),
} as const;

/** Grouping results. */
export const GROUPING_MESSAGES = { group: uiText('Grouped.'), ungroup: uiText('Ungrouped.') } as const;

/** Lock results. */
export const LOCK_MESSAGES = { on: uiText('Locked'), off: uiText('Unlocked'), why: LOCKED_MESSAGE } as const;

/** Link edit results. */
export const LINK_EDIT_MESSAGES = {
  added: uiText('Link added'),
  changed: uiText('Link changed'),
  removed: uiText('Link removed'),
  kept: uiText('Link not changed'),
  dismissed: uiText('Link details closed. Still editing text. Press Escape again to finish.'),
  discarded: uiText('Address field closed. The address was not saved.'),
} as const;

/** The name of a picture's alt text field, its trigger tips and what is said after an edit. */
export const ALT_TEXT_MESSAGES = {
  name: uiText('Alt text'),
  add: uiText('Add alt text'),
  edit: uiText('Edit alt text'),
  hint: uiText('Describe it for people who can\u2019t see it'),
  updated: uiText('Alt text updated'),
  removed: uiText('Alt text removed'),
  kept: uiText('Alt text not changed'),
} as const;

/** Names of the alignment commands and what is said after each. */
export const ALIGN_ACTION_LABELS = {
  left: { name: uiText('Align left'), said: uiText('Aligned left') },
  hcenter: { name: uiText('Align horizontal centers'), said: uiText('Aligned horizontal centers') },
  right: { name: uiText('Align right'), said: uiText('Aligned right') },
  top: { name: uiText('Align top'), said: uiText('Aligned top') },
  vcenter: { name: uiText('Align vertical centers'), said: uiText('Aligned vertical centers') },
  bottom: { name: uiText('Align bottom'), said: uiText('Aligned bottom') },
} as const;

/** Names of the distribute commands and what is said after each. */
export const DISTRIBUTE_ACTION_LABELS = {
  x: { name: uiText('Distribute horizontally'), said: uiText('Distributed horizontally') },
  y: { name: uiText('Distribute vertically'), said: uiText('Distributed vertically') },
} as const;

/** What a color change applies to, as spoken. */
export const COLOR_TARGET_LABELS = { fill: uiText('Fill'), ink: uiText('Ink'), line: uiText('Line'), outline: uiText('Border'), text: uiText('Text') } as const;

/** A color change target. */
export type ColorTarget = keyof typeof COLOR_TARGET_LABELS;

/** Text alignments as spoken. */
export const TEXT_ALIGN_LABELS: Readonly<Record<TextAlign, string>> = { left: uiText('Left'), center: uiText('Center'), right: uiText('Right') };

/** `1 item`, `3 items`. */
export function itemCountPhrase(count: number): string {
  return count === 1 ? uiFormat`${count} item` : uiFormat`${count} items`;
}

/** Said after a keyboard nudge. */
export function movedMessage(dx: number, dy: number): string {
  if (dx !== 0 && dy === 0) return dx < 0 ? uiText('Moved left') : uiText('Moved right');
  if (dy !== 0 && dx === 0) return dy < 0 ? uiText('Moved up') : uiText('Moved down');
  return uiText('Moved');
}

/** Said after turning: by `delta`, or to an `absolute` turn. */
export function turnedMessage(delta: number, absolute?: number): string {
  const degrees = absolute ?? delta;
  if (degrees === 0) return uiText('Rotated to 0 degrees');
  const size = Math.abs(degrees);
  const angle = size === 1 ? uiFormat`${size} degree` : uiFormat`${size} degrees`;
  if (absolute !== undefined) {
    if (degrees === 180) return uiFormat`Rotated to ${angle}`;
    return degrees < 0 ? uiFormat`Rotated to ${angle} left` : uiFormat`Rotated to ${angle} right`;
  }
  if (degrees === 180) return uiFormat`Rotated ${angle}`;
  return degrees < 0 ? uiFormat`Rotated ${angle} left` : uiFormat`Rotated ${angle} right`;
}

/** Refusal for a selection with kinds that cannot be turned: the first four are named, nothing without any. */
export function cannotTurnMessage(types: readonly ElementType[]): string {
  const plurals = types.slice(0, 4).map((type) => UNTURNABLE_TYPE_PLURALS[type] ?? ELEMENT_TYPE_LABELS[type].toLowerCase() + 's');
  if (plurals.length === 0) return '';
  const list = plurals.length < 2 ? plurals.join('') : uiFormat`${plurals.slice(0, -1).join(', ')} and ${plurals.at(-1)}`;
  return uiFormat`${list.charAt(0).toUpperCase() + list.slice(1)} can\u2019t be rotated.`;
}

/** Said after adding one element. */
export function addedMessage(type: ElementType | 'video'): string {
  return uiFormat`${type === 'video' ? uiText('Video') : ELEMENT_TYPE_LABELS[type]} added`;
}

/**
 * Said when an item is offered at an arrow's free end: how to add it
 * (`shortcut` names the key; without one, a tap).
 */
export function freeEndAddHint(type: 'note' | 'shape', shortcut?: string): string {
  return uiFormat`${shortcut ? uiFormat`Press ${shortcut}` : uiText('Tap')} to add a ${type === 'note' ? uiText('sticky note') : uiText('block')} at the arrow\u2019s free end`;
}

/** Said after deleting elements (and the arrows that went with them); `null` when nothing went. */
export function deletedMessage(deleted: readonly BoardElement[], arrowCount = 0): string | null {
  if (deleted.length === 0) return null;
  const first = deleted[0]!;
  const what =
    deleted.length > 1
      ? itemCountPhrase(deleted.length)
      : first.type === 'image' && first.sketch !== undefined
        ? uiText('Screen sketch')
        : first.type === 'image' && first.video !== undefined
          ? uiText('Video')
          : first.type === 'stroke' && first.brush === 'highlighter'
            ? uiText('Highlight')
            : ELEMENT_TYPE_LABELS[first.type];
  if (arrowCount === 0) return uiFormat`${what} deleted`;
  return arrowCount === 1 ? uiFormat`${what} and ${arrowCount} arrow deleted` : uiFormat`${what} and ${arrowCount} arrows deleted`;
}

/** Said when the selection changes by keyboard. */
export function selectionCountMessage(count: number): string {
  return count === 0 ? NOTHING_SELECTED_MESSAGE : uiFormat`${itemCountPhrase(count)} selected`;
}

/** Said after pasting. */
export function pastedMessage(count: number): string {
  return count === 1 ? uiText('Pasted') : uiFormat`Pasted ${itemCountPhrase(count)}`;
}

/** Said after duplicating. */
export function duplicatedMessage(count: number): string {
  return count === 1 ? uiText('Duplicated') : uiFormat`Duplicated ${itemCountPhrase(count)}`;
}

/** Said when an empty new block or text is dropped after editing. */
export function emptyBlockRemovedMessage(type: ElementType): string {
  return type === 'shape' ? uiText('Empty block removed') : uiText('Empty text box removed');
}

/** Said when a tool is picked. */
export function toolNameMessage(label: string): string {
  return uiFormat`${label} tool`;
}

/** Said when a group is selected by keyboard. */
export function groupSelectedMessage(count: number): string {
  return uiFormat`Group of ${count} selected.`;
}

/** Said after an item the keyboard reaches in a group of `count`; `enter` names the key that goes in, when it does. */
export function inGroupMessage(count: number, enter?: string): string {
  return enter === undefined ? uiFormat`In a group of ${count}.` : uiFormat`In a group of ${count}. Press ${enter} to go in.`;
}

/** Said after a color change. */
export function colorUpdatedMessage(target: ColorTarget): string {
  return uiFormat`${COLOR_TARGET_LABELS[target]} color updated`;
}

/** Said after a text size change. */
export function textSizeMessage(size: BoardTextSize): string {
  if (typeof size === 'number') return size === 1 ? uiFormat`Text size ${size.toLocaleString()} pixel` : uiFormat`Text size ${size.toLocaleString()} pixels`;
  return uiFormat`Text size ${textSizeName(size)}`;
}

/** Said after a text alignment change. */
export function textAlignedMessage(align: TextAlign): string {
  return uiFormat`Text aligned ${TEXT_ALIGN_LABELS[align].toLowerCase()}`;
}

/** Said after a shape kind change. */
export function shapeKindMessage(label: string): string {
  return uiFormat`Kind ${label}`;
}
