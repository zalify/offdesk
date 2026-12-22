/**
 * Keyboard shortcuts. Keys pressed inside an artboard frame arrive as
 * `key` events from the board runtime and go through the same table.
 */

import { uiText } from './i18n/locale.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { useDocument } from './state/document.ts';
import { NO_SELECTION, toggleGuides, useView, type Tool } from './state/view.ts';
import {
  deleteSelection,
  duplicateSelection,
  flipSelection,
  groupSelectedNotes,
  moveSelectedElements,
  nudgeSelection,
  redo,
  runAlign,
  selectAllSiblings,
  selectChild,
  selectParent,
  selectSibling,
  stackSelection,
  undo,
  wrapSelection,
} from './services/commands.ts';
import { boardsOnPage, notesOnPage } from '@openartifactsai/design-core';
import { copyToSystem, pasteFromSystem } from './services/clipboard.ts';
import { copyProperties, pasteProperties } from './services/properties.ts';
import { armScale, cancelScale, commitScale, useScale } from './services/scale.ts';
import { zoomStep, zoomTo, zoomToBoards, zoomToFit } from './services/viewport.ts';
import { backToCanvas, enterPrototype, screenFills } from './services/prototype.ts';
import { commitNoteTyping, focusNoteTyping } from './services/note-typing.ts';
import { frameKeyPressed, frameTouched } from './services/follow.ts';
import { openFind, stepFind, useFind, useFindOptions } from './services/find.ts';
import { commentModeOffered, leaveCommentMode, runCollabShortcut, toggleCommentMode } from './services/collab.ts';
import { designComments } from './services/comments.ts';
import { FOLD_OWNS_ESCAPE, isApplePlatform, isTextField } from '@openartifactsai/editor-kit';
import { copyAs } from './services/capture.ts';
import { historyShortcutOf, isCopyPngKey, isSaveKey, paintKeyOf, zoomKeyOf } from './lib/physical-keys.ts';
import { flush } from './services/sync.ts';
import { stackOrderOf } from './lib/stacking.ts';
import { alignActionOfKey } from './lib/align.ts';
import { swapSelectionPaint, unfillSelection } from './services/paint.ts';
import { isLockKey } from './lib/locks.ts';
import { toggleSelectionLock } from './services/locks.ts';
import { unlockedObjects } from '@openartifactsai/design-core';
import { altHeldAfter, spacePanAfter, type HeldKeyEvent } from './lib/held-keys.ts';
import { DIALOG_SELECTOR, controlTakesKey, dialogKeepsKey } from './lib/dialog-keys.ts';
import { spacePressesTarget } from '@openartifactsai/canvas-engine';
import { pressAgainMessage } from './lib/card-exit.ts';
import { cardExit } from './services/card-exit.ts';
import { placeWithEnter } from './services/board-draw.ts';
import { announce } from './services/announce.ts';
import { COMMITTED_ATTRIBUTE, committedFieldPasses, textHandoffMessage, textHandoffOf } from './lib/input-handoff.ts';
import { commitTextEdit } from './services/text-commit.ts';
import { tabFromText } from './services/table.ts';
import { outlineKeepsKey } from './lib/outline-keys.ts';
import { escapeGoesHome, regionStepOf } from './lib/focus-regions.ts';
import { focusHome, regionAt, rememberRegionFocus, stepRegion } from './services/focus-regions.ts';
import { boardsReached, elementGroupsOf } from './lib/selection.ts';
import { groupSelection, ungroupSelection } from './services/structure.ts';
import { noteCropKey } from './services/note-crop.ts';
import { stepArtboard } from './services/artboard-steps.ts';
import { isCharacterPress, isCommentChord, isHelpPress } from './lib/shortcut-sheet.ts';
import { toggleShortcutSheet, useSingleKeys } from './services/single-keys.ts';
import { copyCurrentPlaceLink, currentArtboard, linkablePage } from './services/page-link.ts';

/** A key press, from the window or from a frame. */
export interface KeyPress {
  key: string;
  /** Physical key (Alt changes `key` on macOS). */
  code?: string;
  meta: boolean;
  shift: boolean;
  alt: boolean;
  /** Held down and repeating. */
  repeat?: boolean;
  /** Ctrl without ⌘ (`meta` is either). */
  ctrl?: boolean;
}

const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'hand', a: 'board', b: 'board', s: 'sticky', t: 'title', r: 'rect', o: 'oval', l: 'line', p: 'pen' };

