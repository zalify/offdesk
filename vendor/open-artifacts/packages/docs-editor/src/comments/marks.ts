/**
 * Comment marks in the doc: the shared annotation tools (editor-kit) joined to the doc's own comments.
 *
 * - Comment mode is the comments controller's `on`, which the Shell's comments button turns on and off; with it the
 *   tools' toolbar takes the place of the toolbar at the foot of the page. The Comment tool leaves the page as it is
 *   (select words, cells or a block and comment, type, suggest); the other tools draw over the page.
 * - The doc's composer and the tools' draft go together: "Write comment" opens the doc's composer on what the marks
 *   hang on, and "Add marks" hides it (its words kept) until the marks are done.
 * - A comment with marks is posted the doc's own way (its label, checks, "Send to agent", offline queue), with the marks
 *   and their picture.
 * - In comment mode Escape and the tools' keys reach the tools first, unless a text field or the doc's text has the
 *   keyboard: typing stays typing.
 */
import { isApplePlatform, isTextField, marksBounds, type MessageOptions } from '@openartifactsai/editor-kit';
import { useEffect, useState, type RefObject } from 'react';
import { isComposingKey } from '@openartifactsai/ui';
import { getDocs, setDocs } from '../app/store.ts';
import { type DocAnchor, serializeAnchor } from './anchor.ts';
import { type MarksToPost, composerForAnchor, createThread } from './actions.ts';
import { marksLayer } from './doc-annotate.ts';
import { type Composer, docComments, setComposerAside, setCommentUi, setMarksPoster, threadById, useCommentUi } from './store.ts';

const sameAnchor = (a: DocAnchor | null, b: DocAnchor | null): boolean => !!a && !!b && serializeAnchor(a) === serializeAnchor(b);

/** The composer hidden while marking ("Add marks"): it comes back with its words when the marks are written. */
let hidden: Composer | null = null;
/** Who the comment being posted with marks is assigned to (the composer's "Assign to" box). */
let assigning: string | null = null;

/** The annotation tools of the doc's comments. */
export const annotate = docComments.annotate!;

/** Turns comment mode on or off; off asks first when marks are not posted. */
export function setCommentMode(on: boolean, tool?: Parameters<typeof annotate.setTool>[0]): void {
  const state = docComments.store.getState();
  if (!state.available) return;
  if (!on) {
    if (state.on) annotate.requestClose();
    return;
  }
  if (getDocs().comments === 'hidden') setDocs({ comments: 'margin' });
  if (!state.on) state.setOn(true);
  if (tool) annotate.setTool(tool);
}

/** "Add marks" on the composer: it hides, its words kept, and the pen is taken up. */
export function keepMarking(): void {
  const composer = useCommentUi.getState().composer;
  setCommentMode(true);
  if (composer) {
    hidden = composer;
    // The tools keep what the comment is on, so the marks hang there too.
    docComments.store.setState({ draft: composer.anchor });
  }
  annotate.keepMarking();
  if (composer) setCommentUi({ composer: null });
}

/** Opens the doc's composer on what the marks hang on (the tools' "Write comment"). */
function openMarksComposer(anchor: DocAnchor): void {
  const composer = hidden && sameAnchor(hidden.anchor, anchor) ? hidden : composerForAnchor(anchor);
  hidden = null;
  if (getDocs().comments === 'hidden') setDocs({ comments: 'margin' });
  setComposerAside(true);
  setCommentUi(state => ({ composer, composerOpened: state.composerOpened + 1, activePlace: null, editing: null }));
}

/** Posts a comment with marks from the composer: the tools take the picture, then this posts it. */
export function postWithMarks(composer: Composer, text: string, send: boolean, assign: string | null): Promise<boolean> {
  assigning = assign;
  return annotate.post(composer.anchor, text, { send });
}

/** Whether the composer's comment goes with marks: they wait, in the space showing. */
export const marksWaiting = (): boolean => annotate.ready() && annotate.marks().length > 0;

setMarksPoster(async (anchor: DocAnchor, text: string, options?: MessageOptions) => {
  const open = useCommentUi.getState().composer;
  const composer = open && sameAnchor(open.anchor, anchor) ? open : composerForAnchor(anchor);
  const marks: MarksToPost | undefined = options?.annotation ? { annotation: options.annotation, ...(options.detail ? { detail: options.detail } : {}) } : undefined;
  const saved = await createThread(text, composer, options?.send ?? false, assigning, marks);
  if (saved) {
    assigning = null;
    hidden = null;
  }
  return saved;
});

