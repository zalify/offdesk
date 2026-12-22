/**
 * The format controls of the typing bar: what the selection bar shows in
 * place of its usual commands while text is edited in place. Bold and
 * italic (pressed when all of the selection has them), a link (⌘K too),
 * and a list style; the selection bar puts them among the element's own
 * controls (kind, size, color, alignment, fill, lock and the rest).
 *
 * The link control turns the whole bar into a web address field for the
 * selection (or, at a caret, the whole text, or the link at the caret):
 * Return links it, Escape goes back to the text, Remove unlinks. The text
 * being linked stays highlighted (`::highlight(wb-linking)`) meanwhile.
 *
 * The controls follow the editing surface the selection is in, whose
 * profile they read from its `data-*` attributes (`TextEditor.tsx`), and
 * act on it with the commands of `elements/rich-dom.ts`; the editor keeps
 * the edit open while focus is in this bar or a menu it opens.
 *
 * Given a `whole` item (one note, shape or text selected, not being typed
 * into), the same controls act on all of its text: bold and italic toggle
 * the mark over the whole text; the link field starts editing with all of the
 * text selected, and a list choice applies to all its lines.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { LocateFixed } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_TEXT_PROFILE, MAX_TEXT_CHARS, anchorTitle, elementAnchor, elementAnchorId, textProfileForElement, type InlineToken } from '@openartifactsai/whiteboard-core';
import { markCoverage, markDisabledReason, type RichTextItem } from '../elements/mark-across.ts';
import {
  LINK_CHORD_EVENT,
  captureLinkTarget,
  editableRootOfRange,
  linkEditCostInRange,
  linkSelectionTo,
  readSelectionFormat,
  relinkLink,
  toggleInlineStyle,
  toggleLineMark,
  unlinkLink,
  type LinkTarget,
  type MarkLocks,
} from '../elements/rich-dom.ts';
import {
  INVALID_LINK_MESSAGE,
  LINK_TOO_LONG_MESSAGE,
  editorBlocks,
  normalizeTextLinkUrl,
  serializeEditorText,
  visibleLinkHref,
  type EditorBlock,
} from '../elements/rich-text.ts';
import { hintKeyNames } from '../lib/item-hints.ts';
import { isApplePlatform } from '../lib/tools.ts';
import { LINK_EDIT_MESSAGES, announce } from '../services/announce.ts';
import { titledSections } from '../services/navigation.ts';
import { toggleSelectionMark } from '../services/text-marks.ts';
import { selectionEditable, typeIntoWhole } from '../services/whole-text.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ToolButton, type ChromeSide } from './chrome.tsx';
import { SelectionIcon } from './SelectionIcon.tsx';
import { ListPicker } from './ListPicker.tsx';
import { LineMarksControl } from './LineMarks.tsx';

/** Said when a link field opens: on a link, or on none. */
export const LINK_FIELD_MESSAGES = {
  edit: (): string => uiFormat`Change the address, then press ${hintKeyNames().enter}`,
  field: (): string => uiFormat`Type the address, then press ${hintKeyNames().enter}`,
} as const;

/** The format buttons, for the selection bar to place. */
export interface FormatControls {
  /** Bold, italic and the underline/strikethrough control. */
  marks: ReactNode[];
  list: ReactNode;
  link: ReactNode;
}

/** Props of {@link FormatBar}. */
export interface FormatBarProps {
  /** The side of the bar its tooltips and menus open on. */
  side: ChromeSide;
  /** Whether a table cell is being edited. */
  cell: boolean;
  /** Outside editing, the controls apply to all the text of the selected item. */
  whole?: RichTextItem;
  /** Lays the bar out around the format buttons (not called while the link field shows). */
  children(controls: FormatControls): ReactNode;
}

/** The link field's state: what it links, the address typed and what is wrong with it. */
interface Linking extends LinkTarget {
  url: string;
  bad: string;
}

