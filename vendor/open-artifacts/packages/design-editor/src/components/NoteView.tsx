/**
 * A canvas note in world coordinates: a title, a sticky, a shape, a drawn
 * path, an image or a link card. Double-click edits the text in place.
 *
 * Over the canvas engine a note is `bare`: its text only, laid out as it
 * would be on its body, which the engine draws (services/engine.ts).
 */

import { uiText } from '../i18n/locale.ts';
import { imageLook, NOTE_BORDER_WIDTH, noteOpacity, reactStyle, shapeLook, shapeRadius } from '../lib/note-look.ts';
import { NotePicture } from './NotePicture.tsx';
import { InlineLink, LinkCardFace } from './LinkCardFace.tsx';
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { CanvasNote } from '@openartifactsai/design-core';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { observeNoteSize } from '../services/engine.ts';
import { registerNoteEditor, reportNoteTyping } from '../services/note-typing.ts';
import { KEEP_TEXT_EDIT, focusInKeepChrome } from '../services/text-edit.ts';
import { shaftData, shaftFor } from '../lib/line-route.ts';
import { DEFAULT_STICKY, arrowHeads, penViewBox, noteStroke, inlineRuns, isPathNote, markdownBlocks, noteBounds, noteColor, noteFontSize, textLines } from '../lib/notes.ts';

/** Renders inline Markdown runs. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {inlineRuns(text).map((run, index) =>
        run.href ? (
          <a key={index} href={run.href} target="_blank" rel="noopener noreferrer" onPointerDown={event => event.stopPropagation()} className="pointer-events-auto underline">{run.text}</a>
        ) : run.code ? (
          <code key={index} className="rounded bg-black/10 px-1 font-mono text-[0.9em]">
            {run.text}
          </code>
        ) : (
          <span key={index} style={{ fontWeight: run.bold ? 700 : undefined, fontStyle: run.italic ? 'italic' : undefined }}>
            {run.text}
          </span>
        ),
      )}
    </>
  );
}

/** Sticky text with headings and lists. */
function Markdown({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-1">
      {markdownBlocks(text).map((block, index) =>
        block.kind === 'heading' ? (
          <div key={index} className="text-[1.15em] font-bold">
            <Inline text={block.text} />
          </div>
        ) : block.kind === 'item' ? (
          <div key={index} className="flex gap-1.5">
            <span>{block.marker}</span>
            <span>
              <Inline text={block.text} />
            </span>
          </div>
        ) : (
          <div key={index} className="min-h-[1em]">
            <Inline text={block.text} />
          </div>
        ),
      )}
    </div>
  );
}

/** Commits a note's text; an emptied sticky or title is removed. */
function commitText(id: string, text: string): void {
  const doc = useDocument.getState();
  const note = doc.canvas.notes[id];
  // Typing may already have moved on to another note.
  if (useView.getState().noteEdit === id) useView.getState().setNoteEdit(null);
  if (!note || note.text === text) {
    if (note && !text.trim() && (!note.kind || note.kind === 'sticky' || note.kind === 'title1')) removeNote(id);
    return;
  }
  if (!text.trim() && (!note.kind || note.kind === 'sticky' || note.kind === 'title1')) {
    removeNote(id);
    return;
  }
  doc.updateCanvas((canvas) => ({ ...canvas, notes: { ...canvas.notes, [id]: { ...canvas.notes[id]!, text } } }));
}

function removeNote(id: string): void {
  useDocument.getState().updateCanvas((canvas) => {
    const notes = { ...canvas.notes };
    delete notes[id];
    return { ...canvas, notes };
  });
}

