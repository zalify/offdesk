/**
 * Rendering Markdown files, and editing them in place: the rendered text
 * saves as you type and can also be edited as source. Links open project files or web pages.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Bold, Check, ChevronDown, Code, Heading1, Heading2, Heading3, Italic, Link, List, ListChecks, ListOrdered, Pencil, Quote, Strikethrough, Unlink, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Button, IconButton, Menu, MenuItem, blurredWithWindow, cn, isComposingKey, shortcutLetter, toast } from '@openartifactsai/ui';
import { CommandHistory } from '../lib/command-history.ts';
import { formattedPaste, pasteText, plainPaste, trimBlockSelection } from '../lib/markdown-clipboard.ts';
import { tablesAsRows } from '../lib/pasted-tables.ts';
import { BlockShortcuts, paragraphStyles, styleAt, styleSelection, type CurrentStyle, type ParagraphStyle } from '../lib/paragraph-style.ts';
import { dropCopiedNumbers, markdownOf } from '../lib/markdown-dom.ts';
import { parseMarkdown, type Block, type Inline } from '../lib/markdown.ts';
import { resolveProjectLink } from '../lib/color.ts';
import { MOD, announce, getToolbarKeyTarget, isApplePlatform } from '@openartifactsai/editor-kit';
import { LinkDrafts, linkDraftKey, type LinkFieldEnd } from '../lib/link-drafts.ts';
import { OutsideWrites } from '../lib/outside-writes.ts';
import { FORMAT_KEYS, applyBlock, applyInline, continueOnEnter, indentList, type BlockFormat, type InlineFormat, type TextEdit } from '../lib/markdown-edit.ts';
import { isWebLink, normalizeTypedLink } from '../lib/link-card.ts';
import { useStillPicture } from '@openartifactsai/editor-kit/react';
import { useComments } from '../services/comments.ts';
import { useView } from '../state/view.ts';
import { LinkCard, linkTarget } from './LinkCard.tsx';

const TOOLS: ({ kind: 'inline'; format: InlineFormat; label: string; icon: ReactNode; key?: string } | { kind: 'block'; format: BlockFormat; label: string; icon: ReactNode } | { kind: 'gap' })[] = [
  { kind: 'inline', format: 'bold', label: uiText('Bold'), icon: <Bold className="size-3.5" />, key: 'B' },
  { kind: 'inline', format: 'italic', label: uiText('Italic'), icon: <Italic className="size-3.5" />, key: 'I' },
  { kind: 'inline', format: 'strike', label: uiText('Strikethrough'), icon: <Strikethrough className="size-3.5" /> },
  { kind: 'inline', format: 'code', label: uiText('Code'), icon: <Code className="size-3.5" />, key: 'E' },
  { kind: 'inline', format: 'link', label: uiText('Link'), icon: <Link className="size-3.5" />, key: 'K' },
  { kind: 'gap' },
  { kind: 'block', format: 'h1', label: uiText('Heading 1'), icon: <Heading1 className="size-3.5" /> },
  { kind: 'block', format: 'h2', label: uiText('Heading 2'), icon: <Heading2 className="size-3.5" /> },
  { kind: 'block', format: 'h3', label: uiText('Heading 3'), icon: <Heading3 className="size-3.5" /> },
  { kind: 'gap' },
  { kind: 'block', format: 'bullet', label: uiText('Bulleted list'), icon: <List className="size-3.5" /> },
  { kind: 'block', format: 'number', label: uiText('Numbered list'), icon: <ListOrdered className="size-3.5" /> },
  { kind: 'block', format: 'task', label: uiText('Checklist'), icon: <ListChecks className="size-3.5" /> },
  { kind: 'block', format: 'quote', label: uiText('Quote'), icon: <Quote className="size-3.5" /> },
];

function ReadingImage({ source, url, alt }: { source: string; url: string; alt: string }) {
  const src = useStillPicture(url, /\.svg(?:[?#]|$)/i.test(url), { poster: true });
  return <img data-target={source} src={src ?? url} alt={alt} className="my-2 inline-block max-h-64 max-w-full rounded" />;
}

function InlineView({ runs, from }: { runs: readonly Inline[]; from: string }): ReactNode {
  return runs.map((run, index) => {
    switch (run.kind) {
      case 'text':
        return run.text.includes('\n')
          ? run.text.split('\n').map((line, i) => <Fragment key={i}>{i > 0 && <br />}{line}</Fragment>)
          : run.text;
      case 'strong':
        return (
          <strong key={index} className="font-semibold text-fg">
            <InlineView runs={run.children} from={from} />
          </strong>
        );
      case 'strike':
        return <del key={index}><InlineView runs={run.children} from={from} /></del>;
      case 'em':
        return (
          <em key={index}>
            <InlineView runs={run.children} from={from} />
          </em>
        );
      case 'code':
        return (
          <code key={index} className="rounded bg-surface-2 px-1 py-px font-mono text-[0.88em] text-fg">
            {run.text}
          </code>
        );
      case 'link': {
        const href = isWebLink(run.href) ? run.href : resolveProjectLink(run.href, from);
        const label = <InlineView runs={run.children} from={from} />;
        return href ? <a key={index} data-target={run.href} href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline">{label}</a> : <span key={index}>{label}</span>;
      }
      case 'image': {
        const src = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(run.src) ? run.src : resolveProjectLink(run.src, from);
        return src ? (
          <ReadingImage key={index} source={run.src} url={src} alt={run.alt} />
        ) : (
          <span key={index} title={run.src} className="rounded border border-dashed border-line px-1 text-fg-subtle">
            {run.alt || 'image'}
          </span>
        );
      }
    }
  });
}

const HEADING = ['text-[26px] font-semibold tracking-tight', 'text-[20px] font-semibold', 'text-[16px] font-semibold', 'text-[14px] font-semibold', 'text-[13px] font-semibold', 'text-[12px] font-semibold uppercase tracking-wide'];

function BlockView({ block, from }: { block: Block; from: string }): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = `h${Math.min(block.level + 1, 6)}` as 'h2';
      return (
        <Tag dir="auto" data-level={block.level} className={cn('mt-6 mb-2 text-fg first:mt-0', HEADING[block.level - 1])}>
          <InlineView runs={block.children} from={from} />
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p dir="auto" className="my-2 leading-relaxed">
          <InlineView runs={block.children} from={from} />
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag start={block.ordered ? block.start : undefined} className={cn('my-2 flex flex-col gap-1 pl-5', block.ordered ? 'list-decimal' : 'list-disc')}>
          {block.items.map((item, index) => (
            <li dir="auto" key={index} value={block.ordered ? item.value : undefined} className={cn("leading-relaxed", item.checked !== undefined && "list-none")}>
              {item.checked !== undefined && <input type="checkbox" checked={item.checked} disabled className="mr-1.5" />}
              <InlineView runs={item.children} from={from} />
              {item.sub ? <BlockView block={item.sub} from={from} /> : null}
            </li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote className="my-3 border-l-2 border-line-strong pl-3 text-fg-muted">
          {block.blocks.map((inner, index) => (
            <BlockView key={index} block={inner} from={from} />
          ))}
        </blockquote>
      );
    case 'code':
      return <pre data-lang={block.lang} className="my-3 overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-[12px] leading-relaxed text-fg">{block.text}</pre>;
    case 'table':
      return (
        <div className="my-3 overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                {block.head.map((cell, index) => (
                  <th dir="auto" key={index} className="border-b border-line-strong px-2 py-1.5 text-left font-semibold text-fg" style={{ textAlign: block.align[index] ?? undefined }}>
                    <InlineView runs={cell} from={from} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, index) => (
                    <td dir="auto" key={index} className="border-b border-line px-2 py-1.5 align-top" style={{ textAlign: block.align[index] ?? undefined }}>
                      <InlineView runs={cell} from={from} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rule':
      return <hr className="my-6 border-line" />;
  }
}

/** Renders Markdown read from the file at `from` (relative images resolve from there). */
export function MarkdownView({ source, from, className }: { source: string; from: string; className?: string }) {
  return (
    <div className={cn('text-[14px] text-fg-muted', className)}>
      {parseMarkdown(source).map((block, index) => (
        <BlockView key={index} block={block} from={from} />
      ))}
    </div>
  );
}