/** A shortcut as the platform writes it (⌘K, Ctrl+K). */
function chordLabel(key: string, shift = false): string {
  return isApplePlatform() ? `${shift ? '⇧' : ''}⌘${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}

/** Focuses and selects the link field when it appears, showing the start of the address. */
function selectOnMount(input: HTMLInputElement | null): void {
  if (input === null || input.dataset.opened !== undefined) return;
  input.dataset.opened = '';
  input.focus({ preventScroll: true });
  input.select();
  input.scrollLeft = 0;
}

/**
 * While the link field shows a problem under it, lifts the bar holding it
 * above an on-screen keyboard that would cover it (as far as the top of
 * the page allows).
 */
function useBarAboveKeyboard(field: { readonly current: HTMLInputElement | null }, open: boolean): void {
  useEffect(() => {
    const bar = field.current?.closest<HTMLElement>('[data-wb-format-bar]');
    const view = window.visualViewport;
    if (!open || !bar || !view) return;
    const place = (): void => {
      bar.style.removeProperty('translate');
      const box = bar.getBoundingClientRect();
      const covered = box.bottom + 8 - (view.offsetTop + view.height);
      const lift = Math.min(Math.max(0, covered), Math.max(0, box.top - 8));
      if (lift > 0) bar.style.translate = `0 ${-lift}px`;
    };
    place();
    view.addEventListener('resize', place);
    return () => {
      view.removeEventListener('resize', place);
      bar.style.removeProperty('translate');
    };
  }, [field, open]);
}

/** The names of the mark buttons. */
const MARK_LABELS: Readonly<Record<'bold' | 'italic', string>> = { bold: uiText('Bold'), italic: uiText('Italic') };

/** Every line's tokens of some blocks, lists included. */
function blockLines(blocks: readonly EditorBlock[]): InlineToken[][] {
  const lines: InlineToken[][] = [];
  const walk = (block: EditorBlock): void => {
    if (block.kind === 'p') lines.push(block.tokens);
    else
      for (const item of block.items) {
        lines.push(item.tokens);
        item.lists.forEach(walk);
      }
  };
  blocks.forEach(walk);
  return lines;
}

/** The format controls for an item's whole text (not being typed). */
function wholeControls(item: RichTextItem, side: ChromeSide): FormatControls {
  const profile = textProfileForElement(item) ?? DEFAULT_TEXT_PROFILE;
  const blocks = editorBlocks(item.text, profile);
  const links = blockLines(blocks)
    .flat()
    .flatMap((token) => (token.kind === 'link' ? [token.href] : []));
  const words = item.text.trim() !== '';
  const marksOn = profile.marks === 'on';
  const markButton = (mark: 'bold' | 'italic') => {
    const reason = marksOn ? markDisabledReason(mark, item) : '';
    return (
      <ToolButton
        key={mark}
        label={MARK_LABELS[mark]}
        tip={reason !== '' ? reason : undefined}
        tipSide={side}
        shortcut={chordLabel(mark === 'bold' ? 'B' : 'I')}
        icon={<SelectionIcon name={mark} />}
        pressed={markCoverage(item.text, profile, mark).all}
        disabled={!marksOn || reason !== ''}
        onClick={() => toggleSelectionMark(mark)}
      />
    );
  };
  const line = (mark: 'underline' | 'strike') => ({ pressed: markCoverage(item.text, profile, mark).all, onClick: () => void toggleSelectionMark(mark) });
  return {
    marks: [
      markButton('bold'),
      markButton('italic'),
      marksOn ? <LineMarksControl key="lines" side={side} keys="both" name="whole-lines" underline={line('underline')} strike={line('strike')} /> : null,
    ],
    link: (
      <ToolButton
        key="link"
        label={uiText("Link")}
        data-fold-keep=""
        tip={links[0] !== undefined ? uiFormat`Edit the link to ${visibleLinkHref(links[0])}` : words ? uiText('Link the whole text') : uiText('Add a link')}
        tipSide={side}
        icon={<SelectionIcon name="link" />}
        pressed={links.length > 0}
        disabled={!marksOn}
        onClick={() => typeIntoWhole(item.id, () => document.dispatchEvent(new CustomEvent(LINK_CHORD_EVENT)))}
      />
    ),
    list: profile.lists ? <ListPicker key="list" whole={item} side={side} /> : null,
  };
}

/** The words a link gets when there are none to link: an element's title for a link to it, else the address. */
function linkLabel(href: string): string {
  const id = elementAnchorId(href);
  const target = id === undefined ? undefined : useBoard.getState().byId.get(id);
  return target === undefined ? href : anchorTitle(target);
}

/** The typing bar's format controls, or its link field (see the module comment). */
export function FormatBar({ side, cell, whole, children }: FormatBarProps): ReactNode {
  const [, rerender] = useState(0);
  const bump = () => rerender((count) => count + 1);
  const [linking, setLinking] = useState<Linking | null>(null);
  const hintId = useId();
  const field = useRef<HTMLInputElement | null>(null);
  useBarAboveKeyboard(field, linking !== null && linking.bad !== '');
  // Whether the last press while linking was outside the link field.
  const pressedAway = useRef(false);
  const pickingSection = useRef(false);
  const elements = useBoard((state) => state.board.content.elements);
  const sections = useMemo(() => (linking === null ? [] : titledSections(elements)), [linking === null, elements]);
  const linkingRef = useRef(linking);
  linkingRef.current = linking;
  const openLink = useRef(() => {});

  // ⌘K in the editor opens the link field.
  useEffect(() => {
    const open = () => openLink.current();
    document.addEventListener(LINK_CHORD_EVENT, open);
    return () => document.removeEventListener(LINK_CHORD_EVENT, open);
  }, []);

  // Follow the selection and typing (pressed states, link labels). The
  // editor stops its keys from bubbling, so keys are heard on the way down.
  // Typing in a field (the link field) is left alone: a render before the
  // field's own change would put its old value back.
  useEffect(() => {
    const onInput = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      bump();
    };
    document.addEventListener('selectionchange', bump);
    document.addEventListener('input', onInput, true);
    document.addEventListener('keyup', bump, true);
    return () => {
      document.removeEventListener('selectionchange', bump);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('keyup', bump, true);
    };
  }, []);

  // Highlight what the link field works on.
  const words = linking?.words;
  useEffect(() => {
    const target = linkingRef.current;
    if (target === null || typeof Highlight !== 'function' || !CSS.highlights) return;
    const around = (node: Node) => {
      const range = document.createRange();
      range.selectNode(node);
      return range;
    };
    CSS.highlights.set('wb-linking', new Highlight(...(target.chips.length > 0 ? target.chips.map(around) : [target.words])));
    return () => void CSS.highlights.delete('wb-linking');
  }, [words]);

  /** Closes the link field; `href` links (or relinks) the text, `null` unlinks it, none keeps it. */
  const finishLinking = (href?: string | null) => {
    const target = linkingRef.current;
    linkingRef.current = null;
    setLinking(null);
    const root = target && target.chips.every((chip) => chip.isConnected) ? editableRootOfRange(target.range) : null;
    if (!target || !root) return;
    root.focus({ preventScroll: true });
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(target.range);
    if (href === undefined) {
      if (target.url.trim() !== visibleLinkHref(target.chips[0]?.dataset.href ?? '').trim()) announce(LINK_EDIT_MESSAGES.discarded);
      return;
    }
    if (href === target.chips[0]?.dataset.href) return;
    selection?.removeAllRanges();
    selection?.addRange(target.words);
    if (href === null) for (const chip of target.chips) unlinkLink(chip);
    else if (!(target.chips.length > 0 ? target.chips.map((chip) => relinkLink(chip, href)).some(Boolean) : linkSelectionTo(href, document, linkLabel(href)))) {
      announce(LINK_EDIT_MESSAGES.kept);
      return;
    }
    root.dispatchEvent(new Event('input', { bubbles: true }));
    announce(href === null ? LINK_EDIT_MESSAGES.removed : target.chips.length > 0 ? LINK_EDIT_MESSAGES.changed : LINK_EDIT_MESSAGES.added);
  };

  // Going back to the text closes the link field, keeping the text as it was.
  const isLinking = linking !== null;
  useEffect(() => {
    if (!isLinking) return;
    pressedAway.current = false;
    const onPress = (event: PointerEvent) => {
      pressedAway.current = !(event.target instanceof Element && event.target.closest('[data-link-field]'));
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, [isLinking]);
  useEffect(() => {
    if (!isLinking) return;
    const onFocusIn = (event: FocusEvent) => {
      const target = linkingRef.current;
      if (target !== null && event.target === editableRootOfRange(target.range)) finishLinking();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
    // finishLinking reads only refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLinking]);

  const startLinking = () => {
    const target = captureLinkTarget(document);
    if (target === null) return;
    setLinking({ ...target, url: visibleLinkHref(target.chips[0]?.dataset.href ?? ''), bad: '' });
    announce(target.chips.length > 0 ? LINK_FIELD_MESSAGES.edit() : LINK_FIELD_MESSAGES.field());
  };
  openLink.current = startLinking;

  if (linking !== null) {
    const submit = (url = linking.url) => {
      if (linking.chips.length > 0 && url === visibleLinkHref(linking.chips[0]?.dataset.href ?? '')) return finishLinking();
      const href = normalizeTextLinkUrl(url);
      const root = editableRootOfRange(linking.words);
      const old = linking.chips[0]?.dataset.href ?? '';
      const growth =
        href === null || root === null ? 0 : linking.chips.length > 0 ? linking.chips.length * (href.length - old.length) : linkEditCostInRange(root, linking.words, href);
      const cap = Number(root?.dataset.cap) || MAX_TEXT_CHARS;
      const problem = href === null ? INVALID_LINK_MESSAGE : root !== null && [...serializeEditorText(root)].length + growth > cap ? LINK_TOO_LONG_MESSAGE : '';
      if (href !== null && problem === '') return finishLinking(href);
      // The problem shows under the field; saving again while it shows says it.
      setLinking({ ...linking, bad: problem });
      if (linking.bad !== '') announce(problem);
    };
    const saved = visibleLinkHref(linking.chips[0]?.dataset.href ?? '');
    const unsaved = linking.url.trim() !== '' && linking.url.trim() !== saved.trim();
    return (
      <form
        data-link-field=""
        className="flex flex-wrap items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          ref={(input) => {
            field.current = input;
            selectOnMount(input);
          }}
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={linking.url}
          onChange={(event) => setLinking({ ...linking, url: event.target.value, bad: '' })}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (!event.currentTarget.ownerDocument.hasFocus()) return;
            if (pickingSection.current || (next instanceof Element && next.closest('[data-link-field]'))) return;
            // Focus going back to the text is handled by the focusin listener above.
            if (next === editableRootOfRange(linking.range)) return;
            // An address typed and not saved yet keeps the field open, unless a press outside took the focus.
            if (unsaved && next !== null && !pressedAway.current) return;
            if (unsaved) announce(LINK_EDIT_MESSAGES.discarded);
            setLinking(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Tab' && event.shiftKey) {
              event.preventDefault();
              finishLinking();
              return;
            }
            if ((isApplePlatform() ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === 'k') event.preventDefault();
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              finishLinking();
            }
          }}
          placeholder={sections.length > 0 ? uiText('Paste a link or pick a section') : uiText('Paste a link')}
          aria-label={uiText("Link address")}
          aria-invalid={linking.bad !== '' ? true : undefined}
          aria-describedby={linking.bad !== '' ? hintId : undefined}
          className="h-8 w-60 max-w-[calc(100vw-200px)] rounded-[8px] bg-chrome-field px-2 text-[14px] text-chrome-fg outline-none ring-1 ring-inset ring-chrome-line placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-accent"
        />
        {sections.length > 0 ? (
          <ChromeMenu
            side="bottom"
            align="end"
            tip={{ label: uiText('Link to a section') }}
            onOpenChange={(open) => {
              pickingSection.current = open;
              if (!open) requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
            }}
            trigger={
              <ChromeButton size="lg" square aria-label={uiText("Link to a section")}>
                <LocateFixed aria-hidden="true" />
              </ChromeButton>
            }
          >
            <ChromeMenuLabel>{uiText("Link to a section")}</ChromeMenuLabel>
            {sections.map((section) => (
              <ChromeMenuItem
                key={section.id}
                onSelect={() => {
                  pickingSection.current = false;
                  submit(elementAnchor(section.id));
                }}
              >
                {anchorTitle(section)}
              </ChromeMenuItem>
            ))}
          </ChromeMenu>
        ) : null}
        {linking.chips.length > 0 ? (
          <ChromeButton size="lg" onClick={() => finishLinking(null)}>
            {uiText("Remove")}
          </ChromeButton>
        ) : null}
        {linking.bad !== '' ? (
          <p id={hintId} className="basis-full px-1 text-[12px] text-chrome-muted">
            {linking.bad}
          </p>
        ) : null}
      </form>
    );
  }

  if (whole !== undefined) return children(wholeControls(whole, side));

  const editable = selectionEditable();
  const marksOn = editable?.dataset.marks === 'on';
  const locks: MarkLocks = { bold: !marksOn || editable?.hasAttribute('data-bold-off') === true, italic: !marksOn, lines: !marksOn };
  const format = editable ? readSelectionFormat(document, locks) : { allBold: false, allItalic: false, allUnder: false, allStruck: false };
  const links = editable ? (captureLinkTarget(document)?.chips ?? []) : [];
  const selection = document.getSelection();
  const linkTip = links[0]
    ? uiFormat`Edit the link to ${visibleLinkHref(links[0].dataset.href ?? '')}`
    : (editable?.textContent ?? '').trim() === ''
      ? uiText('Add a link')
      : selection?.isCollapsed === false
        ? uiText('Link the selected text')
        : uiText('Link the whole text');
  const markButton = (mark: 'bold' | 'italic') => (
    <ToolButton
      key={mark}
      label={MARK_LABELS[mark]}
      tipSide={side}
      shortcut={chordLabel(mark === 'bold' ? 'B' : 'I')}
      icon={<SelectionIcon name={mark} />}
      pressed={mark === 'bold' ? format.allBold : format.allItalic}
      disabled={editable === null || locks[mark]}
      onClick={() => {
        toggleInlineStyle(mark, locks);
        bump();
      }}
    />
  );
  const line = (mark: 'underline' | 'strike') => ({
    pressed: mark === 'underline' ? format.allUnder : format.allStruck,
    onClick: () => {
      toggleLineMark(mark);
      bump();
    },
  });
  return children({
    marks: [
      markButton('bold'),
      markButton('italic'),
      editable !== null && marksOn ? (
        <LineMarksControl key="lines" side={side} keys="both" name="text-lines" underline={line('underline')} strike={line('strike')} onMenuClosed={() => editable.focus({ preventScroll: true })} />
      ) : null,
    ],
    link: (
      <ToolButton
        key="link"
        label={uiText("Link")}
        data-fold-keep=""
        tip={linkTip}
        tipSide={side}
        shortcut={chordLabel('K')}
        icon={<SelectionIcon name="link" />}
        pressed={links.length > 0}
        disabled={editable === null || !marksOn}
        onClick={startLinking}
      />
    ),
    list: <ListPicker key="list" cell={cell} side={side} />,
  });
}
