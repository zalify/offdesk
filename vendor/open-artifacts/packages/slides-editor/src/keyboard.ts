/**
 * Keyboard shortcuts of the editor (presenting has its own, in the
 * presenter). Shortcuts never fire while typing in a field or editing text,
 * except the few that make sense there (undo/redo stay native in text).
 *
 * | Keys            | Action                                        |
 * |-----------------|-----------------------------------------------|
 * | ⌘Z / ⇧⌘Z, Ctrl+Y | Undo / redo                                   |
 * | ⌘M              | New slide (layout picker)                     |
 * | ⌘D              | Duplicate (elements or slides)                |
 * | ⌫ / Delete      | Delete (elements or slides)                   |
 * | ⌘A              | Select all                                    |
 * | ⌘G / ⇧⌘G        | Group / ungroup (find next / previous when the find bar is open) |
 * | ] / [           | Bring to front / send to back                 |
 * | ⌘] / ⌘[         | Bring forward / send backward one layer       |
 * | ⌥⌘] / ⌥⌘[       | Bring to front / send to back (Ctrl+Shift+] / [ off the Mac) |
 * | ⌥⌘C / ⌥⌘V       | Copy / paste style                            |
 * | ⇧⌘L             | Lock / unlock (held: once)                    |
 * | ⌥A H D / ⌥W V S | Align left, centers, right / top, middles, bottom |
 * | K               | Scale…                                        |
 * | ⌘K              | While typing: link the selected text          |
 * | T R ⇧R O D L ⇧L | Text, rectangle, rounded, ellipse, diamond, line, connector tools |
 * | Arrows          | Move 8px (Shift: 1px); no selection: previous / next slide |
 * | Enter / ⇧Enter  | Into a group or text / back out               |
 * | Tab / ⇧Tab      | Next / previous element                       |
 * | Esc             | Cancel tool, end editing, clear selection     |
 * | ⌘F, ⌘G, F3      | Find, next match                              |
 * | ⌥⌘L             | Copy the slide's link                         |
 * | ⌘Enter / ⇧⌘Enter| Present from this slide / from the start     |
 * | C               | Comment mode                                  |
 * | F6              | Focus the formatting toolbar                  |
 * | ←↑→↓ / + / -    | While cropping: move / zoom the picture        |
 * | ⌘= ⌘- ⌘0        | Zoom in / out / fit                           |
 * | Space (held)    | Drag the stage around (Shift+Space too)       |
 * | ⌥ (held)        | Distances from the selection to the hovered element |
 * | ⌘\              | Show / hide the properties panel              |
 * | PgUp / PgDn     | Previous / next slide                         |
 * | ?               | Keyboard shortcuts                            |
 */

import { useDeck } from './state/deck.ts';
import { useUi } from './state/ui.ts';
import { isSingleKey, useSingleKeys } from './state/single-keys.ts';
import { nextZoomStep } from '@openartifactsai/canvas-engine/camera';
import { zoomBoard } from './lib/canvas-zoom.ts';
import { navigateThumbnails } from './components/useSlideDrag.ts';
import { maxStageScale, stageScale, useView } from './state/view.ts';
import { clipboardRegion } from './services/clipboard.ts';
import { pasteToReplace } from './services/paste-replace.ts';
import {
  alignEdgeForKey,
  alignSelection,
  canChange,
  copySlideLink,
  copyStyle,
  currentSlide,
  cycleSelection,
  deleteSelection,
  deleteSlides,
  duplicateSelection,
  duplicateSlides,
  enterSelection,
  exitSelection,
  groupSelection,
  nudgeSelection,
  pasteStyle,
  redo,
  reorderSelection,
  selectAll,
  selectionLockRefusal,
  stepSlide,
  targetSlides,
  toggleSelectionLock,
  undo,
  ungroupSelection,
} from './services/commands.ts';
import { useAgent } from './services/agent.ts';
import { maybeSession } from './services/session.ts';
import { setCommenting, slidesComments, useComments } from './services/comments.ts';
import { COMMENT_TARGET } from './lib/comment-targets.ts';
import { setSearchOptions, useFind } from './services/find.ts';
import { scaleKey, startScale } from './services/scale.ts';
import { playableSlides } from './services/present.ts';
import { startShow } from './services/show.ts';
import { cropKey } from './components/stage/crop-session.ts';
import { undoesScrub } from './lib/number-scrub.ts';
import { keepsOwnUndo } from './lib/typed-in.ts';
import { isCopySlideLinkKey } from './lib/slide-link.ts';
import { isLockShortcut, refusedWhenLocked } from './lib/locks.ts';
import { isStrikeKey, listKey, textSizeKey } from './lib/text-keys.ts';
import { hasSelectedText, toggleSelectionMark, stepSelectionTextSize, toggleSelectionList, toggleSelectionStrike } from './services/text-commands.ts';
import { shownFontSize } from './components/properties/resolve.ts';
import { commandLetter, holdsLayerKeyInField, layerMoveKey, undoRedoKey } from './lib/shortcut-keys.ts';
import { isApplePlatform, isTextField } from '@openartifactsai/editor-kit';
import { flushSync } from 'react-dom';
import { acceptsLabel, isLocked, nodeAt } from '@openartifactsai/slides-core';
import { REVEAL_FOCUS_EVENT, ZOOM_SELECTION_EVENT, ZOOM_STEP_EVENT } from './lib/reveal.ts';
import { isComposingKey, shortcutLetter } from '@openartifactsai/ui';
import { hasOpenOverlay } from './lib/open-overlay.ts';
import { isSpaceKey } from './lib/space-pan.ts';
import { holdSpace, installStageKeys } from './services/stage-keys.ts';

