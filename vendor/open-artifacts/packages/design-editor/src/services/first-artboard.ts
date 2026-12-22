/**
 * The first artboard of an empty canvas, added from the start card. The
 * viewer can type over its heading at once. Two things follow it:
 *
 * - `editedFirst` in the view context: they changed the starter (or added
 *   more) before the agent wrote anything, so the agent builds on it.
 * - When the agent starts working while the starter is still as it was
 *   added, the starter is taken off again so the agent starts fresh.
 */

import { uiFormat } from '../i18n/locale.ts';
import { boardTakesPart, elementsIn } from '../lib/selection.ts';
import { freeBoardName, newBoardSource } from '../lib/frame.ts';
import { isUntouchedStarter, PLAIN_PAINT, starterLabel, starterSource, type StarterSize, type StarterPaint } from '../lib/starter.ts';
import { useDocument } from '../state/document.ts';
import { useFirstArtboard } from '../state/first-artboard.ts';
import { useView } from '../state/view.ts';
import { templateOf, useAgent } from './agent.ts';
import { announce } from './announce.ts';
import { startTextEdit } from './commands.ts';
import { frameOf } from './frames.ts';
import { subscribeRemoteChanges } from './remote-changes.ts';
import { zoomToBoards } from './viewport.ts';
import { elementPath } from '@openartifactsai/dc';

/** A person starting alongside the agent sets the size and background of a blank page.
 * When working alone, they get a sample heading to type over. */
export function addStarter(size: StarterSize, blank: boolean, paint: StarterPaint = PLAIN_PAINT): string | null {
  const doc = useDocument.getState();
  if (doc.readOnly) return null;
  const taken = new Set([...Object.keys(doc.boards), ...Object.keys(doc.canvas.boards)]);
  const path = freeBoardName('Artboard', taken);
  const source = blank
    ? newBoardSource({ title: size.title, width: size.w, height: size.h, background: paint.ground ?? undefined })
    : starterSource(size, paint);
  const view = useView.getState();
  const entry: Parameters<typeof doc.createBoard>[2] = { x: 0, y: 0, w: size.w, h: size.h, title: size.title };
  if (view.page && doc.canvas.pages.length > 1 && view.page !== doc.canvas.pages[0]?.id) entry.page = view.page;
  doc.createBoard(path, source, entry);
  useFirstArtboard.setState({ started: { path, size, source, touched: blank, othersSince: false }, editedFirst: blank });
  view.setTool('select');
  zoomToBoards([path]);
  // Said again once the heading is open, after what the selection says.
  const added = uiFormat`${starterLabel(size)} artboard added`;
  announce(added);
  if (!blank) openHeading(path, source, added);
  return path;
}

/** Once the starter's frame has booted, its heading takes the typing (its words selected). */
function openHeading(path: string, source: string, added: string): void {
  const model = templateOf(source);
  const heading = model.elements.find((element) => element.tag === 'h1');
  if (!heading) return;
  const item = { tid: model.tidOf.get(heading)!, path: elementPath(model, heading), instance: 0 };
  let done = false;
  let stop = (): void => undefined;
  const open = (): void => {
    if (done || !useView.getState().frames[path]?.booted) return;
    // Once: starting the edit changes the view, which would call this again.
    done = true;
    stop();
    // After the frame's boot report has run its course and the frame has painted: started inside the report,
    // the edit's focus is lost to the page.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (useDocument.getState().boards[path]?.source !== source || useView.getState().textEdit) return;
      // The frame is new and has never had focus: give it focus first, or its field's focus() does nothing.
      frameOf(path)?.focus({ preventScroll: true });
      if (startTextEdit(path, item, 'all')) announce(added);
    }));
  };
  open();
  if (done) return;
  stop = useView.subscribe(open);
  setTimeout(() => stop(), 10_000);
}

/** The view context's `editedFirst`, kept up to date. */
function update(): void {
  const { started } = useFirstArtboard.getState();
  if (!started) return;
  const doc = useDocument.getState();
  const touched = started.touched || !isUntouchedStarter(doc.canvas, doc.boards[started.path]?.source, started);
  const anything = Object.keys(doc.canvas.boards).length + Object.keys(doc.canvas.notes).length > 0;
  const editedFirst = touched && anything && !started.othersSince;
  if (touched !== started.touched) useFirstArtboard.setState({ started: { ...started, touched } });
  if (editedFirst !== useFirstArtboard.getState().editedFirst) useFirstArtboard.setState({ editedFirst });
}

/** Whether the viewer is in the middle of something on the canvas (typing, a drag), which the take-back waits out. */
const inHand = (): boolean => {
  const view = useView.getState();
  return view.textEdit !== null || view.noteEdit !== null || useDocument.getState().gesture !== null;
};

/** The agent started working: an untouched starter goes, so it starts from a blank canvas. */
function takeBack(): void {
  const { started } = useFirstArtboard.getState();
  if (!started || started.touched || inHand()) return;
  const doc = useDocument.getState();
  if (!isUntouchedStarter(doc.canvas, doc.boards[started.path]?.source, started)) return;
  doc.deleteBoards([started.path]);
  useView.getState().select({ kind: 'none' });
  useFirstArtboard.setState({ started: null, editedFirst: false });
  announce(uiFormat`Artboard removed so that ${useAgent.getState().status.name} can start fresh`);
}

function keepFirstBoard(): void {
  const { started } = useFirstArtboard.getState();
  if (!started || started.touched || started.othersSince) return;
  useFirstArtboard.setState({ started: { ...started, touched: true } });
  update();
}

export function startFirstArtboard(): void {
  window.addEventListener('pointerdown', event => {
    if (event.target instanceof Element && event.target.closest('[data-canvas-surface], [data-outline-row], [data-outline-board]')) keepFirstBoard();
  }, true);
  useView.subscribe(({ selection }, previous) => {
    const { started } = useFirstArtboard.getState();
    if (!started || started.touched || started.othersSince || selection === previous.selection || !boardTakesPart(selection, started.path)) return;
    // The heading is selected automatically when its frame becomes ready.
    const items = elementsIn(selection, started.path);
    if (items.length === 1 && templateOf(started.source).elements[items[0]!.tid]?.tag === 'h1') return;
    // Esc walks from the heading up to its container and the board. Only
    // navigating out of the automatic edit leaves the example untouched.
    const before = elementsIn(previous.selection, started.path);
    if (before.length === 1 && (items.length === 0 || (items.length === 1 &&
      items[0]!.path.length < before[0]!.path.length &&
      items[0]!.path.every((v, i) => v === before[0]!.path[i])))) return;
    keepFirstBoard();
  });
  useDocument.subscribe((state, previous) => {
    if (state.canvas !== previous.canvas || state.boards !== previous.boards) update();
  });
  subscribeRemoteChanges(() => {
    const { started } = useFirstArtboard.getState();
    if (!started || started.othersSince) return;
    useFirstArtboard.setState({ started: { ...started, othersSince: true } });
    update();
  });
  useAgent.subscribe((state, previous) => {
    if (state.status.busy && !previous.status.busy) takeBack();
  });
}
