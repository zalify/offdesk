/**
 * The in-place text editor every element view shares (notes, shapes, free
 * text, section titles, arrow labels, table cells and embed sources).
 *
 * Fields with a text profile are edited formatted: a `contentEditable`
 * surface shows bold, italic, code, links and lists as they are drawn, so
 * the person never sees `**`, `- ` or `->` while typing, and each change is
 * read back into the stored Markdown subset (`rich-text.ts`, `rich-dom.ts`).
 * ⌘B and ⌘I set marks where the profile has them; ⌘K opens the format
 * bar's link field; ⌘⇧8 and ⌘⇧7 make bulleted and numbered lists; typing
 * `- ` or `1. ` at a line's start starts a list and `->` draws an arrow.
 * Embed sources (no profile) are edited as plain text.
 *
 * Every change is written through `updateElements` with one coalesce key
 * per edit session (`type:<id>`), so an edit is one undo step and others
 * see it live (table cells write through the table editor instead, see
 * `services/table-edits.ts`). Composition (IME) input is written when it
 * ends. Text stays within the field's cap, counted as stored.
 *
 * Keys follow the field's text profile (core `TEXT_PROFILES`): new lines,
 * list nesting, ending the edit, or handing the key to the host (see
 * `edit.ts`). Escape and leaving the box end the edit; moving focus to the
 * format bar (or a menu it opens) does not.
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useLayoutEffect, useRef, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import {
  MAX_HTML_CHARS,
  MAX_LABEL_CHARS,
  MAX_LIST_INDENT_LEVEL,
  autoFitPatchWithRoom,
  boardPageAnchor,
  clipboardTextIsFileNames,
  copiedItemsText,
  escapeInlineMarkdown,
  normalizeArrowLabel,
  pageLinkMarkup,
  pastedFormattedText,
  textCutNotice,
  textLimitNotice,
  textWithListPrefixes,
  truncateChars,
  truncateMarkdownText,
  type ElementId,
  type TextProfile,
} from '@openartifactsai/whiteboard-core';
import { LINK_EDIT_MESSAGES, announce, notify } from '../services/announce.ts';
import { stepTextSize } from '../services/actions.ts';
import { stepEditField } from '../services/edit-field-undo.ts';
import { undoKeyCommand } from '../services/keyboard.ts';
import { pasteFilesFromText, pastedBoardPage } from '../services/clipboard.ts';
import { isImageFile } from '../lib/media.ts';
import { pastingPlainText } from '../lib/plain-paste.ts';
import { splitTypingAtPauses } from './typing-pauses.ts';
import { textSizeKeyStep } from '../lib/text-size-step.ts';
import { layerOrderShortcutOf } from '../lib/tools.ts';
import { updateElements, useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection, type TextEditTarget } from '../state/selection.ts';
import { capText, continueList, indentListLines, keyAction, keyChord, textEditHost, toggleMark, type TextSelection } from './edit.ts';
import { RICH_TEXT_CLIPBOARD_TYPE } from '../lib/rich-clipboard.ts';
import { linkClickAction } from '../lib/link-card.ts';
import { focusLinkCard, hideLinkCard, linkCardFromEditor, openLink } from '../services/link-card.ts';
import {
  LIST_PRESS_EVENT,
  STORED_WORDS_EVENT,
  LINK_CHORD_EVENT,
  attachTextArrowAutoformat,
  autoformatListShortcut,
  caretListItem,
  copyEditorSelection,
  elementOf,
  selectedLinkChip,
  indentListSelection,
  isEditorChromeTarget,
  isRunningFormatCommand,
  linkEditCostInRange,
  linkRunAround,
  linkSelectionTo,
  lockEditorLinks,
  needsWholeBulletToggle,
  pastePlainText,
  pasteStoredText,
  placeCaretAtEnd,
  relinkLink,
  renderIntoEditor,
  runEditCommand,
  selectAllOf,
  selectedListItem,
  selectionListChoice,
  textBeforeCaret,
  toggleInlineStyle,
  toggleLineMark,
  toggleListAtCaret,
  toggleListPreservingCaret,
  type ListPress,
  type MarkLocks,
} from './rich-dom.ts';
import { BOLD_ELEMENT_SELECTOR, ITALIC_ELEMENT_SELECTOR, normalizeTextLinkUrl, serializeEditorText, setListLines, storedTextCost, toggleBulletLines, type ListKind } from './rich-text.ts';
import { isBareWebAddress, linkTypedAddresses } from './typed-links.ts';
import type { ViewStyle } from './style.ts';

/* ------------------------------------------------------------------------ */
/* Writing edits                                                            */
/* ------------------------------------------------------------------------ */

/** The coalesce key of an edit session: one undo step per edited element. */
export function editCoalesceKey(id: ElementId): string {
  return `type:${id}`;
}

/** Writes an element's main text (notes and shapes grow to fit it where there is room; embeds take it as their HTML). */
export function writeElementText(id: ElementId, text: string): void {
  const elements = useBoard.getState().board.content.elements;
  const measures = currentMeasures();
  updateElements(
    [id],
    (element) => {
      switch (element.type) {
        case 'note':
        case 'shape': {
          const next = { ...element, text };
          return { ...next, ...autoFitPatchWithRoom(next, elements, measures) };
        }
        case 'text':
        case 'container':
          return { ...element, text };
        case 'html':
          return { ...element, html: capText(text, MAX_HTML_CHARS) };
        default:
          return element;
      }
    },
    { coalesce: editCoalesceKey(id), label: uiText('Edit text') },
  );
}