/**
 * True when the key event comes from a field that takes typing, or from a
 * dialog, menu or popup list that handles its own keys. The editor's own slide
 * lists (the rail, grid and canvas: multi-select listboxes) keep the shortcuts.
 */
function typing(event: KeyboardEvent): boolean {
  const el = event.target as HTMLElement | null;
  if (!el) return false;
  const inside = Boolean(el.closest('[contenteditable="true"],[role="dialog"],[role="menu"],[role="listbox"]:not([aria-multiselectable])'));
  // A slider, check box or other control without text has no undo of its own: the deck's applies.
  if (undoRedoKey(event) !== null) return keepsOwnUndo(el) || inside;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || inside;
}

/** True for a plain Enter or Space on a focused button or link: the control handles it. */
function pressesControl(event: KeyboardEvent): boolean {
  if ((event.key !== 'Enter' && event.key !== ' ') || event.metaKey || event.ctrlKey || event.altKey) return false;
  const el = event.target as HTMLElement | null;
  return Boolean(el?.closest('button,a[href],[role="button"]'));
}

/** True when the key event comes from a keyboard target of comment mode on the stage. */
function onCommentTarget(event: KeyboardEvent): boolean {
  return event.target instanceof Element && event.target.closest(`[${COMMENT_TARGET}]`) !== null;
}

/**
 * True when Space belongs to something other than the one-slide stage, so
 * holding it does not drag the stage: a field, a control, the text being
 * typed, or the focus somewhere off the stage (the rail, a panel). A comment
 * target's Space still drags; the target comments only if it comes up undragged.
 */
function spaceIsElsewhere(event: KeyboardEvent): boolean {
  const view = useView.getState();
  if (view.textEdit || hasOpenOverlay()) return true;
  if (!onCommentTarget(event) && (typing(event) || pressesControl(event))) return true;
  if (!(view.mode === 'edit' || view.canvasEdit)) return true;
  const el = event.target instanceof Element ? event.target : null;
  // `main` holds the stage: the focus lands there when a banner it was on is dismissed.
  return !(el === null || el === document.body || el === document.documentElement || el.tagName === 'MAIN' || el.closest('[data-open-artifacts-stage]'));
}

/** Zooms the stage one step in (1) or out (-1); what was in view stays in view. */
export function zoomStep(direction: 1 | -1): void {
  const view = useView.getState();
  if (view.mode === 'canvas' && !view.canvasEdit) return zoomBoard(direction);
  const current = stageScale(view);
  const next = nextZoomStep(current, direction, view.fitScale, maxStageScale(view.fitScale));
  if (next === current) return;
  window.dispatchEvent(new Event(ZOOM_STEP_EVENT));
  view.setZoom(next);
}

/** The last press was on the slide and no other key came since. */
let typeArmed = false;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Meta', 'Alt', 'AltGraph', 'CapsLock']);

