/**
 * Speaker notes of a slide: plain text (≤ 4,000 characters), edited under
 * the slide on stage and in the presenter views. Notes are never shown on
 * the slide; everyone who can open the deck can read them. Typing coalesces
 * into one undo step per pause, like other text edits.
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Bold, Italic, List, ListOrdered } from 'lucide-react';
import { LIMITS, parseNoteLines, setNotes, slideTitle } from '@openartifactsai/slides-core';
import { isComposingKey, toast } from '@openartifactsai/ui';
import { notesCutWords, notesFieldName } from '../lib/notes-size.ts';
import { useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { changeSlide, editableEntry } from '../services/commands.ts';
import { useFind } from '../services/find.ts';

/** Mirrors the wrapping of the auto-growing field while the search input has focus. */
function NoteHighlights({ id, text, className }: { id: string; text: string; className?: string }): ReactNode {
  const matches = useFind((s) => s.matches);
  const active = useFind((s) => s.matches[s.index]);
  const current = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  const hits = matches.filter((match) => match.slideId === id && !match.path.length);
  if (!hits.length) return null;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const hit of hits) {
    parts.push(text.slice(last, hit.start));
    parts.push(
      <mark key={hit.start} ref={hit === active ? current : null} style={{ color: 'transparent', background: hit === active ? 'rgb(249 115 22 / .56)' : 'rgb(250 204 21 / .4)' }}>
        {text.slice(hit.start, hit.end)}
      </mark>,
    );
    last = hit.end;
  }
  return (
    <div aria-hidden="true" className={className} style={{ position: 'absolute', inset: 0, color: 'transparent', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', pointerEvents: 'none' }}>
      {parts}{text.slice(last)}
    </div>
  );
}

/** Renders formatted speaker notes (bold, italic, nested lists) from `<aside>` text. */
export function RichNotesView({ notes, className }: { notes: string; className?: string }): ReactNode {
  const lines = parseNoteLines(notes);
  if (!notes.trim()) {
    return (
      <p className={className ?? 'px-4 py-2 text-[13px] leading-relaxed text-fg-subtle'}>
        {uiText('No speaker notes on this slide.')}
      </p>
    );
  }
  return (
    <div data-rich-notes="" className={className ?? 'h-full w-full overflow-y-auto px-4 py-2 text-[13px] leading-relaxed text-fg'}>
      {lines.map((line, i) => {
        const content = line.runs.map((run, j) => {
          let el: ReactNode = run.text;
          if (run.italic) el = <em>{el}</em>;
          if (run.bold) el = <strong>{el}</strong>;
          return <span key={j}>{el}</span>;
        });
        if (line.list) {
          return (
            <div key={i} className="flex items-baseline gap-1.5" style={{ paddingLeft: `${line.level * 16}px` }}>
              <span className="shrink-0 select-none text-fg-muted">{line.mark}</span>
              <span className="min-w-0 flex-1">{content.length ? content : '\u00a0'}</span>
            </div>
          );
        }
        return (
          <p key={i} className="m-0 min-h-[1.2em]">
            {content.length ? content : '\u00a0'}
          </p>
        );
      })}
    </div>
  );
}

/** Props of {@link NotesEditor}. */
export interface NotesEditorProps {
  slideId: string;
  className?: string;
  autoFocus?: boolean;
  /** Grow with the text instead of filling the parent's height. */
  autoGrow?: boolean;
  /** The field's name; by default "Speaker notes for slide n: title". */
  label?: string;
}

/** The notes editor of one slide. */
export function NotesEditor({ slideId, className, autoFocus, autoGrow = false, label }: NotesEditorProps): ReactNode {
  const notes = useDeck((s) => s.slides[slideId]?.slide.notes ?? '');
  const name = useDeck((s) => {
    const slide = s.slides[slideId]?.slide;
    return label ?? notesFieldName(s.index.order.indexOf(slideId), slide ? slideTitle(slide) : undefined);
  });
  // Said once per toast: a held key past the limit does not stack them.
  const told = useRef(false);
  const editable = useDeck((s) => !s.readOnly) && editableEntry(slideId) !== null;
  // A local draft keeps the caret steady while saves and remote merges land.
  const [draft, setDraft] = useState(notes);
  const composing = useRef(false);
  const ended = useRef(-Infinity);
  const session = useRef(0);
  function save(typed: string): void {
    let text = typed.slice(0, LIMITS.notes);
    if (typed.length > text.length) {
      if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
      if (!told.current) {
        told.current = true;
        toast.add({ title: notesCutWords(LIMITS.notes), onClose: () => void (told.current = false) });
      }
    }
    setDraft(text);
    changeSlide(slideId, uiText('Edit notes'), (slide) => (slide.notes === text ? null : setNotes(slide, text)), { coalesce: `notes:${slideId}:${session.current}` });
  }
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!composing.current) setDraft(notes);
  }, [notes]);

  // Auto-grow: the height follows the text (and the width it wraps at).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!autoGrow || !el) return;
    const fit = (): void => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [autoGrow, draft]);

  const findOpen = useView((s) => s.findOpen);
  const [focused, setFocused] = useState(false);
  const hasFormatting = /(\*\*[^*]+\*\*|\*[^*]+\*|<b>|<i>|^\s*(?:[-\u2022*]|\d{1,3}\.) )/m.test(draft);

  const input = (
    <textarea
      ref={ref}
      data-speaker-notes=""
      rows={autoGrow ? 1 : undefined}
      aria-label={name}
      autoFocus={autoFocus}
      readOnly={!editable}
      value={draft}
      placeholder={editable ? uiText('Speaker notes. Never shown on the slide.') : uiText('No speaker notes on this slide.')}
      className={className ?? 'h-full w-full resize-none bg-transparent px-4 py-2 text-[13px] leading-relaxed text-fg outline-none placeholder:text-fg-subtle'}
      onFocus={() => {
        setFocused(true);
        session.current = performance.now();
      }}
      onBlur={(event) => {
        setFocused(false);
        if (composing.current) save(event.currentTarget.value);
        composing.current = false;
        setDraft(useDeck.getState().slides[slideId]?.slide.notes ?? '');
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={(event) => {
        if (!composing.current) return;
        composing.current = false;
        ended.current = performance.now();
        save(event.currentTarget.value);
      }}
      onChange={(event) => {
        if (composing.current || (event.nativeEvent as InputEvent).isComposing) setDraft(event.target.value);
        else save(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (composing.current || isComposingKey(event.nativeEvent) || performance.now() - ended.current < 50) return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
  const wrapSelection = (marker: '**' | '*'): void => {
    const el = ref.current;
    if (!el || !editable) return;
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? start;
    const selected = draft.slice(start, end);
    const wrapped = `${marker}${selected}${marker}`;
    const next = draft.slice(0, start) + wrapped + draft.slice(end);
    save(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + marker.length, end + marker.length);
    });
  };

  const toggleLinePrefix = (kind: 'bullet' | 'number'): void => {
    const el = ref.current;
    if (!el || !editable) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    const lineStart = draft.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const lineEndIdx = draft.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? draft.length : lineEndIdx;
    const lines = draft.slice(lineStart, lineEnd).split('\n');
    const transformed = lines.map((line, i) => {
      const stripped = line.replace(/^( *)(?:[-\u2022*]|\d{1,3}\.) /, '$1');
      if (kind === 'bullet') {
        return /^ *[-\u2022*] /.test(line) ? stripped : `- ${stripped}`;
      }
      return /^ *\d{1,3}\. /.test(line) ? stripped : `${i + 1}. ${stripped}`;
    });
    const next = draft.slice(0, lineStart) + transformed.join('\n') + draft.slice(lineEnd);
    save(next);
    requestAnimationFrame(() => el.focus());
  };

  const toolbar = editable ? (
    <div
      role="toolbar"
      aria-label={uiText('Speaker notes formatting')}
      className="flex items-center gap-0.5 px-3 pt-1 text-fg-muted"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        aria-label={uiText('Bold')}
        title={uiText('Bold')}
        onClick={() => wrapSelection('**')}
        className="flex size-6 items-center justify-center rounded hover:bg-chrome-hover hover:text-fg"
      >
        <Bold className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={uiText('Italic')}
        title={uiText('Italic')}
        onClick={() => wrapSelection('*')}
        className="flex size-6 items-center justify-center rounded hover:bg-chrome-hover hover:text-fg"
      >
        <Italic className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={uiText('Bulleted list')}
        title={uiText('Bulleted list')}
        onClick={() => toggleLinePrefix('bullet')}
        className="flex size-6 items-center justify-center rounded hover:bg-chrome-hover hover:text-fg"
      >
        <List className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={uiText('Numbered list')}
        title={uiText('Numbered list')}
        onClick={() => toggleLinePrefix('number')}
        className="flex size-6 items-center justify-center rounded hover:bg-chrome-hover hover:text-fg"
      >
        <ListOrdered className="size-3.5" />
      </button>
    </div>
  ) : null;

  const formattedOverlay =
    hasFormatting && !focused && !findOpen ? (
      <div
        onClick={() => {
          if (editable) ref.current?.focus();
        }}
        className={editable ? 'absolute inset-0 z-10 cursor-text bg-surface' : 'absolute inset-0 z-10 bg-surface'}
      >
        <RichNotesView notes={draft} className={className ?? 'h-full w-full overflow-y-auto px-4 py-2 text-[13px] leading-relaxed text-fg'} />
      </div>
    ) : null;

  if (!autoGrow) {
    return (
      <div className="flex h-full flex-col">
        {toolbar}
        <div className="relative min-h-0 flex-1">
          {input}
          {formattedOverlay}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      {toolbar}
      <div className="relative">
        <NoteHighlights id={slideId} text={draft} className={className} />
        {input}
        {formattedOverlay}
      </div>
    </div>
  );
}