/** Writes an arrow's label as typed (`final` normalizes it, dropping an empty label). */
export function writeArrowLabel(id: ElementId, text: string, final = false): void {
  const typed = capText(text.replace(/[\r\n]+/g, ' '), MAX_LABEL_CHARS);
  const label = final ? normalizeArrowLabel(typed) : typed;
  updateElements(
    [id],
    (element) => {
      if (element.type !== 'arrow' || element.label === label) return element;
      if (label !== '') return { ...element, label };
      const { label: _dropped, ...rest } = element;
      return rest;
    },
    { coalesce: editCoalesceKey(id), label: uiText('Edit label') },
  );
}

/* ------------------------------------------------------------------------ */
/* Plain text (embed sources)                                               */
/* ------------------------------------------------------------------------ */

/** Whether the browser edits plain text natively (`contentEditable="plaintext-only"`). */
const PLAINTEXT_ONLY = (() => {
  if (typeof document === 'undefined') return false;
  const probe = document.createElement('div');
  try {
    probe.contentEditable = 'plaintext-only';
    return probe.contentEditable === 'plaintext-only';
  } catch {
    return false;
  }
})();

/** Whether ⌘ is the platform's command key. */
const APPLE = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** The plain text of the editing box (line breaks from text, `<br>` and block children). */
function readText(root: HTMLElement): string {
  let out = '';
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) out += (child as Text).data;
      else if (child.nodeName === 'BR') out += '\n';
      else {
        if ((child.nodeName === 'DIV' || child.nodeName === 'P') && out !== '' && !out.endsWith('\n')) out += '\n';
        walk(child);
      }
    });
  };
  walk(root);
  // A trailing `<br>` only holds an empty last line open.
  if (root.lastChild?.nodeName === 'BR' && out.endsWith('\n')) out = out.slice(0, -1);
  return out;
}

/** The selection inside the box as text offsets (the end when there is none). */
function readSelection(root: HTMLElement, text: string): TextSelection {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) return { text, start: text.length, end: text.length };
  const range = selection.getRangeAt(0);
  const offset = (node: Node, at: number) => {
    const before = root.ownerDocument.createRange();
    before.selectNodeContents(root);
    before.setEnd(node, at);
    return Math.min(text.length, before.toString().length);
  };
  return { text, start: offset(range.startContainer, range.startOffset), end: offset(range.endContainer, range.endOffset) };
}

/** Replaces the box's content with `text` and selects `start`–`end`. */
function writeBox(root: HTMLElement, { text, start, end }: TextSelection): void {
  root.textContent = text;
  if (text.endsWith('\n')) root.appendChild(root.ownerDocument.createElement('br'));
  const node = root.firstChild;
  const selection = root.ownerDocument.getSelection();
  if (!selection) return;
  const range = root.ownerDocument.createRange();
  if (node && node.nodeType === Node.TEXT_NODE) {
    const length = (node as Text).length;
    range.setStart(node, Math.min(start, length));
    range.setEnd(node, Math.min(end, length));
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Inserts text at the selection, keeping the browser's undo history when it can. */
function insertText(root: HTMLElement, insert: string): void {
  if (root.ownerDocument.execCommand('insertText', false, insert)) return;
  const current = readSelection(root, readText(root));
  const text = current.text.slice(0, current.start) + insert + current.text.slice(current.end);
  writeBox(root, { text, start: current.start + insert.length, end: current.start + insert.length });
}

/* ------------------------------------------------------------------------ */
/* The editor                                                               */
/* ------------------------------------------------------------------------ */

/** Props of {@link TextEditor}. */
export interface TextEditorProps {
  /** What is being edited (ends the edit only while it is still the current target). */
  target: TextEditTarget;
  /** The text when the edit starts. */
  value: string;
  /** Writes the text after each change. */
  onChange(text: string): void;
  /** Writes the final text when the edit ends (defaults to nothing more). */
  onEnd?(text: string): void;
  /** Handles a paste itself, given its plain text and HTML; returns `true` when it did (a table cell pasting a grid). */
  onPasteText?(text: string, html: string): boolean;
  /** The field's text profile; none for raw source (embeds). */
  profile?: TextProfile | undefined;
  /** Most characters (defaults to the profile's cap). */
  cap?: number | undefined;
  /** Accessible name of the box. */
  label: string;
  /** Id of an element that describes the box (its keys). */
  describedBy?: string | undefined;
  /** Placeholder shown while empty. */
  hint?: string | undefined;
  className?: string | undefined;
  style?: ViewStyle | undefined;
}

/** The in-place text editor (see the module comment): formatted with a profile, plain without. */
export function TextEditor(props: TextEditorProps) {
  return props.profile ? <RichTextEditor {...props} profile={props.profile} /> : <PlainTextEditor {...props} />;
}

/** An edit session: the text written last, and ending it. */
interface EditSession {
  /** The text written last (the start text before any change). */
  latest: { current: string };
  /** Ends the edit once: writes the final text, tells the host and clears the selection's edit. */
  finish(): void;
}

/**
 * The edit session of an editor. The edit also ends when the editor
 * unmounts (another element took the edit, or the element went away);
 * React's development double mount runs that cleanup and mounts again at
 * once, so it ends only when the editor is still gone a moment later.
 */
function useEditSession(target: TextEditTarget, value: string, onEnd: ((text: string) => void) | undefined): EditSession {
  const latest = useRef(value);
  const ended = useRef(false);
  const end = useRef(onEnd);
  end.current = onEnd;
  const session = useRef<EditSession | null>(null);
  session.current ??= {
    latest,
    finish() {
      if (ended.current) return;
      ended.current = true;
      end.current?.(latest.current);
      textEditHost().ended?.(target);
      const selection = useSelection.getState();
      if (selection.editing && sameTarget(selection.editing, target)) selection.edit(null);
    },
  };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) session.current?.finish();
      });
    };
  }, []);
  return session.current;
}