/**
 * Runs the shortcut for a key; returns whether it was handled. Copy, cut
 * and paste pressed in this window are left to the clipboard events
 * (`fromFrame` false); pressed inside an artboard frame they run here.
 */
export function runShortcut({ key, code, meta, shift, alt, repeat, ctrl }: KeyPress, fromFrame = false): boolean {
  const view = useView.getState();
  const doc = useDocument.getState();
  const lower = key.toLowerCase();

  // Cropping a note pauses the canvas shortcuts; a key from an artboard frame reaches it here.
  if (view.noteCrop) {
    if (fromFrame && noteCropKey({ key, code, meta, shift, alt })) return true;
    // What is left while cropping goes on: the canvas zoom keys (⌘ − = 0 1).
    if (useView.getState().noteCrop && !meta) return false;
  }

  // ⌘/ opens and closes the keyboard shortcuts sheet.
  if (isHelpPress({ key, meta, alt })) {
    toggleShortcutSheet();
    return true;
  }
  // ⌥⌘M turns comment mode on or off, whether single keys are on or off (C does while they are on).
  if (isCommentChord({ key, code, meta, shift, alt })) {
    if (!commentModeOffered() || document.querySelector(BLOCKING_POPUP)) return false;
    if (!repeat) toggleCommentMode();
    return true;
  }
  // Single-key shortcuts turned off: a character alone does nothing on the canvas.
  if (!useSingleKeys.getState().on && isCharacterPress({ key, meta, ctrl, alt })) return false;

  const scaling = useScale.getState().session !== null;
  if (scaling && key === 'Escape') {
    cancelScale();
    return true;
  }
  if (scaling && key === 'Enter') {
    commitScale();
    return true;
  }
  if (runCollabShortcut({ key, code, meta, shift, alt })) return true;
  const letter = code?.startsWith('Key') ? code.slice(3).toLowerCase() : lower;
  const elements = view.selection.kind === 'elements';
  const anyElements = elementGroupsOf(view.selection).length > 0;

  if (key === 'Escape') {
    if (view.composer) view.setComposer(false);
    else if (view.findOpen) useFind.getState().close();
    else if (view.noteEdit) commitNoteTyping();
    else if (view.playing && !view.screen) view.play(null);
    else if (view.mode === 'focused') view.focus(null);
    else if (view.tool !== 'select') view.setTool('select');
    else if (view.selection.kind === 'elements') selectParent();
    // With nothing selected, Escape in Prototype view closes the panel, and the screen plays again.
    else if (view.screen && view.panelOpen && view.selection.kind === 'none') view.togglePanel();
    else if (view.screen && view.selection.kind === 'none') backToCanvas();
    else view.select(NO_SELECTION);
    return true;
  }

  if (meta && !alt && !shift && key === 'Enter') {
    if (!repeat) enterPrototype();
    return true;
  }

  if (meta && alt && !shift) {
    // ⌥⌘L: a link to where you are, the artboard you are on or else the page in view.
    if (letter === 'l') {
      if (currentArtboard() || linkablePage()) void copyCurrentPlaceLink();
      return true;
    }
    if (letter === 'c') {
      copyProperties();
      return true;
    }
    if (letter === 'v') {
      if (!doc.readOnly) pasteProperties();
      return true;
    }
  }

  // ⌘G / ⇧⌘G: canvas notes group; elements inside an artboard wrap and
  // unwrap. `letter` reads the physical key, so non-Latin layouts work too.
  if (meta && !alt && letter === 'g') {
    if (doc.readOnly) return true;
    if (view.selection.kind === 'objects') groupSelectedNotes(shift ? 'ungroup' : 'group');
    else if (shift) ungroupSelection();
    else groupSelection();
    return true;
  }

  // ⌘F: find in the design; F3 / ⇧F3 step through the matches.
  if (meta && !alt && !doc.readOnly && letter === 'h' && shift === isApplePlatform()) {
    openFind(true);
    return true;
  }
  if (meta && !alt && !shift && letter === 'f') {
    openFind();
    return true;
  }
  if (key === 'F3' && view.findOpen) {
    stepFind(shift ? -1 : 1);
    return true;
  }

  if (isCopyPngKey({ key, code, meta, shift, alt })) {
    void copyAs('png');
    return true;
  }

  // ⌘L / ⇧⌘L: lock or unlock the selection. Claimed even when held down,
  // so the browser never takes it.
  if (isLockKey({ key, code, meta, alt })) {
    if (!repeat && !doc.readOnly) toggleSelectionLock();
    return true;
  }

  if (runHistoryOrStacking({ key, code, meta, shift, alt, ctrl }, view.mode === 'focused')) return true;

  if (meta) {
    if (handleZoomKey(key)) return true;
    switch (lower) {
      case 'c':
      case 'x':
        if (!fromFrame || shift || alt) return false;
        copyToSystem(lower === 'x');
        return true;
      case 'v':
        if (!fromFrame || shift || alt) return false;
        void pasteFromSystem();
        return true;
      case 'd':
        duplicateSelection();
        return true;
      case 'a': {
        if (view.selection.kind === 'elements') {
          selectAllSiblings();
          return true;
        }
        // Prototype view has nothing else to select.
        if (view.screen) return true;
        // Locked artboards and notes are left out.
        const page = view.page;
        const free = unlockedObjects(doc.canvas, boardsOnPage(doc.canvas, page), notesOnPage(doc.canvas, page));
        view.select({ kind: 'objects', boards: free.boards, notes: free.notes });
        return true;
      }
      case '\\':
        view.togglePanel();
        return true;
      case 'enter':
        if (!shift || alt || doc.readOnly) return false;
        view.setComposer(true);
        return true;
      case 'k':
        if (!elements || shift || alt || doc.readOnly) return false;
        armScale();
        return true;
      default:
        return false;
    }
  }

  if (view.mode === 'focused') return false;

  const zoomKey = zoomKeyOf({ key, code, meta, shift, alt });
  if (zoomKey) {
    const s = view.selection;
    if (screenFills(view)) return true;
    if (zoomKey === 'fit') zoomToFit();
    else if (zoomKey === 'actual') zoomTo(1);
    else if (boardsReached(s).length) zoomToBoards(boardsReached(s));
    return true;
  }

  switch (key) {
    case 'Delete':
    case 'Backspace':
      if (doc.readOnly) return false;
      deleteSelection();
      return true;
    case 'Tab':
      selectSibling(shift ? -1 : 1);
      return true;
    case 'Enter':
      if (shift && view.selection.kind === 'elements') selectParent();
      else if (!repeat && !doc.readOnly && placeWithEnter(view.tool)) return true;
      else selectChild();
      return true;
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      const step = shift ? 10 : 1;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      if (view.selection.kind === 'elements') {
        // Positioned elements move; elements in the flow stay put.
        if (!doc.readOnly && moveSelectedElements(dx, dy, { coalesce: 'nudge' }) && !repeat) {
          announce(dx < 0 ? uiText('Moved left') : dx > 0 ? uiText('Moved right') : dy < 0 ? uiText('Moved up') : uiText('Moved down'));
        }
        return true;
      }
      if (view.selection.kind === 'mixed') {
        if (!doc.readOnly) {
          nudgeSelection(dx, dy);
          if (!repeat) announce(dx < 0 ? uiText('Moved left') : dx > 0 ? uiText('Moved right') : dy < 0 ? uiText('Moved up') : uiText('Moved down'));
        }
        return true;
      }
      if (view.selection.kind !== 'objects') return false;
      nudgeSelection(dx, dy);
      return true;
    }
    default:
      break;
  }
  // ⌥A / H / D / W / V / S: align the selected elements (with each other, or one inside its parent).
  const align = elements && !doc.readOnly ? alignActionOfKey({ key, code: code ?? '', alt, meta, ctrl: Boolean(ctrl), shift }) : null;
  if (align) {
    if (!repeat) runAlign(align);
    return true;
  }
  if (runPaintKey({ key, code, meta, shift, alt })) return true;
  if (view.selection.kind === 'mixed' && anyElements && !alt && shift && !doc.readOnly && (letter === 'h' || letter === 'v')) {
    flipSelection(letter === 'h' ? 'x' : 'y');
    return true;
  }
  if (elements && !alt && !doc.readOnly) {
    if (shift && letter === 'h') {
      flipSelection('x');
      return true;
    }
    if (shift && letter === 'v') {
      flipSelection('y');
      return true;
    }
    if (shift && letter === 'a') {
      wrapSelection('flex');
      return true;
    }
    if (!shift && letter === 'k') {
      armScale();
      return true;
    }
  }
  if (!alt && shift && letter === 'g') {
    if (!repeat && !view.playing) toggleGuides();
    return true;
  }
  if (!alt && shift && lower === 'l' && !doc.readOnly) {
    view.setTool('arrow');
    return true;
  }
  if (!alt && shift && letter === 's' && !doc.readOnly) {
    view.setTool('section');
    return true;
  }
  // ⇧T: the Table tool (inside an artboard).
  if (!alt && shift && letter === 't' && !doc.readOnly) {
    view.setTool('table');
    return true;
  }
  // ⇧P: the Pen (bezier paths; P stays the Pencil). ⇧I: place an image.
  if (!alt && shift && letter === 'p' && !doc.readOnly) {
    view.setTool('path');
    return true;
  }
  if (!alt && shift && letter === 'i' && !doc.readOnly) {
    view.setTool('image');
    return true;
  }
  // N / ⇧N: the next or previous artboard of the page; an open menu or dialog keeps the key.
  if (!alt && !meta && !ctrl && letter === 'n') {
    if (document.querySelector(BLOCKING_POPUP)) return false;
    stepArtboard(shift ? -1 : 1);
    return true;
  }
  if (!alt && !shift && TOOL_KEYS[lower] && (!doc.readOnly || TOOL_KEYS[lower] === 'select' || TOOL_KEYS[lower] === 'hand')) {
    // V also ends comment mode, even with Select already picked.
    if (TOOL_KEYS[lower] === 'select') leaveCommentMode();
    view.setTool(TOOL_KEYS[lower]);
    return true;
  }
  return false;
}