export interface EditableMarkdownProps {
  source: string;
  from: string;
  readOnly: boolean;
  onCommit(text: string): void;
  /** Shown when the source is empty. */
  placeholder?: string;
  className?: string;
}

/** Keep untouched blocks byte-for-byte when editing the rendered text. */
/**
 * A link change the card made, as the change that undoes it: put an address
 * back, put a removed link back around its text, or take a put-back link out.
 */
type LinkEdit =
  | { kind: 'address'; anchor: HTMLAnchorElement; target: string | null; href: string | null }
  | { kind: 'removed'; anchor: HTMLAnchorElement; contents: Node[] }
  | { kind: 'restored'; anchor: HTMLAnchorElement };

/** What a Markdown file is called in a message: `README` for a README, otherwise its file name. */
/** Where focus goes when Escape ends editing: the card the editor is in, else its section. */
function landingOf(editor: HTMLElement): HTMLElement | null {
  return editor.closest<HTMLElement>('[data-card-landing], [data-system-section]');
}

/** Ends editing and puts focus on the card or section, not the page. */
function leaveEditor(editor: HTMLElement): void {
  const landing = landingOf(editor);
  editor.blur();
  landing?.focus({ preventScroll: true });
}

/** After the source editor unmounts, focus the card or section it was in. */
function landAfterEditing(editor: HTMLElement): void {
  const landing = landingOf(editor);
  requestAnimationFrame(() => {
    if (landing?.isConnected && (document.activeElement === document.body || document.activeElement === null)) landing.focus({ preventScroll: true });
  });
}