/** Runs a key the profile hands on (`next`, `step`, `host`); returns whether it was one. */
function handOnKey(action: string, target: TextEditTarget, chord: string, backwards: boolean, finish: () => void): boolean {
  switch (action) {
    case 'end':
      finish();
      return true;
    case 'next':
      if (!textEditHost().next?.(target)) finish();
      return true;
    case 'step':
      if (!textEditHost().step?.(target, backwards)) finish();
      return true;
    case 'host':
      if (!(target.kind === 'cell' && textEditHost().cell?.(target, chord))) finish();
      return true;
    default:
      return false;
  }
}

/** The plain-text editor of embed sources (the stored text as typed). */
function PlainTextEditor({ target, value, onChange, onEnd, onPasteText, profile, cap, label, describedBy, hint, className, style }: TextEditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const session = useEditSession(target, value, onEnd);
  const handlers = useRef({ onChange, onPasteText });
  handlers.current = { onChange, onPasteText };
  const limit = cap ?? profile?.cap ?? Infinity;

  const setBlank = (text: string) => box.current?.toggleAttribute('data-blank', text === '');

  // Fill the box, focus it and place the caret once, when the edit starts.
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const initial = target.kind === 'element' ? target.initial : undefined;
    const start = initial ?? value;
    session.latest.current = start;
    writeBox(root, { text: start, start: target.kind === 'element' && target.selectAll ? 0 : start.length, end: start.length });
    setBlank(start);
    root.focus({ preventScroll: true });
    if (initial !== undefined) handlers.current.onChange(initial);
    // The edit session is keyed by its target; the text is only read at the start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changed = () => {
    const root = box.current;
    if (!root || composing.current) return;
    const typed = readText(root);
    const text = capText(profile?.lines === 'one' ? typed.replace(/\n/g, ' ') : typed, limit);
    if (text !== typed) writeBox(root, { text, start: text.length, end: text.length });
    setBlank(text);
    if (text === session.latest.current) return;
    session.latest.current = text;
    handlers.current.onChange(text);
  };

  const apply = (next: TextSelection | undefined): boolean => {
    const root = box.current;
    if (!root || !next) return false;
    writeBox(root, next);
    changed();
    return true;
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const root = box.current;
    if (!root) return;
    const chord = keyChord(event, APPLE);
    const keys = profile?.keys;
    if (profile?.marks === 'on' && (chord === 'Mod+B' || chord === 'Mod+I')) {
      event.preventDefault();
      apply(toggleMark(readSelection(root, readText(root)), chord === 'Mod+B' ? '**' : '*'));
      return;
    }
    const backwards = chord === 'Shift+Tab';
    const action = keyAction(keys, chord) ?? (backwards ? keyAction(keys, 'Tab') : undefined) ?? (chord === 'Escape' ? 'end' : undefined);
    if (action === undefined) return;
    event.preventDefault();
    switch (action) {
      case 'line':
        if (profile?.lines === 'one') return session.finish();
        if (profile?.lists && apply(continueList(readSelection(root, readText(root))))) return;
        insertText(root, '\n');
        changed();
        return;
      case 'indent':
        if (profile?.lists) apply(indentListLines(readSelection(root, readText(root)), backwards));
        return;
      default:
        handOnKey(action, target, chord, backwards, session.finish);
    }
  };

  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const text = event.clipboardData.getData('text/plain');
    if (handlers.current.onPasteText?.(text, event.clipboardData.getData('text/html'))) {
      event.preventDefault();
      return;
    }
    if (PLAINTEXT_ONLY || !box.current) return;
    event.preventDefault();
    insertText(box.current, text);
    changed();
  };

  return (
    <div
      ref={box}
      className={`wb-edit wb-edit-rich ${className ?? ''}`}
      style={style}
      contentEditable={PLAINTEXT_ONLY ? 'plaintext-only' : true}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={profile?.lines !== 'one'}
      aria-label={label}
      aria-describedby={describedBy}
      data-hint={hint ?? profile?.hint}
      data-no-pan=""
      spellCheck={target.kind !== 'element' || className?.includes('wb-edit-mono') !== true}
      onInput={changed}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        changed();
      }}
      onKeyDown={keyDown}
      onKeyUp={(event) => event.stopPropagation()}
      onPaste={paste}
      onCopy={(event) => event.stopPropagation()}
      onCut={(event) => event.stopPropagation()}
      onBlur={session.finish}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    />
  );
}

