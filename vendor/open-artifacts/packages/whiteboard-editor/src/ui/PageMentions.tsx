/**
 * Mentions of pages while typing, and "Show as" by a link to a page.
 *
 * Typing `@` in formatted text lists the board's other pages, the names
 * that start with what follows first: ArrowUp and ArrowDown move through
 * them, Return or Tab puts the pick in, Escape closes the list. The pick goes
 * in as a mention, a link or a card; right after typing, Left and Right
 * change which (they move the caret again once it sits before a word).
 *
 * Pointing at a link to a page (or focusing it, or selecting the one item
 * that holds one) shows "Show as" by it, to make it words, a mention or a
 * card.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react';
import { Shapes } from 'lucide-react';
import {
  PAGE_LINK_LOOKS,
  boardPageAnchor,
  boardPages,
  nextPageLinkLook,
  pageAncestors,
  pageLinkMarkup,
  pageNameMatches,
  pageNameRank,
  pageMentionQuery,
  type ElementId,
  type PageId,
  type PageLinkLook,
} from '@openartifactsai/whiteboard-core';
import { isComposingKey, Segmented } from '@openartifactsai/ui';
import { STORED_WORDS_EVENT } from '../elements/rich-dom.ts';
import { canEditBoard } from '../services/actions.ts';
import { announce } from '../services/announce.ts';
import { addMentionedPageCard, showPageLinkAs } from '../services/page-links.ts';
import { PAGE_MESSAGES } from '../services/pages.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { Card } from './chrome.tsx';

/** The id of the suggestion list (its rows are `<id>:<page>`). */
const LIST_ID = 'wbmentions';
/** Space between what a panel is placed by and the panel. */
const PANEL_GAP = 6;
/** Room kept clear at the bottom of the window (the toolbar). */
const BOTTOM_ROOM = 72;
/** How long a pointer rests on a link to a page before "Show as" shows. */
const SHOW_AFTER_MS = 350;
/** How long "Show as" stays once the pointer has left the link. */
const HIDE_AFTER_MS = 300;
/** Room below a selected item kept for its selection handles. */
const HANDLE_ROOM = 64;
/** Links to pages "Show as" offers itself for: on the board with the select tool, not while commenting or in a gesture. */
const SWITCHABLE = '.wb-surface.wb-tool-select:not(.wb-commenting) a[data-wb-page]';
/** Elements that start or end a line in the editor. */
const LINE_TAGS = new Set(['DIV', 'UL', 'OL', 'LI', 'BR']);
/** Input that types characters (as opposed to deleting, pasting or formatting). */
const TYPING = new Set(['insertText', 'insertCompositionText', 'insertReplacementText', 'insertFromComposition']);

const LOOK_OPTIONS = PAGE_LINK_LOOKS.map((value) => ({ value, label: PAGE_MESSAGES.look[value] }));

/** Keeps focus (and the caret) where it is when a panel is pressed. */
const keepFocus = (event: SyntheticEvent): void => event.preventDefault();

/** Where a panel `width` × `height` goes by `box`: below it, or above when there is no room below (or `above`). */
function placeBy(box: DOMRect, width: number, height: number, above = box.bottom + PANEL_GAP + height > window.innerHeight - BOTTOM_ROOM): CSSProperties {
  const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
  return above ? { left, bottom: window.innerHeight - box.top + PANEL_GAP } : { left, top: box.bottom + PANEL_GAP };
}

/** An `@` being typed: the editor, the text node and offset of the `@`, what follows it, and where the `@` is drawn. */
interface Mention {
  editor: HTMLElement;
  node: Text;
  from: number;
  query: string;
  box: DOMRect;
}

/** The mention at the caret, when the caret is in formatted text right after `@` and what follows it. */
function mentionAtCaret(): Mention | undefined {
  const editor = document.activeElement?.closest<HTMLElement>('.wb-edit-rich[data-marks="on"]');
  const selection = document.getSelection();
  const node = selection?.isCollapsed === true ? selection.anchorNode : null;
  if (editor == null || selection === null || !(node instanceof Text) || !editor.contains(node)) return undefined;
  const query = pageMentionQuery((node.nodeValue ?? '').slice(0, selection.anchorOffset));
  if (query === undefined) return undefined;
  const from = selection.anchorOffset - query.length - 1;
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, from + 1);
  return { editor, node, from, query: query.replaceAll('\u00a0', ' '), box: range.getBoundingClientRect() };
}