function fileLabel(path: string): string {
  const name = path.split('/').pop() ?? path;
  return /^readme\.md$/i.test(name) ? 'README' : name;
}

/** Both editing modes must account for file changes made while a field stays open. */
function useOutsideWrites(source: string, from: string, focused: boolean) {
  const writes = useRef<OutsideWrites | null>(null);
  writes.current ??= new OutsideWrites(source);
  useEffect(() => writes.current!.seen(source, focused), [source, focused]);
  const merge = (typed: string): string => {
    const { text, clashed } = writes.current!.save(typed);
    if (clashed) toast.add({ title: uiFormat`${fileLabel(from)} also changed outside the page on the lines you are editing. Your text is kept; the other version is in History.`, type: 'warning' });
    return text;
  };
  return { writes, merge };
}

function RichMarkdown({ source, from, onCommit, placeholder }: EditableMarkdownProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [link, setLink] = useState<HTMLAnchorElement | null>(null);
  /** What the selection in the text holds: words to link, and whether it is in code. */
  const keyboardLink = useRef(false);
  const styleRange = useRef<Range | null>(null);
  const styleOpen = useRef(false);
  const [style, setStyle] = useState<CurrentStyle>('Body');
  const composing = useRef(false);
  const [selected, setSelected] = useState({ words: false, inCode: false });
  const commenting = useComments((s) => s.on);
  const [revision, setRevision] = useState(0);
  const base = useRef(source);
  const original = useRef(new Map<Node, { html: string; source: string }>());
  const leading = useRef('');
  const { writes, merge } = useOutsideWrites(source, from, focused);
  const shown = focused ? base.current : source;
  const { content, starts } = useMemo(() => {
    const starts: number[] = [];
    const blocks = parseMarkdown(shown, starts);
    return { starts, content: blocks.map((block, i) => <div key={i}><BlockView block={block} from={from} /></div>) };
  }, [from, shown]);
  const save = () => {
    if (!box.current) return;
    const parts = Array.from(box.current.childNodes, (node) => {
      const before = original.current.get(node);
      if (node instanceof HTMLElement && before?.html === node.innerHTML) return before.source;
      const suffix = before?.source.match(/\s*$/)?.[0] ?? '\n\n';
      return markdownOf(node).trimEnd() + suffix;
    });
    onCommit(merge(leading.current + parts.join('')));
  };

  // The link card follows the caret while the text is being edited.
  useEffect(() => {
    if (!focused) {
      setLink(null);
      return;
    }
    const follow = () => {
      if (styleOpen.current) return;
      if (wrapper.current?.querySelector('[data-link-card], [data-link-field]')?.contains(document.activeElement)) return;
      const selection = document.getSelection();
      const node = selection?.anchorNode ?? null;
      const element = node instanceof Element ? node : node?.parentElement;
      const anchor = element?.closest('a');
      const current = anchor && box.current?.contains(anchor) ? anchor : null;
      setLink(current);
      if (current && keyboardLink.current && !commenting) {
        const address = linkTarget(current);
        const short = address.length > 80 ? Array.from(address).slice(0, 79).join('') + '\u2026' : address;
        announce(uiFormat`Link, ${short}. ${isApplePlatform() ? 'Option+Return' : 'Alt+Enter'} opens it, ${MOD}K edits it`);
      }
      keyboardLink.current = false;
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const inside = range !== null && box.current?.contains(range.commonAncestorContainer) === true;
      if (inside) {
        styleRange.current = range.cloneRange();
        const end = range.endContainer;
        const startStyle = styleAt(element ?? null);
        const endStyle = styleAt(end instanceof Element ? end : end.parentElement);
        setStyle(startStyle === endStyle ? startStyle : 'Text style');
      }
      setSelected({ words: inside && !range.collapsed && range.toString().trim() !== '', inCode: inside && Boolean(element?.closest('code')) });
    };
    follow();
    document.addEventListener('selectionchange', follow);
    return () => document.removeEventListener('selectionchange', follow);
  }, [focused, commenting]);

  /** Selects a whole link, or what it says, for an editing command. */
  const selectLink = (anchor: HTMLAnchorElement, contents: boolean): void => {
    box.current?.focus();
    const range = document.createRange();
    if (contents) range.selectNodeContents(anchor);
    else range.selectNode(anchor);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };
  const returnToLink = (anchor: HTMLAnchorElement): void => {
    if (!anchor.isConnected) return box.current?.focus();
    selectLink(anchor, true);
    document.getSelection()?.collapseToEnd();
  };
  const history = useRef(new CommandHistory<LinkEdit>());
  const blocks = useRef(new BlockShortcuts());
  const [, setLinkRevision] = useState(0);
  const setAddress = (anchor: HTMLAnchorElement, target: string | null, href: string | null): void => {
    if (target === null) delete anchor.dataset.target;
    else anchor.dataset.target = target;
    if (href === null) anchor.removeAttribute('href');
    else anchor.setAttribute('href', href);
    setLinkRevision((current) => current + 1);
    save();
  };
  const addressOf = (anchor: HTMLAnchorElement): LinkEdit => ({ kind: 'address', anchor, target: anchor.dataset.target ?? null, href: anchor.getAttribute('href') });
  /** Takes the link out, keeping its text; returns the change that puts it back. */
  const dropLink = (anchor: HTMLAnchorElement): LinkEdit => {
    const contents = [...anchor.childNodes];
    anchor.replaceWith(...contents);
    const last = contents.at(-1);
    box.current?.focus();
    if (last) document.getSelection()?.setPosition(last, last.nodeType === Node.TEXT_NODE ? (last.textContent ?? '').length : last.childNodes.length);
    setLink(null);
    save();
    return { kind: 'removed', anchor, contents };
  };
  /** Makes a recorded change; returns the change that undoes it, or `null` when the text moved on and it no longer fits. */
  const applyLinkEdit = (edit: LinkEdit | null): LinkEdit | null => {
    if (edit?.kind === 'address') {
      if (!edit.anchor.isConnected) return null;
      const back = addressOf(edit.anchor);
      setAddress(edit.anchor, edit.target, edit.href);
      return back;
    }
    if (edit?.kind === 'restored') return edit.anchor.isConnected ? dropLink(edit.anchor) : null;
    const [first] = edit?.kind === 'removed' ? edit.contents : [];
    const parent = first?.parentNode;
    if (edit?.kind !== 'removed' || !first?.isConnected || !parent || edit.contents.some((node) => node.parentNode !== parent)) return null;
    parent.insertBefore(edit.anchor, first);
    edit.anchor.append(...edit.contents);
    save();
    returnToLink(edit.anchor);
    return { kind: 'restored', anchor: edit.anchor };
  };
  const recordLinkEdit = (inverse: LinkEdit): void => history.current.record(inverse);
  const editLink = (anchor: HTMLAnchorElement, target: string): boolean => {
    const resolved = isWebLink(target) ? target : resolveProjectLink(target, from);
    if (!resolved) return false;
    // The address field's typing sits on the browser's undo stack after the text's own edits,
    // so the change is undone here rather than by the browser.
    recordLinkEdit(addressOf(anchor));
    setAddress(anchor, target, resolved);
    returnToLink(anchor);
    return true;
  };
  const removeLink = (anchor: HTMLAnchorElement): void => recordLinkEdit(dropLink(anchor));

  // Adding a link to the selected words: a field in the strip. An address typed and left behind (focus moved away
  // before Enter) is kept for those words; closing the field on purpose forgets it.
  const drafts = useRef(new LinkDrafts());
  const [field, setField] = useState<{ value: string; kept?: string; invalid: boolean } | null>(null);
  const fieldAt = useRef<{ range: Range; key: string | null; typed: string | null } | null>(null);
  const selectRange = (range: Range): void => {
    box.current?.focus();
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };
  const openLinkField = (): void => {
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    if (!range || !box.current?.contains(range.commonAncestorContainer)) return;
    const before = document.createRange();
    before.setStart(box.current, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const key = linkDraftKey(before.toString(), range.toString());
    const kept = drafts.current.get(key);
    fieldAt.current = { range, key, typed: kept ?? null };
    setField({ value: kept ?? '', kept, invalid: false });
  };
  const closeLinkField = (end: LinkFieldEnd, refocus: boolean): void => {
    const at = fieldAt.current;
    if (!at) return;
    fieldAt.current = null;
    setField(null);
    const message = drafts.current.close(end, at.key, at.typed, box.current?.isConnected === true);
    if (end === 'cancelled' && at.typed === null) announce(uiText('Address field closed. The address was not saved'));
    else if (message) announce(message);
    if (refocus) selectRange(at.range);
  };
  const saveLinkField = (): void => {
    const at = fieldAt.current;
    const editor = box.current;
    if (!at || !field || !editor) return;
    const target = normalizeTypedLink(field.value);
    const href = target === null ? null : isWebLink(target) ? target : resolveProjectLink(target, from);
    if (target === null || !href) return setField({ ...field, invalid: true });
    // Settled first: moving the focus back to the text blurs the field, which would otherwise keep the address.
    closeLinkField('saved', false);
    selectRange(at.range);
    const earlier = new Set(editor.querySelectorAll('a'));
    document.execCommand('createLink', false, href);
    for (const anchor of editor.querySelectorAll('a')) if (!earlier.has(anchor)) anchor.dataset.target = target;
    save();
  };
  const applyStyle = (next: ParagraphStyle): void => {
    const saved = styleRange.current;
    if (!saved || !box.current) return;
    styleSelection(box.current, saved, next);
    setStyle(next);
    save();
  };

  const endEditing = (event: FocusEvent<HTMLDivElement>) => {
    // The shortcut sheet borrows focus; closing it returns to the text, still being edited.
    if (styleOpen.current || blurredWithWindow(event.target) || useView.getState().shortcuts) return;
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    finishEditing();
  };
  const finishEditing = () => {
    if (!focused) return;
    writes.current!.reset(source);
    history.current.clear();
    blocks.current = new BlockShortcuts();
    setFocused(false);
    setRevision((current) => current + 1);
  };

  // The sheet hands focus back once it has closed; landing anywhere but this text ends the editing it held open.
  const finishLater = useRef(finishEditing);
  finishLater.current = finishEditing;
  useEffect(() => useView.subscribe((now, before) => {
    if (!before.shortcuts || now.shortcuts) return;
    const settle = (): void => {
      document.removeEventListener('focusin', settle);
      clearTimeout(fallback);
      if (!wrapper.current?.contains(document.activeElement)) finishLater.current();
    };
    document.addEventListener('focusin', settle);
    const fallback = setTimeout(settle, 1000);
  }), []);

  return <div ref={wrapper} onBlur={endEditing}
    onKeyDown={(event) => {
      if (event.defaultPrevented || isComposingKey(event.nativeEvent) || commenting) return;
      const command = isApplePlatform() ? event.metaKey : event.ctrlKey;
      if (command && !event.altKey && !event.shiftKey && shortcutLetter(event.nativeEvent) === 'k') {
        if (field || (!link && (!selected.words || selected.inCode))) return;
        event.preventDefault();
        if (event.repeat) return;
        if (link) wrapper.current?.querySelector<HTMLButtonElement>('[data-link-card] [data-edit-address]')?.click();
        else openLinkField();
      }
    }}>
    {focused && <div className="ds-format-bar pointer-events-none sticky top-12 z-10 flex h-0 items-end">
    <div role="toolbar" onKeyDownCapture={(event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isComposingKey(event.nativeEvent)) return;
      const tools = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
      const next = getToolbarKeyTarget(event.key, tools.indexOf(document.activeElement!), tools.length);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      (tools[next] as HTMLButtonElement).focus();
    }} aria-label={uiText('Format selection')} className="pointer-events-auto mb-1 flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-line bg-surface p-1 shadow-sm">
      {field ? <div data-link-field className="flex min-w-0 items-center gap-1"
        onBlur={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          if (!blurredWithWindow(event.target)) closeLinkField('left', false);
        }}>
        <input autoFocus value={field.value} placeholder={uiText('Paste a link, then Enter')} aria-label={uiText('Link URL')} aria-invalid={field.invalid} spellCheck={false}
          className={cn('h-7 w-56 min-w-0 rounded-md border border-line bg-surface px-2 text-xs text-fg outline-none placeholder:text-fg-subtle', field.invalid && 'text-danger')}
          onFocus={(event) => {
            if (field.kept !== undefined && event.currentTarget.value === field.kept) event.currentTarget.select();
          }}
          onChange={(event) => {
            const value = event.target.value;
            if (fieldAt.current) fieldAt.current.typed = value.trim() ? value : null;
            setField({ ...field, value, invalid: false });
          }}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              saveLinkField();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closeLinkField('cancelled', true);
            }
          }} />
        <IconButton size="sm" label={uiText('Cancel')} icon={<X className="size-3.5" />} onMouseDown={(event) => event.preventDefault()} onClick={() => closeLinkField('cancelled', true)} />
        {field.invalid ? <span role="alert" className="text-xs text-danger">{uiText('Not a link address')}</span> : null}
      </div> : <>
        <Menu
          modal={false}
          finalFocus={box}
          onOpenChange={(open) => { styleOpen.current = open; }}
          trigger={
            <button
              type="button"
              aria-label={uiText('Text style')}
              disabled={!paragraphStyles.some((entry) => entry === style)}
              title={uiText(style)}
              onMouseDown={(event) => event.preventDefault()}
              className="flex h-7 w-28 min-w-16 items-center gap-1 rounded-control px-2 text-xs hover:bg-hover disabled:text-fg-subtle"
            >
              <span className="min-w-0 flex-1 truncate text-left">{uiText(style)}</span>
              <ChevronDown className="size-3 shrink-0" />
            </button>
          }
        >
          {paragraphStyles.map((entry) => (
            <MenuItem key={entry} data={{ 'data-book-style': entry }} current={style === entry} onSelect={() => applyStyle(entry)}>
              <span className={cn('break-words', entry === 'Heading 1' && 'text-base font-semibold', entry === 'Heading 2' && 'font-semibold',
                entry === 'Quote' && 'border-l-2 border-line-strong pl-2 italic')}>{uiText(entry)}</span>
            </MenuItem>
          ))}
        </Menu>
        {([[uiText('Bold'), 'bold', Bold], [uiText('Italic'), 'italic', Italic], [uiText('Strikethrough'), 'strikeThrough', Strikethrough],
          [uiText('Bulleted list'), 'insertUnorderedList', List], [uiText('Numbered list'), 'insertOrderedList', ListOrdered]] as const).map(([label, command, Icon]) =>
          <IconButton size="sm" key={command} label={label} icon={<Icon className="size-3.5" />}
            onMouseDown={(event) => event.preventDefault()} onClick={() => document.execCommand(command)} />)}
        {link
          ? <IconButton size="sm" label={uiText('Remove link')} icon={<Unlink className="size-3.5" />} onMouseDown={(event) => event.preventDefault()} onClick={() => removeLink(link)} />
          : <IconButton size="sm" label={selected.inCode ? uiText('Code can\u2019t carry a link') : uiText('Link')} icon={<Link className="size-3.5" />} disabled={!selected.words || selected.inCode}
            onMouseDown={(event) => event.preventDefault()} onClick={openLinkField} />}
      </>}
    </div>
    </div>}
    <div key={revision} ref={box} role="textbox" aria-label={from} aria-multiline contentEditable suppressContentEditableWarning
      data-placeholder={placeholder} className="flow-root min-h-6 text-[14px] text-fg-muted outline-none empty:before:text-fg-subtle empty:before:content-[attr(data-placeholder)]"
      onFocus={() => {
        if (focused || !box.current) return;
        base.current = source;
        writes.current!.reset(source);
        const lines = source.split(/\r?\n/);
        const newline = source.includes('\r\n') ? '\r\n' : '\n';
        const slice = (start: number, end: number) => {
          if (start >= end) return '';
          return lines.slice(start, end).join(newline) + (end < lines.length ? newline : '');
        };
        leading.current = slice(0, starts[0] ?? lines.length);
        original.current.clear();
        Array.from(box.current.children).forEach((node, i) => {
          original.current.set(node, { html: node.innerHTML, source: slice(starts[i]!, starts[i + 1] ?? lines.length) });
        });
        setFocused(true);
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; save(); }}
      onInput={(event) => {
        if (blocks.current.busy || composing.current) return;
        history.current.clear();
        dropCopiedNumbers(event.currentTarget);
        if (!commenting) blocks.current.format(event.currentTarget, event.nativeEvent as InputEvent);
        save();
      }}
      onPaste={(event) => {
        event.preventDefault();
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
        const html = tablesAsRows(text, event.clipboardData.getData('text/html'));
        const range = document.getSelection();
        const node = range?.anchorNode;
        const inCode = Boolean((node instanceof Element ? node : node?.parentElement)?.closest('pre,code'));
        if (text) trimBlockSelection(event.currentTarget);
        const insert = pasteText(event.currentTarget, text, inCode);
        const cell = (node instanceof Element ? node : node?.parentElement)?.closest('td,th,li,blockquote');
        const literal = plainPaste(insert, html, inCode) || (cell && insert.includes('\n'));
        const rich = literal ? null : formattedPaste(insert, html, (path) => resolveProjectLink(path, from));
        // One browser command for the complete paste, including the last line break.
        if (rich && document.execCommand('insertHTML', false, rich)) return;
        if (!insert) return;
        document.execCommand('insertText', false, insert);
      }}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        keyboardLink.current = /^(Arrow\w+|Home|End|PageUp|PageDown)$/.test(event.key);
        // While the shortcut sheet is up, Escape is the sheet's, even before focus has moved into it.
        if (event.key === 'Escape' && useView.getState().shortcuts) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (link && !commenting) {
            setLink(null);
            announce(uiText('Link details closed. Still editing text. Escape again when done'));
          } else leaveEditor(event.currentTarget);
          return;
        }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          event.currentTarget.blur();
          return;
        }
        if (link?.href && event.key === 'Enter' && event.altKey && !event.shiftKey && !commenting) {
          event.preventDefault();
          if (!event.repeat) window.open(link.href, '_blank', 'noopener,noreferrer');
          return;
        }
        const command = isApplePlatform() ? event.metaKey : event.ctrlKey;
        const key = shortcutLetter(event.nativeEvent);
        if (command && event.shiftKey && !event.altKey && !commenting) {
          const digit = event.code || `Digit${key}`;
          if (digit === 'Digit7' || digit === 'Digit8') {
            event.preventDefault();
            if (!event.repeat) document.execCommand(digit === 'Digit7' ? 'insertOrderedList' : 'insertUnorderedList');
            return;
          }
        }
        if (command && !event.altKey && (key === 'z' || (key === 'y' && !isApplePlatform()))) {
          event.preventDefault();
          const redo = key === 'y' || event.shiftKey;
          if (!history.current.step(redo, applyLinkEdit) && blocks.current.step(redo)) save();
          return;
        }
        if (event.key === 'Tab' && !event.shiftKey && link && !commenting) {
          const first = wrapper.current?.querySelector<HTMLElement>('[data-link-card] button');
          if (first) {
            event.preventDefault();
            first.focus();
          }
        }
      }}
      onClick={(event) => {
        if (event.detail >= 3) trimBlockSelection(event.currentTarget);
        if (!(event.metaKey || event.ctrlKey)) return;
        const anchor = event.target instanceof Element ? event.target.closest('a') : null;
        if (!anchor?.href) return;
        event.preventDefault();
        window.open(anchor.href, '_blank', 'noopener,noreferrer');
      }}>
      {content}
    </div>
    {link && focused && !commenting ? <LinkCard key={linkTarget(link) + link.getAttribute('href')} link={link} onEdit={(target) => editLink(link, target)} onRemove={() => removeLink(link)} onReturn={() => returnToLink(link)} /> : null}
  </div>;
}