/** How long after pressing editor chrome a blur still counts as moving to it (Safari does not focus pressed buttons). */
const CHROME_PRESS_WINDOW_MS = 1000;

/** How long focus may stay nowhere after leaving editor chrome before it goes back to the text. */
const FOCUS_SETTLE_MS = 150;

/** Font weight from which text counts as bold by its style (bold cannot be toggled in it). */
const BOLD_STYLE_WEIGHT = 600;

/** Whether a key event is a letter shortcut (by its character, or its key position on other layouts). */
/** The board's page a pasted link (`#page-<id>`, or a page URL of the Shell) leads to, if the board has it. */
function isLetterKey(event: KeyboardEvent, letter: string): boolean {
  const key = event.key.toLowerCase();
  return key === letter || (!/^[a-z]$/.test(key) && event.code === `Key${letter.toUpperCase()}`);
}

/** The formatted editor of fields with a text profile (see the module comment). */
function RichTextEditor({
  target,
  value,
  onChange,
  onEnd,
  onPasteText,
  profile,
  cap,
  label,
  describedBy,
  hint,
  className,
  style,
}: TextEditorProps & { profile: TextProfile }) {
  const box = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const selfDrag = useRef(false);
  const session = useEditSession(target, value, onEnd);
  const handlers = useRef({ onChange, onPasteText });
  handlers.current = { onChange, onPasteText };
  const limit = cap ?? profile.cap;
  /** The stored text the edit started from, and what the surface read back as then. */
  const start = useRef({ text: value, serialized: value });
  /** Notices already shown this edit. */
  const noticed = useRef(new Set<string>());
  /** Stops holding the edit open while focus is in editor chrome. */
  const releaseHold = useRef<(() => void) | null>(null);
  const lastPress = useRef<{ target: EventTarget | null; time: number } | null>(null);

  const doc = (): Document => box.current?.ownerDocument ?? document;
  const notifyOnce = (message: string) => {
    if (noticed.current.has(message)) return;
    noticed.current.add(message);
    notify(message);
  };
  const locks = (): MarkLocks => ({
    bold: profile.marks !== 'on' || box.current?.hasAttribute('data-bold-off') === true,
    italic: profile.marks !== 'on',
    lines: profile.marks !== 'on',
  });

  /** Whether inserting `text` over the selection keeps the stored text within the cap. */
  const fits = (text: string): boolean => {
    const selected = storedTextCost(doc().getSelection()?.toString() ?? '', profile);
    return [...session.latest.current].length - selected + storedTextCost(text, profile) <= limit;
  };

  /** Reads the surface back and writes it (cut to the cap, with a notice). */
  const write = () => {
    const root = box.current;
    if (!root || composing.current) return;
    const serialized = serializeEditorText(root, profile);
    let text = serialized === start.current.serialized ? start.current.text : serialized;
    const capped = profile.marks === 'off' ? truncateChars(text, limit) : truncateMarkdownText(text, limit);
    if (capped !== text) {
      renderIntoEditor(root, capped, profile);
      placeCaretAtEnd(root);
      notifyOnce(textCutNotice(limit));
      text = capped;
    }
    root.toggleAttribute('data-blank', text === '');
    if (text === session.latest.current) return;
    session.latest.current = text;
    handlers.current.onChange(text);
  };

  /** Toggles a list on the selected lines (in a list of that kind: takes them out of it). */
  const toggleList = (kind: ListKind) => {
    const root = box.current;
    if (!root || !profile.lists) return;
    const item = selectedListItem(root);
    if (item?.parentElement?.tagName === kind.toUpperCase()) toggleListPreservingCaret(kind, doc());
    else toggleListAtCaret(root, kind);
  };

  /** Apply whole-text changes without letting the browser break link and code chips. */
  const replaceListLines = (root: HTMLElement, next: string) => {
    if ([...next].length > limit) return notifyOnce(textLimitNotice(limit));
    renderIntoEditor(root, next, profile);
    lockEditorLinks(root);
    placeCaretAtEnd(root);
    write();
  };

  const pressList = (action: ListPress) => {
    const root = box.current;
    if (!root || !profile.lists) return;
    if (action === 'ol') return toggleList('ol');
    if (action === 'ul') {
      if (!needsWholeBulletToggle(root)) return toggleList('ul');
      if (target.kind !== 'cell') replaceListLines(root, toggleBulletLines(session.latest.current));
      return;
    }
    const { set, whole } = action;
    if (whole || needsWholeBulletToggle(root) || (set === 'none' && selectionListChoice(root) === null)) {
      if (target.kind === 'cell') return;
      // A list on an empty item needs a live caret so its first words can be typed.
      if (root.textContent === '' && set !== 'none') return toggleList(set);
      replaceListLines(root, setListLines(session.latest.current, set));
      if (whole) session.finish();
      return;
    }
    if (set !== 'none') return toggleList(set);
    // The browser may lift an item only one level at a time.
    for (let depth = 0; depth <= MAX_LIST_INDENT_LEVEL; depth++) {
      const kind = selectionListChoice(root);
      if (!kind || kind === 'none') break;
      toggleList(kind);
    }
  };

  /** Inserts pasted or dropped plain text, within the cap. */
  const insertPlain = (text: string) => {
    const root = box.current;
    if (!root || text === '') return;
    const selected = storedTextCost(doc().getSelection()?.toString() ?? '', profile);
    const room = limit - [...session.latest.current].length + selected;
    if (room <= 0) {
      notifyOnce(textLimitNotice(limit));
      return;
    }
    if (pastePlainText(root, text, profile, room)) notifyOnce(textCutNotice(limit));
  };

  /** Inserts formatted text copied from a field, when it fits; `false` to paste it as plain text instead. */
  /** Inserts stored text formatted: `'long'` when it would pass the cap, `'plain'` when it has nothing to show formatted here. */
  const insertStored = (stored: string): 'done' | 'long' | 'plain' => {
    const root = box.current;
    if (!root) return 'plain';
    const selected = storedTextCost(doc().getSelection()?.toString() ?? '', profile);
    const room = limit - [...session.latest.current].length + selected;
    if (storedTextCost(stored, profile) > room) return 'long';
    return pasteStoredText(root, stored, profile) ? 'done' : 'plain';
  };

  /** Links the selection to a web address, within the cap; `false` when it cannot. */
  const linkSelectionToAddress = (address: string): boolean => {
    const root = box.current;
    const selection = doc().getSelection();
    const href = profile.marks === 'on' ? normalizeTextLinkUrl(address) : null;
    if (!root || href === null || !selection || selection.rangeCount === 0) return false;
    const added = linkEditCostInRange(root, selection.getRangeAt(0), href);
    if ([...session.latest.current].length + added > limit || !linkSelectionTo(href, doc())) return false;
    root.dispatchEvent(new Event('input', { bubbles: true }));
    announce(LINK_EDIT_MESSAGES.added);
    return true;
  };

  /** A web address pasted over words on one line links them, or points the link they are in at it. */
  const pasteAddressOver = (pasted: string): boolean => {
    const root = box.current;
    const selection = doc().getSelection();
    const chosen = selection?.toString().trim() ?? '';
    const address = pasted.trim();
    if (!root || !selection || selection.rangeCount === 0 || chosen === '' || chosen.includes('\n') || isBareWebAddress(chosen) || !isBareWebAddress(address)) return false;
    const range = selection.getRangeAt(0);
    const holder = elementOf(range.commonAncestorContainer)?.closest<HTMLElement>('a, code');
    if (holder == null) return range.cloneContents().querySelector('a, code') === null && linkSelectionToAddress(address);
    const href = normalizeTextLinkUrl(address);
    if (holder.tagName !== 'A' || href === null || isBareWebAddress(holder.textContent ?? '')) return false;
    const run = linkRunAround(root, holder);
    const grows = run.length * (href.length - (holder.dataset.href ?? '').length);
    if ([...session.latest.current].length + grows > limit || !run.map((chip) => relinkLink(chip, href, doc())).some(Boolean)) return false;
    root.dispatchEvent(new Event('input', { bubbles: true }));
    announce(LINK_EDIT_MESSAGES.changed);
    return true;
  };

  // Fill the surface, focus it and place the caret once, when the edit starts.
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const initial = target.kind === 'element' ? target.initial : undefined;
    const text = initial === undefined ? value : profile.marks === 'off' ? initial : escapeInlineMarkdown(initial);
    renderIntoEditor(root, text, profile);
    start.current = { text, serialized: serializeEditorText(root, profile) };
    session.latest.current = text;
    root.toggleAttribute('data-blank', text === '');
    root.toggleAttribute('data-bold-off', Number(getComputedStyle(root).fontWeight) >= BOLD_STYLE_WEIGHT);
    root.focus({ preventScroll: true });
    try {
      root.ownerDocument.execCommand('defaultParagraphSeparator', false, 'div');
    } catch {
      // Older engines make paragraphs their own way; the reader takes both.
    }
    if (target.kind === 'element' && target.selectAll) selectAllOf(root);
    else if (!(target.kind === 'element' && target.caretAt !== undefined && placeCaretOnTextAt(root, target.caretAt.x, target.caretAt.y))) placeCaretAtEnd(root);
    if (initial !== undefined) handlers.current.onChange(text);
    // The edit session is keyed by its target; the text is only read at the start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native listeners: input checks (before the arrow drawing, so a refused
  // insert draws nothing), list choices, picked page links, and presses on editor chrome.
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    // Chrome can empty a section title's line without leaving it a caret or firing `input`: the box keeps
    // focus but takes no typing, and the last deletion is never written. Once a deletion has run, an empty
    // box without a caret gets back an empty line with the caret in it, and the text is written.
    const settleEmptied = () => {
      const doc = root.ownerDocument;
      if (!root.isConnected || doc.activeElement !== root || root.textContent !== '') return;
      if (!root.contains(doc.getSelection()?.anchorNode ?? null)) {
        renderIntoEditor(root, '', profile);
        placeCaretAtEnd(root);
      }
      write();
    };
    const onBeforeInput = (event: InputEvent) => {
      if (isRunningFormatCommand()) return;
      const type = event.inputType;
      // The Edit menu's Undo and Redo take back a change made from the format bar first, as ⌘Z does.
      if ((type === 'historyUndo' || type === 'historyRedo') && event.cancelable && stepEditField(type === 'historyUndo' ? 'undo' : 'redo')) {
        event.preventDefault();
        return;
      }
      if (type.startsWith('delete')) setTimeout(settleEmptied, 0);
      if (type.startsWith('format')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (type === 'formatBold' || type === 'formatItalic') toggleInlineStyle(type === 'formatBold' ? 'bold' : 'italic', locks(), root.ownerDocument);
        // The browser's own underline and strikethrough (a menu, a key it knows) go through the board's.
        const line = type === 'formatUnderline' ? 'underline' : type === 'formatStrikeThrough' ? 'strike' : undefined;
        if (line !== undefined && !locks().lines) toggleLineMark(line, root.ownerDocument);
        return;
      }
      if (type === 'insertOrderedList' || type === 'insertUnorderedList') {
        if (!profile.lists) event.preventDefault();
        return;
      }
      if (type === 'insertParagraph' || type === 'insertLineBreak') {
        event.preventDefault();
        event.stopImmediatePropagation();
        // Return from an on-screen keyboard: the same as the Return key.
        if (profile.lines === 'one') session.finish();
        else if (fits('\n')) newLine();
        else notifyOnce(textLimitNotice(limit));
        return;
      }
      if (!type.startsWith('insert') || event.isComposing || (type === 'insertFromDrop' && selfDrag.current)) return;
      const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
      if (data !== '' && !fits(data)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        notifyOnce(textLimitNotice(limit));
      }
    };
    const onList = (event: Event) => pressList((event as CustomEvent<ListPress>).detail ?? 'ul');
    const onPress = (event: PointerEvent) => {
      lastPress.current = { target: event.target, time: event.timeStamp };
    };
    root.addEventListener('beforeinput', onBeforeInput);
    const stopArrows = attachTextArrowAutoformat(root);
    const stopPauses = splitTypingAtPauses(root);
    // A finished address becomes a link, unless it has brackets or is typed in bold or italic words.
    const stopTypedLinks = linkTypedAddresses(root, (href) => {
      const marked = elementOf(root.ownerDocument.getSelection()?.anchorNode)?.closest(`${BOLD_ELEMENT_SELECTOR},${ITALIC_ELEMENT_SELECTOR}`);
      if (!/[[\]]/.test(href) && marked == null) linkSelectionToAddress(href);
    });
    const onStoredWords = (event: Event) => {
      const stored = event instanceof CustomEvent ? String(event.detail) : '';
      const outcome = stored === '' ? 'done' : insertStored(stored);
      if (outcome === 'long') notifyOnce(textLimitNotice(limit));
      else if (outcome === 'plain') insertPlain(textWithListPrefixes(stored, profile));
    };
    root.addEventListener(LIST_PRESS_EVENT, onList);
    root.addEventListener(STORED_WORDS_EVENT, onStoredWords);
    root.ownerDocument.addEventListener('pointerdown', onPress, true);
    return () => {
      root.removeEventListener('beforeinput', onBeforeInput);
      stopArrows();
      stopPauses();
      stopTypedLinks();
      root.removeEventListener(LIST_PRESS_EVENT, onList);
      root.removeEventListener(STORED_WORDS_EVENT, onStoredWords);
      root.ownerDocument.removeEventListener('pointerdown', onPress, true);
      releaseHold.current?.();
    };
    // Bound once per edit session, like the start above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A new line: a new paragraph or list item; on an empty list item, the item moves out a level instead. */
  const newLine = () => {
    const root = box.current;
    if (!root) return;
    const item = caretListItem(root);
    if (item !== null && item.textContent === '' && item.querySelector('ul, ol') === null) {
      indentListSelection(root, true, fits, true);
      return;
    }
    runEditCommand(root.ownerDocument, 'insertParagraph');
  };

  const input = (event: FormEvent<HTMLDivElement>) => {
    const root = box.current;
    const native = event.nativeEvent;
    if (!root || composing.current || (native instanceof InputEvent && native.isComposing)) return;
    if (native instanceof InputEvent) autoformatListShortcut(root, native, (surface) => serializeEditorText(surface, profile), profile.lists ? ['ul', 'ol'] : []);
    lockEditorLinks(root);
    write();
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const root = box.current;
    if (!root) return;
    const chord = keyChord(event, APPLE);
    // The link card first: Escape hides it, Tab moves into it; Alt+Enter opens the link at the caret.
    if ((chord === 'Escape' && linkCardFromEditor()) || (chord === 'Tab' && focusLinkCard())) {
      event.preventDefault();
      if (chord === 'Escape') {
        hideLinkCard();
        announce(LINK_EDIT_MESSAGES.dismissed);
      }
      return;
    }
    const caretHref = chord === 'Alt+Return' ? selectedLinkChip(root.ownerDocument)?.dataset.href : undefined;
    if (caretHref !== undefined) {
      event.preventDefault();
      openLink(caretHref, target);
      return;
    }
    const keys = profile.keys;
    const backwards = chord === 'Shift+Tab';
    const action = keyAction(keys, chord) ?? (backwards ? keyAction(keys, 'Tab') : undefined) ?? (chord === 'Escape' ? 'end' : undefined);
    if (action !== undefined) {
      event.preventDefault();
      if (action === 'line') {
        if (profile.lines === 'one') session.finish();
        else if (fits('\n')) newLine();
        else notifyOnce(textLimitNotice(limit));
      } else if (action === 'indent') {
        if (profile.lists) indentListSelection(root, backwards, fits);
      } else {
        handOnKey(action, target, chord, backwards, session.finish);
      }
      return;
    }
    const mod = APPLE ? event.metaKey : event.ctrlKey;
    if (chord === 'Backspace' && profile.lists) {
      const selection = root.ownerDocument.getSelection();
      if (selection?.isCollapsed && caretListItem(root) !== null && textBeforeCaret(root.ownerDocument) === '') {
        event.preventDefault();
        indentListSelection(root, true, fits, true);
      }
      return;
    }
    // ⌘Z and ⇧⌘Z take back (or bring again) a change made from the format bar while the words stay as it left them.
    const history = undoKeyCommand(event.nativeEvent);
    if (history !== undefined && stepEditField(history)) {
      event.preventDefault();
      return;
    }
    if (!mod || event.altKey) return;
    // Where Tab indents, ⌘] and ⌘[ indent and outdent too.
    const bracket = keyAction(keys, 'Tab') === 'indent' ? layerOrderShortcutOf(event, false, APPLE) : undefined;
    if (bracket === 'forward' || bracket === 'backward') {
      event.preventDefault();
      if (profile.lists) indentListSelection(root, bracket === 'backward', fits);
      return;
    }
    const sizeStep = textSizeKeyStep(event.nativeEvent, APPLE);
    if (sizeStep !== undefined) {
      event.preventDefault();
      stepTextSize(sizeStep, [target.id]);
      return;
    }
    // ⌘K, and ⇧⌘U as in other editors, open the link box.
    if (event.shiftKey ? isLetterKey(event, 'u') : isLetterKey(event, 'k')) {
      event.preventDefault();
      if (!event.repeat && profile.marks === 'on') root.dispatchEvent(new CustomEvent(LINK_CHORD_EVENT, { bubbles: true }));
      return;
    }
    if (event.shiftKey && (event.code === 'Digit8' || event.code === 'Digit7')) {
      event.preventDefault();
      pressList(event.code === 'Digit8' ? 'ul' : 'ol');
      return;
    }
    // ⌘U underlines, ⇧⌘X strikes through.
    const line = event.shiftKey ? (isLetterKey(event, 'x') ? 'strike' : undefined) : isLetterKey(event, 'u') ? 'underline' : undefined;
    if (line !== undefined) {
      event.preventDefault();
      if (!event.repeat && !locks().lines) toggleLineMark(line, root.ownerDocument);
      return;
    }
    if (!event.shiftKey && (isLetterKey(event, 'b') || isLetterKey(event, 'i'))) {
      event.preventDefault();
      toggleInlineStyle(isLetterKey(event, 'b') ? 'bold' : 'italic', locks(), root.ownerDocument);
    }
  };

  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (handlers.current.onPasteText?.(text, event.clipboardData.getData('text/html')) || pasteAddressOver(text)) return;
    // ⇧⌘V pastes the words only, without the formatting copied with them.
    const plain = pastingPlainText();
    // Words copied from a text here, or the texts of items copied from the board.
    const own = plain ? '' : event.clipboardData.getData(RICH_TEXT_CLIPBOARD_TYPE) || (copiedItemsText(event.clipboardData.getData('text/html')) ?? '');
    // A link to one of the board's pages goes in as a mention of it, not as the formatting it was copied with.
    const page = pastedBoardPage(text);
    const formatted = own !== '' ? own : plain || profile.marks !== 'on' || page !== undefined ? undefined : pastedFormattedText(text, event.clipboardData.getData('text/html'));
    if (formatted === undefined) {
      const files = [...event.clipboardData.files];
      const pictures = files.filter(isImageFile);
      if (text === '' || (pictures.length > 0 && clipboardTextIsFileNames(pictures, text))) {
        pasteFilesFromText(files);
        return;
      }
      if (page === undefined || insertStored(pageLinkMarkup(page.name, boardPageAnchor(page.id), 'mention')) !== 'done') insertPlain(text);
      return;
    }
    if (insertStored(formatted) === 'done') return;
    // Formatting with nothing to show inline goes in as plain text: the app's own words mid-line, else the lines with their list marks.
    const root = box.current;
    const midLine = textBeforeCaret(doc()) !== '' || (root !== null && caretListItem(root) !== null);
    insertPlain(own === '' && midLine ? text : textWithListPrefixes(formatted, profile));
  };

  const drop = (event: DragEvent<HTMLDivElement>) => {
    const own = selfDrag.current;
    selfDrag.current = false;
    // Moving text within the field is the browser's; files go on to the board.
    if (own || event.dataTransfer.types.includes('Files')) return;
    event.stopPropagation();
    event.preventDefault();
    const text = event.dataTransfer.getData('text/plain');
    const at = caretRangeAt(event.clientX, event.clientY);
    const selection = doc().getSelection();
    if (at && selection && box.current?.contains(at.startContainer)) {
      selection.removeAllRanges();
      selection.addRange(at);
    }
    if (!handlers.current.onPasteText?.(text, event.dataTransfer.getData('text/html'))) insertPlain(text);
  };

  const blur = (event: { relatedTarget: EventTarget | null }) => {
    const press = lastPress.current;
    const toChrome =
      isEditorChromeTarget(event.relatedTarget) ||
      (event.relatedTarget === null && press !== null && performance.now() - press.time < CHROME_PRESS_WINDOW_MS && isEditorChromeTarget(press.target));
    if (toChrome) holdFocus();
    else session.finish();
  };

  /**
   * Keeps the edit while focus is in editor chrome: it ends when focus
   * lands anywhere else, and stops holding when it comes back here.
   */
  const holdFocus = () => {
    const root = box.current;
    if (!root || releaseHold.current) return;
    const owner = root.ownerDocument;
    let check: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      clearTimeout(check);
      owner.removeEventListener('focusin', onFocusIn, true);
      owner.removeEventListener('focusout', onFocusOut, true);
      releaseHold.current = null;
    };
    const settle = (again = true) => {
      const active = owner.activeElement;
      if (!root.isConnected) return release();
      if (active !== null && (root.contains(active) || isEditorChromeTarget(active))) return;
      if (active === null || active === owner.body) {
        // Focus went nowhere (a menu closed): look once more, then go back to the text.
        if (again) check = setTimeout(() => settle(false), FOCUS_SETTLE_MS);
        else {
          release();
          root.focus({ preventScroll: true });
        }
        return;
      }
      release();
      session.finish();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (root.contains(event.target as Node | null)) release();
      else if (!isEditorChromeTarget(event.target)) settle();
    };
    // Focus may go nowhere (a menu closing, a pressed button that does not
    // take focus): look again once it settles.
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget !== null) return;
      clearTimeout(check);
      check = setTimeout(() => settle(), 0);
    };
    owner.addEventListener('focusin', onFocusIn, true);
    owner.addEventListener('focusout', onFocusOut, true);
    releaseHold.current = release;
  };

  // Mod-click on a link opens it (a plain click puts the caret by it, which shows its card).
  const click = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as Element).closest<HTMLElement>('a[data-href]');
    if (!link || linkClickAction(event, APPLE) !== 'now') return;
    event.preventDefault();
    const href = link.dataset.href;
    if (href) openLink(href, target);
  };

  return (
    <div
      ref={box}
      className={`wb-edit wb-edit-rich ${className ?? ''}`}
      style={style}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={profile.lines !== 'one'}
      aria-label={label}
      aria-describedby={describedBy}
      data-hint={hint ?? profile.hint}
      data-marks={profile.marks}
      data-lists={profile.lists ? '' : undefined}
      data-cap={limit}
      data-no-pan=""
      spellCheck={target.kind !== 'element' || className?.includes('wb-edit-mono') !== true}
      onInput={input}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        write();
      }}
      onKeyDown={keyDown}
      onKeyUp={(event) => event.stopPropagation()}
      onPaste={paste}
      onCopy={(event) => {
        event.stopPropagation();
        copyEditorSelection(event.nativeEvent, event.currentTarget, profile, false);
      }}
      onCut={(event) => {
        event.stopPropagation();
        copyEditorSelection(event.nativeEvent, event.currentTarget, profile, true);
      }}
      onDragStart={() => {
        selfDrag.current = true;
      }}
      onDragEnd={() => {
        selfDrag.current = false;
      }}
      onDrop={drop}
      onBlur={blur}
      onClick={click}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    />
  );
}