/** A key that types a character into text: one character, a dead key or an input method's key. */
function typesCharacter(event: KeyboardEvent, apple: boolean): boolean {
  if (event.metaKey || event.key === ' ' || event.code === 'Space') return false;
  if ((event.ctrlKey || event.altKey) && (apple ? event.ctrlKey : !event.getModifierState?.('AltGraph'))) return false;
  return [...event.key].length === 1 || event.key === 'Dead' || event.key === 'Process';
}

/** With single-key shortcuts on, the keys that stay commands even on selected text: / [ ] and the 0 of 100%. */
function singleKeyCommand(event: KeyboardEvent): boolean {
  return useSingleKeys.getState().on && (event.key === '/' || event.key === '[' || event.key === ']' || (shiftZoomKey(event) === 'actual' && !/^\d$/.test(event.key)));
}

/** Starts editing the one selected text element, its editor focused before the key lands. False when nothing starts. */
function startTypingInSelection(): boolean {
  const view = useView.getState();
  const slide = currentSlide();
  const path = view.selection.length === 1 ? view.selection[0] : undefined;
  if (!slide || !path || !view.current || view.textEdit || view.cropping || view.tool !== 'select' || view.mode !== 'edit' && !view.canvasEdit) return false;
  if (!canChange() || isLocked(slide, path)) return false;
  const node = nodeAt(slide, path);
  if (!node || (node.kind !== 'text' && node.kind !== 'list' && node.kind !== 'textbox' && !acceptsLabel(node))) return false;
  flushSync(() => view.startTextEdit({ slideId: view.current!, path }));
  typeArmed = false;
  return true;
}

/** Zooms the stage to the selection (or back to fit when that needs no more). */
export function zoomToSelection(): void {
  window.dispatchEvent(new Event(ZOOM_SELECTION_EVENT));
}

/** Shift with the 0 or 2 key alone: zoom to 100% or to the selection. */
function shiftZoomKey(event: KeyboardEvent): 'actual' | 'selection' | null {
  if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.getModifierState?.('AltGraph')) return null;
  return event.code === 'Digit0' ? 'actual' : event.code === 'Digit2' ? 'selection' : null;
}

/** Has the stage scroll what the keyboard just selected into view. */
function revealFocus(): void {
  window.dispatchEvent(new Event(REVEAL_FOCUS_EVENT));
}

/** Columns of the grid view on screen (it publishes them on its scroller), else 1. */
function gridColumns(): number {
  const value = Number(document.querySelector<HTMLElement>('[data-open-artifacts-grid-columns]')?.dataset.openArtifactsGridColumns);
  return value > 0 ? value : 1;
}

/** Starts presenting full screen from the current slide or the first, with speaker notes as the Present menu has them. */
export function present(from: 'current' | 'start'): void {
  startShow(from, 'screen');
}