/** A Markdown file that turns into its source for editing. */
export function EditableMarkdown({ source, from, readOnly, onCommit, placeholder = uiText('Nothing written yet.'), className }: EditableMarkdownProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(source);
  const opened = useRef(source);
  const { merge } = useOutsideWrites(source, from, editing);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) setDraft(source);
  }, [source, editing]);

  useEffect(() => {
    const element = area.current;
    if (!editing || !element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [draft, editing]);

  const start = (): void => {
    if (readOnly) return;
    opened.current = source;
    setDraft(source);
    setEditing(true);
    requestAnimationFrame(() => area.current?.focus());
  };
  const commit = (close = true): void => {
    if (close) setEditing(false);
    if (draft === opened.current) return;
    opened.current = draft;
    const next = merge(draft);
    if (next !== source) onCommit(next);
  };
  /** Applies an edit to the textarea: new text, then the selection once React rendered it. */
  const apply = (edit: TextEdit | null): boolean => {
    const element = area.current;
    if (!edit || !element) return false;
    setDraft(edit.text);
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(edit.start, edit.end);
    });
    return true;
  };
  const selection = (): TextEdit => {
    const element = area.current!;
    return { text: element.value, start: element.selectionStart, end: element.selectionEnd };
  };

  if (editing) {
    return (
      <div className={cn('flex flex-col gap-2', className)}>
        <div role="toolbar" aria-label={uiText('Formatting')} className="flex flex-wrap items-center gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5">
          {TOOLS.map((tool, index) =>
            tool.kind === 'gap' ? (
              <span key={index} className="mx-1 h-4 w-px bg-line" />
            ) : (
              <IconButton
                key={tool.format}
                size="sm"
                label={tool.label}
                shortcut={tool.kind === 'inline' && tool.key ? `${MOD}${tool.key}` : undefined}
                icon={tool.icon}
                // Keep the textarea focused (and its selection) while clicking.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => apply(tool.kind === 'inline' ? applyInline(selection(), tool.format) : applyBlock(selection(), tool.format))}
              />
            ),
          )}
        </div>
        <textarea
          ref={area}
          dir="auto"
          aria-label={from}
          value={draft}
          spellCheck
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => { if (!blurredWithWindow(event.currentTarget)) commit(); }}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if ((event.metaKey || event.ctrlKey) && !event.altKey && shortcutLetter(event) === 's') {
              commit(false);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setDraft(source);
              setEditing(false);
              landAfterEditing(event.currentTarget);
            } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              commit();
            } else if ((event.metaKey || event.ctrlKey) && !event.altKey && FORMAT_KEYS[event.key.toLowerCase()]) {
              event.preventDefault();
              apply(applyInline(selection(), FORMAT_KEYS[event.key.toLowerCase()]!));
            } else if (event.key === 'Enter' && !event.shiftKey) {
              if (apply(continueOnEnter(selection()))) event.preventDefault();
            } else if (event.key === 'Tab') {
              if (apply(indentList(selection(), event.shiftKey))) event.preventDefault();
            }
          }}
          className="min-h-32 w-full resize-none rounded-lg border border-accent bg-surface p-3 font-mono text-[13px] leading-relaxed text-fg outline-none"
        />
        <div className="flex items-center justify-end gap-2 text-[11px] text-fg-subtle">
          <span>Markdown {'\xb7'} {MOD}{uiText('Enter to finish \xb7 Esc to cancel')}</span>
          <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} onMouseDown={(event) => event.preventDefault()} onClick={() => commit()}>
            {uiText('Done')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('group relative', className)}>
      {!readOnly ? <RichMarkdown source={source} from={from} readOnly={false} onCommit={onCommit} placeholder={placeholder} /> : source.trim() ? <MarkdownView source={source} from={from} /> : <p className="text-[14px] italic text-fg-subtle">{placeholder}</p>}
      {readOnly ? null : (
        <div className="absolute -top-1 right-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <IconButton size="sm" label={uiText('Edit Markdown source')} icon={<Pencil className="size-3.5" />} onClick={start} />
        </div>
      )}
    </div>
  );
}