const sameMention = (a: Mention | undefined, b: Mention | undefined): boolean => a?.node === b?.node && a?.from === b?.from && a?.query === b?.query;

/** Whether `text` starts with a letter or a digit. */
const startsWord = (text: string): boolean => /^[\p{Letter}\p{Number}]/u.test(text);

/** Whether a word goes on right after the mention on its line (then Left and Right move the caret). */
function wordFollows(mention: Mention): boolean {
  const rest = (mention.node.nodeValue ?? '').slice(mention.from + mention.query.length + 1);
  if (rest !== '') return startsWord(rest);
  const walker = document.createTreeWalker(mention.editor, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  walker.currentNode = mention.node;
  for (let next = walker.nextNode(); next !== null; next = walker.nextNode()) {
    if (next instanceof Text) {
      if (next.data !== '') return startsWord(next.data);
    } else if (LINE_TAGS.has(next.nodeName)) {
      return false;
    }
  }
  return false;
}

/** The choice of words, mention or card. */
function LookSwitch({ value, onChange, wide }: { value: PageLinkLook; onChange: (look: PageLinkLook) => void; wide?: boolean }): ReactNode {
  return <Segmented aria-label={PAGE_MESSAGES.showAs} value={value} options={LOOK_OPTIONS} onChange={onChange} className={wide ? 'w-full' : undefined} />;
}

/** The pages offered while `@` is typed in text (see the module comment). */
export function PageMentionPicker(): ReactNode {
  const [mention, setMention] = useState<(Mention & { arrows: boolean }) | undefined>();
  const [index, setIndex] = useState(0);
  const [look, setLook] = useState<PageLinkLook>('mention');
  const closed = useRef<Mention | undefined>(undefined);
  const content = useBoard((state) => state.whole.content);
  const open = useBoard((state) => state.page);
  const pages = boardPages(content);
  const matches =
    mention === undefined
      ? []
      : pages
          .filter((page) => page.id !== open && pageNameMatches(page.name, mention.query))
          .toSorted((a, b) => pageNameRank(b.name, mention.query) - pageNameRank(a.name, mention.query));

  const pick = (id: PageId | undefined): void => {
    const at = mentionAtCaret();
    const page = matches.find((each) => each.id === id);
    if (at === undefined || page === undefined) return;
    const selection = document.getSelection();
    selection?.setBaseAndExtent(at.node, at.from, at.node, at.from + at.query.length + 1);
    setMention(undefined);
    if (look !== 'card') {
      at.editor.dispatchEvent(new CustomEvent(STORED_WORDS_EVENT, { detail: pageLinkMarkup(page.name, boardPageAnchor(page.id), look) }));
      if (document.getSelection()?.isCollapsed !== true) {
        closed.current = at;
        document.getSelection()?.collapseToEnd();
        return;
      }
      document.execCommand('insertText', false, ' ');
      announce(PAGE_MESSAGES.linked(page.name));
      return;
    }
    document.execCommand('delete');
    const item = at.editor.closest<HTMLElement>('[data-wb-id]')?.dataset.wbId;
    if (item !== undefined) addMentionedPageCard(page.id, item as ElementId);
  };

  const latest = useRef({ mention, matches, index, look, pick });
  latest.current = { mention, matches, index, look, pick };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let typed: Mention | undefined;
    const check = (event: Event, before: Mention | undefined): void => {
      const found = mentionAtCaret();
      const now = found !== undefined && found.node === closed.current?.node && found.from === closed.current.from ? undefined : found;
      const kind = event instanceof InputEvent ? event.inputType : '';
      if (TYPING.has(kind)) typed = now;
      else if (kind === 'deleteContentBackward' && now?.node === before?.node && now?.from === before?.from) typed = now;
      else if (!sameMention(typed, now)) typed = undefined;
      if (now?.query !== latest.current.mention?.query) setIndex(0);
      setMention(now && { ...now, arrows: typed !== undefined && !wordFollows(now) });
    };
    for (const type of ['selectionchange', 'input', 'focusout', 'wheel']) {
      document.addEventListener(
        type,
        (event) => {
          const before = typed;
          requestAnimationFrame(() => check(event, before));
        },
        { capture: true, passive: true, signal },
      );
    }
    window.addEventListener(
      'keydown',
      (event) => {
        const { mention: at, matches: found, index: on, look: shown, pick: put } = latest.current;
        if (at === undefined || found.length === 0 || isComposingKey(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const keys = ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape', ...(at.arrows ? ['ArrowLeft', 'ArrowRight'] : [])];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Escape') {
          closed.current = at;
          setMention(undefined);
          announce(PAGE_MESSAGES.listClosed);
          return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const rtl = getComputedStyle(document.getElementById(LIST_ID) ?? at.editor).direction === 'rtl';
          const next = nextPageLinkLook(shown, (event.key === 'ArrowRight') !== rtl);
          setLook(next);
          announce(PAGE_MESSAGES.showingAs(PAGE_MESSAGES.look[next]));
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          put(found[on]?.id);
          return;
        }
        setIndex((on + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
      },
      { capture: true, signal },
    );
    return () => controller.abort();
  }, []);

  const editor = mention?.editor;
  const top = matches[0]?.name;
  const count = matches.length;
  const offeredLook = useRef(false);
  const hadMatches = useRef(false);
  useEffect(() => {
    if (editor !== undefined && top === undefined && hadMatches.current) announce(PAGE_MESSAGES.noPage);
    hadMatches.current = editor !== undefined && top !== undefined;
    if (editor === undefined || top === undefined) {
      offeredLook.current = false;
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      const { mention: at, look: shown } = latest.current;
      if (at?.arrows === true && !offeredLook.current) {
        offeredLook.current = true;
        announce(PAGE_MESSAGES.offeredFirst(top, count, PAGE_MESSAGES.look[shown]));
      } else announce(PAGE_MESSAGES.offered(top, count));
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, top, count]);

  const active = matches[index] === undefined ? undefined : `${LIST_ID}:${matches[index].id}`;
  useEffect(() => {
    if (editor === undefined || active === undefined) return undefined;
    const attributes = { 'aria-autocomplete': 'list', 'aria-controls': LIST_ID, 'aria-activedescendant': active };
    for (const [name, value] of Object.entries(attributes)) editor.setAttribute(name, value);
    return () => Object.keys(attributes).forEach((name) => editor.removeAttribute(name));
  }, [editor, active]);

  if (mention === undefined || matches.length === 0) return null;
  return (
    <Card
      role="group"
      aria-label={PAGE_MESSAGES.mention}
      data-wb-chrome=""
      className="wb-mentions"
      style={placeBy(mention.box, 260, 290)}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
    >
      <LookSwitch value={look} onChange={setLook} wide />
      <div className="wb-mentions-head">{PAGE_MESSAGES.mention}</div>
      <div id={LIST_ID} role="listbox" aria-label={PAGE_MESSAGES.mention} className="wb-mentions-list">
        {matches.map((page, at) => {
          const above = page.under === undefined ? '' : pageAncestors(pages, page.id).reverse().map((each) => each.name).join(' / ');
          return (
            <div
              key={page.id}
              id={`${LIST_ID}:${page.id}`}
              ref={at === index ? (row) => row?.scrollIntoView?.({ block: 'nearest' }) : undefined}
              role="option"
              aria-selected={at === index}
              className="wb-mentions-row"
              onPointerMove={() => setIndex(at)}
              onClick={() => pick(page.id)}
            >
              <Shapes size={16} aria-hidden="true" className="shrink-0" />
              <span>
                <bdi>{page.name}</bdi>
                {above === '' ? null : <bdi>{above}</bdi>}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** A link to a page "Show as" is by, and where it is drawn. */
interface ShownLink {
  link: HTMLElement;
  box: DOMRect;
}

const shownLink = (link: HTMLElement): ShownLink => ({ link, box: link.getClientRects()[0] ?? link.getBoundingClientRect() });

/** "Show as" by a link to a page (see the module comment). */
export function PageLinkLooks(): ReactNode {
  const [shown, setShown] = useState<ShownLink | undefined>();
  const picked = useSelection((state) => (state.ids.length === 1 && state.editing === null ? state.ids[0] : undefined));

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0;
    let over: HTMLElement | undefined;
    const showSoon = (ms: number, link: HTMLElement | undefined): void => {
      clearTimeout(timer);
      timer = window.setTimeout(() => setShown(link?.isConnected === true ? shownLink(link) : undefined), ms);
    };
    const onOver = (event: PointerEvent): void => {
      if (event.pointerType === 'touch' || !(event.target instanceof Element)) return;
      if (event.target.closest('.wb-looks') !== null) {
        over = undefined;
        clearTimeout(timer);
        return;
      }
      const link = event.buttons !== 0 ? undefined : (event.target.closest<HTMLElement>(SWITCHABLE) ?? undefined);
      if (link !== over || link === undefined) showSoon(link === undefined ? HIDE_AFTER_MS : SHOW_AFTER_MS, (over = link));
    };
    const onFocus = (event: FocusEvent): void => {
      if (event.target instanceof HTMLElement && event.target.matches(`${SWITCHABLE}:focus-visible`)) showSoon(0, event.target);
    };
    const onAway = (event: Event): void => {
      if (event.target instanceof Element && event.target.closest('.wb-looks') !== null) return;
      if (event instanceof KeyboardEvent && ['F6', 'Shift', 'Control', 'Meta'].includes(event.key)) return;
      over = undefined;
      clearTimeout(timer);
      setShown(undefined);
    };
    document.addEventListener('pointerover', onOver, { capture: true, signal });
    document.addEventListener('focusin', onFocus, { capture: true, signal });
    for (const type of ['pointerdown', 'wheel', 'keydown']) document.addEventListener(type, onAway, { capture: true, passive: true, signal });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (picked === undefined) return undefined;
    const check = (): void => {
      const links = document.querySelectorAll<HTMLElement>(`[data-wb-id="${CSS.escape(picked)}"] a[data-wb-page]`);
      const only = links.length === 1 ? links[0] : undefined;
      if (only !== undefined && only.matches(SWITCHABLE) && document.querySelector('[role="dialog"], [role="alertdialog"]') === null) setShown(shownLink(only));
    };
    const later = (): void => void requestAnimationFrame(check);
    check();
    document.addEventListener('pointerup', later, true);
    return () => {
      document.removeEventListener('pointerup', later, true);
      setShown(undefined);
    };
  }, [picked]);

  if (shown === undefined || !shown.link.isConnected || shown.link.dataset.wbPage === undefined) return null;
  const { link, box } = shown;
  const current: PageLinkLook = link.matches('.wb-page-card') ? 'card' : link.hasAttribute('data-wb-mention') ? 'mention' : 'link';
  const change = (next: PageLinkLook): void => {
    const item = link.closest<HTMLElement>('[data-wb-id]');
    const fromSwitch = document.activeElement?.closest('.wb-looks') != null;
    setShown(undefined);
    showPageLinkAs(link, next);
    if (fromSwitch && item !== null) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-wb-id="${CSS.escape(item.dataset.wbId ?? '')}"]`)?.focus({ preventScroll: true }));
  };
  const above = box.top > 110 && document.querySelector('[data-wb-bar="selection"]') === null;
  const itemBottom = picked === undefined ? undefined : link.closest('[data-wb-id]')?.getBoundingClientRect().bottom;
  const by = itemBottom !== undefined && itemBottom - box.bottom < HANDLE_ROOM ? new DOMRect(box.x, box.y, box.width, itemBottom + HANDLE_ROOM - box.y) : box;
  return (
    <Card aria-label={PAGE_MESSAGES.showAs} role="group" data-wb-chrome="" className="wb-looks" style={placeBy(by, 200, 40, above)}>
      <LookSwitch value={current} onChange={change} />
    </Card>
  );
}

/** Page suggestions and "Show as", for people who can edit a board with more than one page. */
export function PageLinkTools(): ReactNode {
  const several = useBoard((state) => boardPages(state.whole.content).length > 1);
  if (!several || !canEditBoard()) return null;
  return (
    <>
      <PageMentionPicker />
      <PageLinkLooks />
    </>
  );
}