/** Installs the editor's shortcuts. Returns the uninstaller. */
export function installKeyboard(): () => void {
  const onKey = (event: KeyboardEvent): void => {
    const view = useView.getState();
    const apple = isApplePlatform();
    // Any key that types nothing (a shortcut, an arrow) ends the wait for typing on the box just pressed.
    if (!typesCharacter(event, apple) && !MODIFIER_KEYS.has(event.key) && event.key !== ' ') typeArmed = false;
    const elsewhere = Boolean(document.querySelector('[aria-modal="true"]')) || view.presenting || useDeck.getState().status !== 'ready';
    // The stacking-order keys are the browser's back and forward: held back even where they do nothing.
    if ((elsewhere || typing(event)) && holdsLayerKeyInField(event, apple)) event.preventDefault();
    if (!elsewhere && view.cropping && cropKey(event)) return;
    if (!elsewhere && scaleKey(event)) return;
    if (isSpaceKey(event)) {
      holdSpace(event, Boolean(elsewhere) || spaceIsElsewhere(event), onCommentTarget(event));
      return;
    }
    if (elsewhere) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key;
    const letter = shortcutLetter(event);
    const command = commandLetter(event);
    const findOpen = view.findOpen;

    // Find works everywhere, even while typing.
    const replace = command === 'h' && (apple ? event.shiftKey && event.metaKey : !event.shiftKey && event.ctrlKey);
    if ((command === 'f' || replace) && !isComposingKey(event)) {
      event.preventDefault();
      if (replace && canChange()) setSearchOptions({ replacing: true });
      view.toggle('findOpen', true);
      // Already open: the bar takes focus again.
      window.dispatchEvent(new Event('open-artifacts-slides:focus-find'));
      return;
    }
    if ((findOpen && command === 'g') || key === 'F3') {
      event.preventDefault();
      if (!findOpen) view.toggle('findOpen', true);
      useFind.getState().step(event.shiftKey ? -1 : 1);
      return;
    }
    // ⌘\ shows or hides the properties panel, even while typing.
    if (mod && !event.altKey && key === '\\') {
      event.preventDefault();
      if (!useDeck.getState().readOnly && (view.mode === 'edit' || view.canvasEdit)) view.toggle('showProperties');
      return;
    }
    if ((typing(event) && (isComposingKey(event) || !undoesScrub(event))) || pressesControl(event)) return;
    const editing = canChange();
    // A character typed on a selected text box (just pressed on the slide) starts editing it; the character goes in.
    if (typesCharacter(event, apple) && typeArmed && !event.repeat && !singleKeyCommand(event) && startTypingInSelection()) return;
    // The one-slide stage is up (edit mode, or a slide edited on the canvas).
    const onStage = view.mode === 'edit' || view.canvasEdit;
    const slidesRegion = clipboardRegion() === 'slides' || !onStage;
    const hasSelection = view.selection.length > 0;

    // A held key repeating a command the locked selection refuses: the first press already said why.
    if (event.repeat && editing && onStage && hasSelection && !slidesRegion && refusedWhenLocked(event, apple) && selectionLockRefusal() !== null) {
      event.preventDefault();
      return;
    }

    // ⌘-shortcuts.
    if (mod) {
      if (!event.shiftKey && (command === 'b' || command === 'i' || command === 'u') && editing && onStage && !slidesRegion && hasSelectedText()) {
        event.preventDefault();
        if (!event.repeat) toggleSelectionMark(command);
        return;
      }
      const textKey = isStrikeKey(event, apple) ? 'strike' : listKey(event, apple) ?? textSizeKey(event, apple);
      if (textKey !== null && editing && onStage && hasSelection && !slidesRegion && hasSelectedText()) {
        event.preventDefault();
        if (event.repeat) return;
        if (textKey === 'strike') toggleSelectionStrike();
        else if (textKey === 'ol' || textKey === 'ul') toggleSelectionList(textKey);
        else stepSelectionTextSize(textKey, shownFontSize);
        return;
      }
      if (isLockShortcut(event)) {
        event.preventDefault();
        if (!event.repeat && editing && onStage && hasSelection && !slidesRegion) toggleSelectionLock();
        return;
      }
      const history = undoRedoKey(event);
      if (history) {
        event.preventDefault();
        if (history === 'redo') redo();
        else undo();
        return;
      }
      const layer = layerMoveKey(event, apple);
      if (layer) {
        event.preventDefault();
        if (editing && onStage && hasSelection && !slidesRegion) reorderSelection(layer);
        return;
      }
      if (key === '/' && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        useUi.getState().open('shortcuts');
        return;
      }
      if (command === 'm' && editing) {
        event.preventDefault();
        useUi.getState().open('newSlide');
        return;
      }
      if (command === 'd' && editing) {
        event.preventDefault();
        if (slidesRegion || !hasSelection) duplicateSlides(targetSlides());
        else duplicateSelection();
        return;
      }
      if (command === 'a' && !slidesRegion) {
        event.preventDefault();
        selectAll();
        return;
      }
      if (command === 'a' && slidesRegion) {
        event.preventDefault();
        useView.getState().selectSlides(playableSlides().length ? targetSlidesAll() : []);
        return;
      }
      if (command === 'g' && editing) {
        event.preventDefault();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }
      if (event.altKey && letter === 'c') {
        event.preventDefault();
        copyStyle();
        return;
      }
      if (event.altKey && letter === 'v' && editing) {
        event.preventDefault();
        pasteStyle();
        return;
      }
      if (event.shiftKey && !event.altKey && letter === 'r' && editing && onStage && hasSelection) {
        event.preventDefault();
        pasteToReplace();
        return;
      }
      if (isCopySlideLinkKey(event)) {
        event.preventDefault();
        void copySlideLink();
        return;
      }
      if (key === 'Enter') {
        event.preventDefault();
        present(event.shiftKey ? 'start' : 'current');
        return;
      }
      if (key === '=' || key === '+') {
        event.preventDefault();
        zoomStep(1);
        return;
      }
      if (key === '-') {
        event.preventDefault();
        zoomStep(-1);
        return;
      }
      // ⇧⌘0 opens or closes the Canvas view.
      if (event.shiftKey && !event.altKey && event.code === 'Digit0') {
        event.preventDefault();
        if (event.repeat || view.textEdit) return;
        if (view.mode === 'canvas') view.setMode('edit');
        else view.setMode('canvas');
        return;
      }
      if (key === '0') {
        event.preventDefault();
        if (view.mode === 'canvas' && !view.canvasEdit) zoomBoard('fit');
        else view.setZoom('fit');
        return;
      }
      return;
    }

    switch (key) {
      case 'Escape':
        if (useComments.getState().on) maybeSession()?.shell?.requestCommentMode(false);
        else if (view.findOpen) useFind.getState().close();
        else if (view.textEdit) view.endTextEdit();
        else if (view.cropping) view.setCropping(null);
        else if (view.tool !== 'select') view.setTool('select');
        else if (view.propertiesPeek) view.toggle('showProperties', false);
        else if (view.railPeek) view.toggle('showRail', false);
        else if (slidesRegion && (view.slideSelection.length > 1 || view.sectionSelection.length)) navigateThumbnails(0, false);
        else if (hasSelection) {
          exitSelection();
          revealFocus();
        }
        else if (view.canvasEdit) view.editOnCanvas(null);
        else if (useAgent.getState().following) useAgent.getState().follow(null);
        return;
      case 'Delete':
      case 'Backspace':
        if (!editing) return;
        event.preventDefault();
        if (slidesRegion) deleteSlides(targetSlides());
        else if (hasSelection) deleteSelection();
        return;
      case 'Enter':
        if (!onStage) {
          const id = view.slideSelection.at(-1) ?? view.current;
          if (!id) return;
          event.preventDefault();
          if (view.mode === 'canvas') view.editOnCanvas(id);
          else {
            view.setMode('edit');
            view.showSlide(id);
          }
          return;
        }
        event.preventDefault();
        if (event.shiftKey) exitSelection();
        else enterSelection();
        revealFocus();
        return;
      case 'Tab':
        // In comment mode nothing is selected: Tab goes through the comment targets and on to the annotation tools.
        if (!onStage || useComments.getState().on) return;
        event.preventDefault();
        cycleSelection(event.shiftKey ? -1 : 1);
        revealFocus();
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        const step = event.shiftKey ? 10 : 1;
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
        event.preventDefault();
        if (onStage && hasSelection && !slidesRegion) {
          if (editing) nudgeSelection(dx, dy);
        } else if (slidesRegion) navigateThumbnails(dx !== 0 ? Math.sign(dx) : Math.sign(dy) * gridColumns(), event.shiftKey);
        else stepSlide(dx + dy > 0 ? 1 : -1);
        return;
      }
      case 'PageUp':
        event.preventDefault();
        stepSlide(-1);
        return;
      case 'PageDown':
        event.preventDefault();
        stepSlide(1);
        return;
      case 'F6': {
        // In comment mode the annotation toolbar takes the formatting bar's place: the editor kit's F6 goes there.
        if (useComments.getState().on) return;
        event.preventDefault();
        const bar = document.querySelector<HTMLElement>('[data-open-artifacts-format-bar] button, [data-open-artifacts-format-bar] input');
        bar?.focus();
        return;
      }
      case 'Home':
      case 'End':
        if (!slidesRegion && (!onStage || hasSelection)) return;
        event.preventDefault();
        if (slidesRegion) navigateThumbnails(key === 'Home' ? -Infinity : Infinity, event.shiftKey);
        else goToSlide(key === 'Home' ? 0 : deckOrderOf().length - 1);
        return;
    }
    // With single-key shortcuts off, a key that is one character types nothing and runs nothing.
    if (isSingleKey(event) && !useSingleKeys.getState().on) return;
    // ⇧0 zooms to 100%, ⇧2 to the selection (read by key position: Shift changes the character).
    const zoomKey = shiftZoomKey(event);
    if (zoomKey && (onStage || view.mode === 'canvas')) {
      event.preventDefault();
      if (event.repeat) return;
      if (!onStage) zoomBoard(zoomKey);
      else if (zoomKey === 'actual') view.setZoom(1);
      else if (hasSelection) zoomToSelection();
      return;
    }
    if (key === '?') {
      useUi.getState().open('shortcuts');
      return;
    }
    // 1–9 go to that slide, while nothing is selected on the stage.
    if (/^[1-9]$/.test(key) && onStage && !hasSelection && !event.repeat) {
      const index = Number(key) - 1;
      if (index < deckOrderOf().length) {
        event.preventDefault();
        goToSlide(index);
      }
      return;
    }
    // ⌥A/H/D/W/V/S align the selection (to the slide when one element is selected).
    const edge = alignEdgeForKey(event);
    if (edge && onStage && editing && hasSelection && !slidesRegion) {
      event.preventDefault();
      if (!event.repeat) alignSelection(edge);
      return;
    }
    if (event.altKey) return;
    if (!onStage) return;
    // Single-letter tools and commands.
    if (letter === 'c' && !event.shiftKey && useComments.getState().available) {
      setCommenting(!useComments.getState().on);
      return;
    }
    // No slide yet (an empty deck): a drawing tool would have nothing to draw on.
    if (!editing || !view.current) return;
    if (key === ']') reorderSelection('front');
    else if (key === '[') reorderSelection('back');
    else if (letter === 'k' && hasSelection) {
      // The field Scale focuses would otherwise get the K.
      event.preventDefault();
      startScale();
    }
    else if (letter === 't') view.setTool('text');
    else if (letter === 'r') view.setTool(event.shiftKey ? 'rounded' : 'rect');
    else if (letter === 'o') view.setTool('ellipse');
    else if (letter === 'd') view.setTool('diamond');
    else if (letter === 'l') view.setTool(event.shiftKey ? 'connector' : 'line');
    else if (letter === 'v') view.setTool('select');
  };
  // A press on the slide arms typing into the selected text; a press elsewhere disarms it.
  const onPress = (event: PointerEvent): void => {
    typeArmed = event.target instanceof Element && event.target.closest('[data-open-artifacts-stage]') !== null && !event.target.closest('[data-open-artifacts-notes]');
  };
  // In comment mode the annotation tools take their keys before the deck's: V, P, R, O, A, L, T pick a tool,
  // Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z undo and redo marks, arrows, Delete and Enter work on the selected mark, and Esc
  // drops a press or the selection first. Typing (the comment, a text label) keeps its keys.
  const onAnnotateKey = (event: KeyboardEvent): void => {
    const tools = slidesComments.annotate;
    if (!tools || event.defaultPrevented || !useComments.getState().on || isComposingKey(event)) return;
    const target = event.composedPath()[0] ?? event.target;
    if (isTextField(target) || (target instanceof Element && target.closest('[role="dialog"],[role="menu"],[role="alertdialog"]'))) return;
    const apple = isApplePlatform();
    const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const taken = event.key === 'Escape' ? tools.escape() : tools.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
    if (!taken) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const listening = new AbortController();
  const { signal } = listening;
  window.addEventListener('pointerdown', onPress, { capture: true, signal });
  window.addEventListener('keydown', onAnnotateKey, { capture: true, signal });
  window.addEventListener('keydown', onKey, { signal });
  const stageKeys = installStageKeys();
  return () => {
    listening.abort();
    stageKeys();
  };
}

/** Every slide id in order (⌘A in the rail or grid). */
function targetSlidesAll(): string[] {
  const state = useDeck.getState();
  return Object.keys(state.slides).length ? deckOrderOf() : [];
}

function deckOrderOf(): string[] {
  const state = useDeck.getState();
  return state.index.order.filter((id) => state.slides[id]);
}

/** Shows the slide at `index` in the deck's order. */
function goToSlide(index: number): void {
  const id = deckOrderOf()[index];
  if (id) useView.getState().showSlide(id);
}