/** How near a line of text (CSS pixels) a point still counts as on it. */
const ON_TEXT_SLOP_PX = 6;

/**
 * Puts the caret at viewport point `(x, y)` when the point is on one of `root`'s lines of text (not in the padding
 * around them); `false` when it is not, and the caret stays where it was.
 */
function placeCaretOnTextAt(root: HTMLElement, x: number, y: number): boolean {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const line = root.ownerDocument.createRange();
  let on = false;
  for (let node = walker.nextNode(); node !== null && !on; node = walker.nextNode()) {
    if ((node.nodeValue ?? '').replace(/\u200b/g, '').trim() === '') continue;
    line.selectNodeContents(node);
    on = [...line.getClientRects()].some(
      (rect) => x >= rect.left - ON_TEXT_SLOP_PX && x <= rect.right + ON_TEXT_SLOP_PX && y >= rect.top - ON_TEXT_SLOP_PX && y <= rect.bottom + ON_TEXT_SLOP_PX,
    );
  }
  if (!on) return false;
  const at = caretRangeAt(x, y);
  const selection = root.ownerDocument.getSelection();
  if (at === null || selection === null || !root.contains(at.startContainer)) return false;
  selection.removeAllRanges();
  selection.addRange(at);
  return true;
}

/** The caret position at a viewport point. */
function caretRangeAt(x: number, y: number): Range | null {
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) {
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    return range;
  }
  return document.caretRangeFromPoint?.(x, y) ?? null;
}

/** Whether two edit targets are the same field. */
export function sameTarget(a: TextEditTarget, b: TextEditTarget): boolean {
  if (a.kind !== b.kind || a.id !== b.id) return false;
  return a.kind !== 'cell' || (b.kind === 'cell' && a.row === b.row && a.col === b.col);
}

/** The edit target of an element view while it is being edited, else `null` (narrow selector). */
export function useEditing<K extends TextEditTarget['kind']>(id: ElementId, kind: K): Extract<TextEditTarget, { kind: K }> | null {
  return useSelection((state) => (state.editing?.id === id && state.editing.kind === kind ? (state.editing as Extract<TextEditTarget, { kind: K }>) : null));
}