/**
 * ⌘Z / ⇧⌘Z and Ctrl+Y by the physical key (see `historyShortcutOf`); the stacking
 * shortcuts (see `stackOrderOf`). With ⌘ they are always claimed, so the
 * browser never takes them; bare brackets only when something restacks,
 * and not while an artboard plays.
 */
function runHistoryOrStacking(press: KeyPress, playing: boolean): boolean {
  const apple = isApplePlatform();
  const history = historyShortcutOf(press);
  if (history) {
    if (history === 'undo') undo();
    else redo();
    return true;
  }
  const order = stackOrderOf(press, apple);
  if (!order || (!press.meta && playing)) return false;
  return stackSelection(order) || press.meta;
}

/** X takes the fill away, ⇧X swaps fill and stroke, on the selected elements or shape notes. */
function runPaintKey(press: KeyPress): boolean {
  const paint = paintKeyOf(press);
  if (!paint || useDocument.getState().readOnly) return false;
  return paint === 'swap' ? swapSelectionPaint() : unfillSelection();
}

/** Right after the address field closes by keyboard, the first Delete only says to press it again. */
function swallowedAfterCard(press: { key: string; repeat?: boolean }): boolean {
  const after = cardExit.keyDown(press);
  if (after === 'first') announce(pressAgainMessage(press.key, isApplePlatform()));
  return after !== null;
}