/** The in-place text editor. */
function NoteEditor({ id, note, style }: { id: string; note: CanvasNote; style: CSSProperties }) {
  const [draft, setDraft] = useState(note.text ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(draft);
  latest.current = draft;
  /** The selection to make once a rewritten draft shows (a format from the typing strip). */
  const pending = useRef<{ start: number; end: number } | null>(null);
  const done = useRef(false);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    commitText(id, latest.current);
  };
  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    reportNoteTyping(id, area);
    return registerNoteEditor({
      id,
      area,
      replace: ({ text, start, end }) => {
        pending.current = { start, end };
        latest.current = text;
        setDraft(text);
      },
      commit,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useLayoutEffect(() => {
    const area = ref.current;
    const at = pending.current;
    if (!area || !at) return;
    pending.current = null;
    area.focus({ preventScroll: true });
    area.setSelectionRange(at.start, at.end);
    reportNoteTyping(id, area);
  }, [draft, id]);
  useEffect(() => {
    // Focus after the current pointer event: a note created on pointerdown
    // mounts during it, and the browser's own mousedown focus change would
    // blur it at once (and an empty sticky is removed on blur).
    const timer = setTimeout(() => {
      const area = ref.current;
      if (!area) return;
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight}px`;
  }, [draft]);
  return (
    <textarea
      ref={ref}
      aria-label={note.kind === 'title1' ? uiText('Edit title text') : !note.kind || note.kind === 'sticky' ? uiText('Edit note text') : undefined}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
        reportNoteTyping(id, event.target);
      }}
      onSelect={(event) => reportNoteTyping(id, event.currentTarget)}
      onBlur={(event) => {
        // Focus going to the typing strip or its popups keeps the typing going.
        const to = event.relatedTarget instanceof Element ? event.relatedTarget : null;
        if (to?.closest(`[${KEEP_TEXT_EDIT}]`) || focusInKeepChrome()) return;
        commit();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          commit();
        }
      }}
      className="pointer-events-auto block w-full resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
      style={style}
    />
  );
}

/** Arrow and line notes: an SVG over the bounds of their points. */
function PathNote({ note }: { note: CanvasNote }) {
  const bounds = noteBounds(note);
  const pad = 12;
  const { width, color, dash } = noteStroke(note);
  const stroke = noteColor(color, 'stroke', '#2b2b2b');
  const points = (note.points ?? []).map(([x, y]) => [x + note.x - bounds.x + pad, y + note.y - bounds.y + pad] as const);
  const shaft = shaftFor(note, points);
  const d = shaft ? shaftData(shaft) : points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
  if (note.kind === 'pen' && note.d && !points.length) {
    return <svg width={bounds.w} height={bounds.h} viewBox={`0 0 ${penViewBox(note.d).join(' ')}`} preserveAspectRatio="none" className="overflow-visible">
      <path d={note.d} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={dash?.join(' ')} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
    </svg>;
  }
  return (
    <svg
      width={bounds.w + pad * 2}
      height={bounds.h + pad * 2}
      className="pointer-events-none absolute overflow-visible"
      style={{ left: bounds.x - note.x - pad, top: bounds.y - note.y - pad }}
    >
      <path d={d} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={dash?.join(' ')} strokeLinecap="round" strokeLinejoin="round" />
      {arrowHeads(note, points).map((head, i) => <path key={i} d={head.d} fill={head.filled ? stroke : 'none'} stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />)}
      {/* A wide invisible stroke makes thin paths easy to grab. */}
      <path d={d} fill="none" stroke="transparent" strokeWidth={16} className="pointer-events-auto" />
    </svg>
  );
}

function SectionName({ id, name }: { id: string; name: string }) {
  const closed = useRef(false);
  function finish(value: string) {
    if (closed.current) return;
    closed.current = true;
    const label = value.trim();
    if (label && label !== name) useDocument.getState().updateCanvas(canvas => {
      const note = canvas.notes[id];
      if (!note || note.locked || note.kind !== 'section') return canvas;
      return { ...canvas, notes: { ...canvas.notes, [id]: { ...note, name: label } } };
    }, uiText('Section name'));
    if (useView.getState().noteEdit === id) useView.getState().setNoteEdit(null);
  }
  return (
    <input
      autoFocus aria-label={uiText("Section name")} defaultValue={name}
      className="w-56 max-w-full rounded border border-chrome-line bg-chrome px-1"
      onFocus={event => event.currentTarget.select()}
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onBlur={event => finish(event.currentTarget.value)}
      onKeyDown={event => {
        event.stopPropagation();
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Escape' || event.key === 'Enter') {
          event.preventDefault();
          finish(event.key === 'Escape' ? name : event.currentTarget.value);
        }
      }}
    />
  );
}

export interface NoteViewProps {
  id: string;
  note: CanvasNote;
  /**
   * Text only, over a body the canvas engine draws: no fill, border or
   * shadow, no pointer except on the editor and links, and the rendered
   * size reported (`observeNoteSize`). Paths and images have no text and
   * render nothing.
   */
  bare?: boolean;
}

/** One note. Hit testing reads `data-note` on the outer element. */
export const NoteView = memo(function NoteView({ id, note, bare = false }: NoteViewProps) {
  const editing = useView((s) => s.noteEdit === id);
  const cropping = useView((s) => s.noteCrop === id);
  const zoom = useView(s => note.kind === 'section' ? s.camera.zoom : 1);
  const outer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (bare && outer.current ? observeNoteSize(outer.current) : undefined), [bare]);
  const fontSize = noteFontSize(note.size, note.kind);
  const titleContent = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    const el = titleContent.current;
    if (!el || note.kind !== 'title1') return;
    const measure = () => setFit(Math.min(1, (note.maxW ?? 1200) / Math.max(1, el.offsetWidth), (note.maxH ?? Infinity) / Math.max(1, el.offsetHeight)));
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [note.kind, note.maxW, note.maxH, editing]);
  // A sticky whose words run past its height scrolls: it says so, and takes focus to be scrolled from the keyboard.
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const el = outer.current;
    const sticky = !note.kind || note.kind === 'sticky';
    setScrolls(Boolean(el && sticky && !editing && el.scrollHeight > el.clientHeight + 1));
  }, [note.text, note.w, note.h, note.size, note.kind, editing]);
  const textStyle: CSSProperties = {
    fontSize,
    lineHeight: 1.35,
    fontWeight: (note.bold ?? note.kind === 'title1') ? 700 : 400,
    fontStyle: note.italic ? 'italic' : undefined,
    // A text note's `color` is the ink of its words (a sticky's paper is its `fill`).
    color: !note.kind || note.kind === 'sticky' || note.kind === 'title1' ? noteColor(note.color, 'stroke', '#1d1d1b') : '#1d1d1b',
  };
  const position: CSSProperties = { left: note.x, top: note.y,
    ...(note.rotate || note.flipX || note.flipY ? { transform: `rotate(${note.rotate ?? 0}deg) scale(${note.flipX ? -1 : 1},${note.flipY ? -1 : 1})` } : {}) };

  if (note.kind === 'section') {
    const color = noteColor(note.color, 'stroke', 'var(--color-chrome-fg)');
    return (
      <div data-note={id} data-section={id} className="pointer-events-none absolute" style={{ ...position, width: note.w, height: note.h, zIndex: bare ? undefined : -1 }}>
        <div
          data-section-title={id}
          className="pointer-events-auto absolute bottom-full left-0 origin-bottom-left cursor-move select-none pb-1.5 text-sm font-medium"
          style={{ color: `color-mix(in srgb, ${color} 38%, var(--color-chrome-fg))`, maxWidth: Math.max(64, (note.w ?? 1200) * zoom), transform: `scale(${1 / zoom})` }}
        >
          {editing ? <SectionName id={id} name={note.name ?? ''} /> : <div className="truncate">{note.name || uiText('Section')}</div>}
        </div>
        {!bare && (
          <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
            <rect width="100%" height="100%" fill="none" stroke="transparent" strokeWidth={8} vectorEffect="non-scaling-stroke" pointerEvents="stroke" />
          </svg>
        )}
      </div>
    );
  }

  if (bare && isPathNote(note)) return null;

  if (isPathNote(note)) {
    return (
      <div data-note={id} className="absolute" style={{ ...position, ...(noteOpacity(note) !== undefined ? { opacity: noteOpacity(note) } : {}) }}>
        <PathNote note={note} />
      </div>
    );
  }

  if (note.kind === 'image') {
    // Over the GPU scene the picture is drawn here only when the scene cannot draw its look (note-look.ts);
    // while it is cropped, the crop overlay draws it.
    if ((bare && imageLook(note).engine) || cropping) return null;
    return (
      <div data-note={id} data-note-look="dom" className={cn('absolute', bare && 'pointer-events-none')} style={{ ...position, width: note.w ?? 320, height: note.h ?? 240 }}>
        <NotePicture id={id} note={note} />
      </div>
    );
  }

  if (note.kind === 'link') {
    return (
      <div
        ref={outer}
        data-note={id}
        className={cn('absolute flex items-center gap-5 rounded-lg border py-5 pr-6 pl-5', bare ? 'pointer-events-none border-transparent' : 'border-black/10 bg-white shadow-sm')}
        style={{ ...position, width: note.w ?? 640, height: note.h ?? 112 }}
      >
        {note.live ? <InlineLink note={note} /> : <LinkCardFace note={note} />}
      </div>
    );
  }

  if (note.kind === 'rect' || note.kind === 'oval') {
    const look = shapeLook(note);
    // Over the GPU scene the body is drawn here only when the scene cannot draw its look (note-look.ts).
    const drawn = !bare || look.engine === null;
    return (
      <div
        ref={outer}
        data-note={id}
        data-note-look={drawn ? 'dom' : undefined}
        className={cn('absolute flex items-center justify-center p-2 text-center', bare && 'pointer-events-none')}
        style={{
          ...position,
          width: note.w ?? 160,
          height: note.h ?? 100,
          ...(drawn ? reactStyle(look.dom) : { border: `${NOTE_BORDER_WIDTH}px solid transparent`, background: 'transparent', borderRadius: shapeRadius(note) }),
        }}
      >
        {editing ? <NoteEditor id={id} note={note} style={{ ...textStyle, textAlign: 'center' }} /> : <span style={textStyle}>{note.text}</span>}
      </div>
    );
  }

  if (note.kind === 'title1') {
    return (
      <div
        ref={outer}
        data-note={id}
        className={cn('absolute', bare && 'pointer-events-none')}
        style={{ ...position, maxWidth: note.maxW ?? 1200, minWidth: 40, width: editing ? note.maxW ?? 1200 : note.w ?? 'max-content' }}
      >
        {editing ? (
          <NoteEditor id={id} note={note} style={textStyle} />
        ) : (
          <div style={{ ...textStyle, height: fontSize * 1.35 * textLines(note.text) * fit }}>
            <span ref={titleContent} className="inline-block origin-top-left whitespace-pre" style={{ transform: `scale(${fit})` }}>{note.text || ' '}</span>
          </div>
        )}
      </div>
    );
  }

  // Sticky.
  return (
    <div
      ref={outer}
      data-note={id}
      data-sticky-scroll=""
      tabIndex={scrolls ? 0 : undefined}
      role={scrolls ? 'region' : undefined}
      aria-label={scrolls ? uiText('Note, scrolls') : undefined}
      className={cn('absolute rounded-sm p-3', !editing && 'touch-none', bare ? 'pointer-events-none' : 'shadow-[0_1px_2px_rgba(0,0,0,0.12),0_4px_12px_rgba(0,0,0,0.06)]')}
      style={{ ...position, width: note.w ?? 240, minHeight: note.h ?? 80, maxHeight: editing ? undefined : Math.max(note.h ?? 80, Math.round((note.w ?? 240) * 4 / 3)), overflowY: 'auto', background: bare ? undefined : noteColor(note.fill, 'sticky', DEFAULT_STICKY) }}
    >
      {editing ? <NoteEditor id={id} note={note} style={textStyle} /> : <div style={textStyle}><Markdown text={note.text ?? ''} /></div>}
    </div>
  );
});