// The composer and the tools' draft go together.
useCommentUi.subscribe((next, prev) => {
  if (next.composer === prev.composer) return;
  const draft = docComments.store.getState().draft;
  const anchor = next.composer?.anchor ?? null;
  if (!anchor) {
    if (draft !== null) docComments.store.setState({ draft: null });
  } else if (!sameAnchor(draft, anchor)) docComments.store.setState({ draft: anchor });
});
docComments.store.subscribe((next, prev) => {
  if (next.draft === prev.draft || next.draft === null) return;
  if (sameAnchor(useCommentUi.getState().composer?.anchor ?? null, next.draft)) return;
  openMarksComposer(next.draft);
});

/** Where a thread's posted marks are drawn on screen now (client px), or `null` when they are not drawn. */
export function drawnMarksBox(id: string): { left: number; top: number; right: number; bottom: number } | null {
  const thread = threadById(id);
  const element = marksLayer();
  const view = thread && element ? annotate.view(thread) : null;
  const box = view?.kind === 'marks' ? marksBounds(view.marks) : null;
  if (!box || !element) return null;
  const at = element.getBoundingClientRect();
  return { left: at.left + box.x, top: at.top + box.y, right: at.left + box.x + box.w, bottom: at.top + box.y + box.h };
}

/**
 * Whether `element` would cover the marks of the open thread `id` (`null`: none open), followed frame by frame while
 * it is open: the page scrolls and reflows under both.
 */
export function useOverOpenMarks(element: RefObject<HTMLElement | null>, id: string | null): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!id) {
      setOver(false);
      return;
    }
    let frame = 0;
    const check = (): void => {
      const marks = drawnMarksBox(id);
      const own = element.current?.getBoundingClientRect();
      setOver(!!marks && !!own && own.width > 0 && own.left < marks.right && own.right > marks.left && own.top < marks.bottom && own.bottom > marks.top);
      frame = requestAnimationFrame(check);
    };
    check();
    return () => cancelAnimationFrame(frame);
  }, [element, id]);
  return over;
}

/** The element a key event came from, inside shadow roots too. */
const origin = (event: Event): Element | null => {
  const first = event.composedPath()[0];
  return first instanceof Element ? first : null;
};

/** The keyboard is somewhere that types: a field, or the doc's text. */
function typing(target: Element | null): boolean {
  if (!target) return false;
  return isTextField(target) || !!target.closest('[contenteditable="true"], [contenteditable=""]');
}

/** C, where nothing types, turns comment mode on and off (as the comments button's tip says). */
function toggleKey(event: KeyboardEvent, target: Element | null): boolean {
  if (event.key !== 'c' && event.key !== 'C') return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat || typing(target)) return false;
  if (target?.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return false;
  const { on, available } = docComments.store.getState();
  if (!available || useCommentUi.getState().composer) return false;
  setCommentMode(!on);
  return true;
}

/** In comment mode, Escape and the tools' keys go to the tools before the page's own handlers. */
function onKey(event: KeyboardEvent): void {
  const state = docComments.store.getState();
  if (event.defaultPrevented || isComposingKey(event)) return;
  const target = origin(event);
  const tools = annotate.store.getState();
  // A label being typed, or the "Discard your marks?" question, keeps its own keys.
  if (tools.text || tools.confirm) return;
  if (toggleKey(event, target)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (!state.on) return;
  if (event.key === 'Escape') {
    if (annotate.escape()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (typing(target) || target?.closest('[role="dialog"], [role="menu"], [data-comment-card]')) return;
    event.preventDefault();
    event.stopPropagation();
    annotate.requestClose();
    return;
  }
  if (typing(target)) return;
  const mod = isApplePlatform() ? event.metaKey : event.ctrlKey;
  if (annotate.key({ key: event.key, code: event.code, meta: mod, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat })) {
    event.preventDefault();
    event.stopPropagation();
  }
}

if (typeof window !== 'undefined') window.addEventListener('keydown', onKey, true);
