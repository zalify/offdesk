/**
 * When a toast is said. A toast that shows up while the focus is on the move
 * (a menu or dialog is closing, or the focus left one moments ago) would be
 * cut off by the screen reader reading the newly focused control, so it is
 * kept quiet and said once the focus has settled: unless the focus went into
 * it, or it went away, meanwhile.
 */

/** The focus counts as moving this long after it left a menu or dialog. */
export const FOCUS_SETTLE_MS = 300;
/** A held toast waits at most this long for the focus to settle. */
export const TOAST_VOICE_MAX_WAIT_MS = 1000;
const FIRST_LOOK_MS = 400;
const LOOK_AGAIN_MS = 50;
const CLEAR_AFTER_MS = 5000;

const POPUP_SELECTOR = '[role="menu"], [role="dialog"], [role="alertdialog"]';

/** A menu or dialog as the trail sees it. */
export interface PopupLike {
  contains(node: never): boolean;
}

/** Where the focus has been: the menu or dialog that holds it, and when it last moved out of one. */
export interface FocusTrail<Popup extends PopupLike = Element> {
  /** Notes the focus landing on `target`, inside `popup` (null: in no menu or dialog), at `now`. */
  land(target: Parameters<Popup['contains']>[0], popup: Popup | null, now: number): void;
  /** The focus is still moving at `now`: it left a menu or dialog within {@link FOCUS_SETTLE_MS}, or that one is gone. */
  moving(now: number): boolean;
  /** When the focus last moved out of a menu or dialog. */
  lastMove(): number;
  /** A menu or dialog holds the focus. */
  inPopup(): boolean;
  /** Forgets a popup that has gone. */
  settle(): void;
}

/** A trail of the focus; `gone(popup)` says a popup it noted has closed or is closing. */
export function createFocusTrail<Popup extends PopupLike>(gone: (popup: Popup) => boolean): FocusTrail<Popup> {
  let popup: Popup | null = null;
  let movedAt = Number.NEGATIVE_INFINITY;
  const left = (): boolean => popup !== null && gone(popup);
  const trail: FocusTrail<Popup> = {
    land(target, next, now) {
      const inside = popup !== null && popup.contains(target);
      if ((popup !== null && !inside) || trail.moving(now)) movedAt = now;
      if (!inside) popup = next;
    },
    moving: (now) => left() || now - movedAt < FOCUS_SETTLE_MS,
    lastMove: () => movedAt,
    inPopup: () => popup !== null,
    settle() {
      if (left()) popup = null;
    },
  };
  return trail;
}

function popupClosing(popup: Element): boolean {
  return !popup.isConnected || popup.hasAttribute('data-ending-style') || popup.hasAttribute('data-closed');
}

/** The trail the toasts of a document read, kept by {@link watchFocusForToasts}. */
const trails = new WeakMap<Document, FocusTrail>();

/** Keeps the document's focus trail; returns the cleanup. Mount it once with the toasts. */
export function watchFocusForToasts(doc: Document): () => void {
  const trail = trails.get(doc) ?? createFocusTrail<Element>(popupClosing);
  trails.set(doc, trail);
  const onFocus = (event: FocusEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    trail.land(target, target?.closest(POPUP_SELECTOR) ?? null, performance.now());
  };
  doc.addEventListener('focusin', onFocus, true);
  return () => doc.removeEventListener('focusin', onFocus, true);
}

let alternate = false;

/**
 * Says a toast that shows up while the focus moves once it has settled;
 * returns the cleanup, or undefined when the toast can be said at once.
 */
export function sayToastWhenFocusSettles(card: HTMLElement, body: HTMLElement): (() => void) | undefined {
  const doc = card.ownerDocument;
  const view = doc.defaultView;
  const trail = trails.get(doc);
  if (view === null || trail === undefined) return undefined;
  const startedAt = performance.now();
  const held = trail.moving(startedAt);
  if (!held && !trail.inPopup()) return undefined;
  if (held) card.setAttribute('aria-live', 'off');
  const region = doc.createElement('div');
  region.setAttribute('aria-live', body.querySelector('button') === null ? 'polite' : 'assertive');
  region.setAttribute('aria-atomic', 'true');
  region.className = 'sr-only';
  const lang = card.closest('[lang]')?.getAttribute('lang');
  if (lang) region.lang = lang;
  (card.closest('dialog[open]') ?? doc.body).append(region);
  let timer = 0;
  const look = (): void => {
    const now = performance.now();
    if (now - startedAt < TOAST_VOICE_MAX_WAIT_MS && trail.moving(now)) {
      timer = view.setTimeout(look, LOOK_AGAIN_MS);
      return;
    }
    const moved = held || trail.moving(now) || trail.lastMove() >= startedAt;
    trail.settle();
    card.removeAttribute('aria-live');
    const text = (body.textContent ?? '').trim();
    const gone = card.hasAttribute('data-ending-style') || !card.isConnected || card.checkVisibility?.() === false;
    if (!moved || text === '' || gone || card.contains(doc.activeElement)) {
      region.remove();
      return;
    }
    // A repeat of the same words is still a change for the screen reader.
    region.textContent = alternate ? `${text}\u00a0` : text;
    alternate = !alternate;
    timer = view.setTimeout(() => region.remove(), CLEAR_AFTER_MS);
  };
  timer = view.setTimeout(look, FIRST_LOOK_MS);
  return () => {
    view.clearTimeout(timer);
    card.removeAttribute('aria-live');
    region.remove();
  };
}