/** Installs the window listeners. */
export function installKeyboard(): () => void {
  const inDialog = (target: EventTarget | null): boolean => Boolean((target as Element | null)?.closest?.(DIALOG_SELECTOR));
  const held = (event: KeyboardEvent): void => {
    const view = useView.getState();
    const press = event as KeyboardEvent & HeldKeyEvent;
    view.setAltHeld(altHeldAfter(press));
    if (event.key !== ' ' && view.spacePan) view.setSpacePan(spacePanAfter(true, press));
  };
  const down = (event: KeyboardEvent): void => {
    held(event);
    // A focused row of the layers list walks the list with these; Delete, ⌘C and the rest still reach the canvas.
    if ((event.target as Element | null)?.matches?.('[role="treeitem"]') && outlineKeepsKey({ key: event.key, shift: event.shiftKey, meta: event.metaKey || event.ctrlKey, alt: event.altKey })) return;
    if (event.key === ' ' && !isTextField(event.target) && !inDialog(event.target)) {
      useView.getState().setSpacePan(spacePanAfter(useView.getState().spacePan, event as KeyboardEvent & HeldKeyEvent));
      // A tap of Space still presses the focused button (the canvas keeps the key up from it once the hold has panned).
      if (event.repeat || !spacePressesTarget(event.target)) event.preventDefault();
      return;
    }
    const press: KeyPress = { key: event.key, code: event.code, meta: event.metaKey || event.ctrlKey, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat, ctrl: event.ctrlKey && !event.metaKey };
    // ⌘S never saves the web page; a field has committed its value by now.
    if (isSaveKey(press)) {
      if (event.defaultPrevented) return;
      event.preventDefault();
      saveNow();
      return;
    }
    // ⌘/ works from a text field too.
    if (isHelpPress(press) && isTextField(event.target)) {
      event.preventDefault();
      toggleShortcutSheet();
      return;
    }
    // So does ⌥⌘M (comment mode).
    if (isCommentChord(press) && isTextField(event.target)) {
      if (!event.defaultPrevented && runShortcut(press)) event.preventDefault();
      return;
    }
    // F6 / ⇧F6 step between the page's regions (Escape in the selection bar: `escapeHome`).
    const region = regionStepOf(press);
    if (region || (event.key === 'F6' && event.repeat)) {
      if (region && !event.defaultPrevented && !isComposingKey(event) && !document.querySelector(BLOCKING_POPUP)) stepRegion(region);
      event.preventDefault();
      return;
    }
    // The address card just closed keeps the focus while it animates out: a Delete there goes where the focus is going.
    const fromCard = cardExit.leftIn(event, event.target);
    if (isTextField(event.target) && !fromCard) {
      if ((event.target as Element).closest('[data-focus-region="find"]') && !event.defaultPrevented && !isComposingKey(event)) {
        const dir = historyShortcutOf(press);
        const step = useFindOptions.getState().lastEdit;
        const history = dir && step && useDocument.getState()[dir].at(-1) === step;
        const open = press.meta && !press.alt && (press.code === 'KeyF' || press.code === 'KeyH');
        if (history || open || press.key === 'F3') {
          if (runShortcut(press)) event.preventDefault();
          return;
        }
      }
      // A field committed with Enter hands shortcuts with a modifier to the canvas.
      const committed = (event.target as Element).hasAttribute(COMMITTED_ATTRIBUTE);
      if (!committed || event.defaultPrevented || isComposingKey(event) || !committedFieldPasses(press)) return;
      if (runShortcut(press)) event.preventDefault();
      return;
    }
    // Escape in an open menu or popover closes just that, not the selection (or a text edit).
    if (!fromCard && event.key === 'Escape' && (event.target as Element | null)?.closest?.('[role="menu"], [role="dialog"], [role="listbox"]')) return;
    // Enter on a focused button presses it, not a canvas shortcut (Space did above).
    if (!fromCard && controlTakesKey(event.key, event.target, event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    // In a dialog or popover, Enter or Space presses its button and Delete deletes nothing behind it.
    if (!fromCard && dialogKeepsKey(event.key) && inDialog(event.target)) return;
    if (swallowedAfterCard(event)) {
      event.preventDefault();
      return;
    }
    // An artboard's text box still open: write its words first.
    const handoff = useView.getState().textEdit ? textHandoffOf(press, isApplePlatform()) : null;
    if (handoff) {
      if (!commitTextEdit()) {
        event.preventDefault();
        return;
      }
      if (handoff === 'hold') {
        event.preventDefault();
        announce(textHandoffMessage(press, isApplePlatform(), useView.getState().selection.kind !== 'none'));
        return;
      }
    }
    const handled = runShortcut(press);
    if (handled) event.preventDefault();
  };
  // Ahead of a tooltip open on the focused button, which would take that Escape for itself.
  const escapeHome = (event: KeyboardEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    const press = { key: event.key, meta: event.metaKey || event.ctrlKey, shift: event.shiftKey, alt: event.altKey };
    // An open "More tools" card of the strip takes the Escape first.
    if (event.defaultPrevented || target?.closest(FOLD_OWNS_ESCAPE)) return;
    // A tooltip on the picker or Back button must not swallow the first Escape.
    if (event.key === 'Escape' && !event.repeat && !press.meta && !press.shift && !press.alt &&
        useView.getState().screen && target?.closest('[data-play-control]') &&
        !document.querySelector(BLOCKING_POPUP) && !isComposingKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      runShortcut({ ...press, repeat: false });
      return;
    }
    // On the strip of a sticky being typed, Escape goes back to the typing.
    if (event.key === 'Escape' && target?.closest('[data-note-typing-strip]') && useView.getState().noteEdit) {
      event.preventDefault();
      event.stopPropagation();
      focusNoteTyping();
      return;
    }
    if (!escapeGoesHome(press, { region: regionAt(target), inField: isTextField(target), expanded: target?.getAttribute('aria-expanded') === 'true' })) return;
    event.preventDefault();
    event.stopPropagation();
    focusHome();
  };
  const up = (event: KeyboardEvent): void => {
    held(event);
    cardExit.keyUp(event.key);
    if (event.key === ' ') useView.getState().setSpacePan(false);
  };
  const cancelCard = (): void => cardExit.cancel();
  const blur = (): void => {
    cardExit.cancel();
    useView.getState().setSpacePan(false);
    useView.getState().setAltHeld(false);
  };
  // While a note is cropped, its keys come first (services/note-crop.ts); fields and a focused button keep theirs.
  const cropKeys = (event: KeyboardEvent): void => {
    if (!useView.getState().noteCrop || event.defaultPrevented || isComposingKey(event)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (isTextField(target) || (target instanceof HTMLElement && target.isContentEditable)) return;
    if ((event.key === 'Enter' || event.key === ' ') && target?.closest('button, [role="button"]')) return;
    if (!noteCropKey({ key: event.key, code: event.code, meta: event.metaKey || event.ctrlKey, shift: event.shiftKey, alt: event.altKey }, target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // In comment mode the annotation tools take their keys before the canvas's, single-key shortcuts on or off: V, P, R,
  // O, A, L, T pick a tool, Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z undo and redo marks, arrows, Delete and Enter work on the
  // selected mark, and Esc drops a press or the selection first. Typing (the comment, a text label) keeps its keys.
  const annotateKeys = (event: KeyboardEvent): void => {
    const tools = designComments.annotate;
    if (!tools || event.defaultPrevented || !designComments.store.getState().on || isComposingKey(event)) return;
    const target = event.composedPath()[0] ?? event.target;
    if (isTextField(target) || (target instanceof Element && target.closest('[role="dialog"],[role="menu"],[role="alertdialog"]'))) return;
    const apple = isApplePlatform();
    const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const taken = event.key === 'Escape' ? tools.escape() : tools.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
    if (!taken) return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('keydown', annotateKeys, true);
  // First of the canvas's capture listeners, so cropping sees its keys before Escape goes home.
  const offCrop = (() => {
    window.addEventListener('keydown', cropKeys, true);
    return () => window.removeEventListener('keydown', cropKeys, true);
  })();
  window.addEventListener('keydown', escapeHome, true);
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  document.addEventListener('focusin', rememberRegionFocus);
  window.addEventListener('blur', blur);
  window.addEventListener('pointerdown', cancelCard, true);
  return () => {
    window.removeEventListener('keydown', annotateKeys, true);
    offCrop();
    window.removeEventListener('pointerdown', cancelCard, true);
    window.removeEventListener('keydown', escapeHome, true);
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    document.removeEventListener('focusin', rememberRegionFocus);
    window.removeEventListener('blur', blur);
  };
}

/** ⌘S: writes an open text box and saves at once (nothing to save when read-only). */
function saveNow(): void {
  if (useDocument.getState().readOnly) return;
  if (commitTextEdit()) void flush();
}

/** Open dialogs and menus keep F6 to themselves. */
const BLOCKING_POPUP = '[role="dialog"]:not([data-toast]), [role="alertdialog"]:not([data-toast]), [role="menu"]';
let lastFrameRegionStep = 0;

/** Ctrl/⌘ zoom commands from the editor or a playing frame. Fill has no camera. */
export function handleZoomKey(key: string, fromFrame = false): boolean {
  const step = key === '=' || key === '+' ? 1 : key === '-' ? -1 : key === '0' ? 0 : null;
  if (step === null) return false;
  const view = useView.getState();
  if (view.mode === 'focused') view.focusedZoom?.(step);
  else if (!screenFills(view)) {
    if (fromFrame) frameTouched();
    if (step === 0) zoomTo(1);
    else zoomStep(step);
  }
  return true;
}

/** Keys forwarded by an artboard frame. */
export function handleFrameKey(press: KeyPress): void {
  if (press.key === 'Tab' && !press.meta && !press.alt && useView.getState().textEdit) {
    tabFromText(press.shift);
    return;
  }
  if (press.key === ' ') return;
  if (isSaveKey(press)) {
    saveNow();
    return;
  }
  if (press.key === 'F6') {
    const region = regionStepOf(press);
    const now = Date.now();
    // Out of the artboard to the next region, at most a few times a second.
    if (region && now - lastFrameRegionStep > 150 && !document.querySelector(BLOCKING_POPUP)) {
      lastFrameRegionStep = now;
      stepRegion(region);
    }
    return;
  }
  frameKeyPressed(press.key);
  if (swallowedAfterCard(press)) return;
  runShortcut(press, true);
}
