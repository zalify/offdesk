/**
 * The marks of the comment being written, drawn over the surface while comment mode is on: the kept marks, the one
 * being drawn, the selected one's handles, and the box a text label is typed in. `CommentCapture` draws it in its own
 * box; presses reach the tools through the capture. It tells the tools the layer's size (Enter places marks in the
 * middle of what shows).
 */

import { isComposingKey } from '@openartifactsai/ui';
import { useCallback, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { CommentsLayer } from '../collab/cds/layer.tsx';
import type { Camera } from '../collab/pins.ts';
import type { AnnotateController } from './controller.ts';
import { drawMarks, drawSelection, MARK_FONT } from './draw.ts';
import { clampText } from './geometry.ts';
import { MarksCanvas } from './MarksCanvas.tsx';
import { LINE_HEIGHT, markToScreen } from './model.ts';
import { annotateWord } from './words.ts';

/** The drawing layer of an editor's annotation tools. */
export function AnnotateLayer<A>({ annotate }: { annotate: AnnotateController<A> }): ReactNode {
  // The marks drawn change with the history.
  annotate.store((s) => s.history);
  const live = annotate.store((s) => s.live);
  const selected = annotate.store((s) => s.selected);
  const text = annotate.store((s) => s.text);
  const tool = annotate.store((s) => s.tool);
  /** The camera last drawn with: a moved one draws again. */
  const drawn = useRef<Camera | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const tell = (): void => annotate.setLayerSize(el.clientWidth, el.clientHeight);
    tell();
    const observer = new ResizeObserver(tell);
    observer.observe(el);
    return () => observer.disconnect();
  }, [annotate]);
  const shown = annotate.marks();
  const active = shown.length > 0 || live !== null || text !== null;
  return (
    <>
      <div ref={box} aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
      {active ? (
        <MarksCanvas
          stale={() => {
            const cam = annotate.camera();
            const last = drawn.current;
            return !last || last.x !== cam.x || last.y !== cam.y || last.zoom !== cam.zoom;
          }}
          draw={(ctx, measure) => {
            const cam = annotate.camera();
            drawn.current = cam;
            const marks = shown.filter((_, i) => text?.index !== i).map((mark) => markToScreen(mark, cam));
            if (live) marks.push(markToScreen(live, cam));
            drawMarks(ctx, marks);
            const mark = selected === null || text ? undefined : shown[selected];
            if (mark && tool === 'pick') drawSelection(ctx, markToScreen(mark, cam), measure);
          }}
          onMeasure={(measure) => annotate.setMeasure(measure)}
        />
      ) : null}
      {text ? <TextEditor annotate={annotate} /> : null}
    </>
  );
}

/**
 * Inserts a line break at the caret for Option/Alt+Enter, through the field's own edit command so it joins the
 * field's undo (a range replacement where the command is missing). Returns whether it did.
 */
export function insertLineBreak(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  const field = event.currentTarget;
  if (event.key !== 'Enter' || !event.altKey || event.shiftKey || event.metaKey || event.ctrlKey || event.defaultPrevented || field.readOnly) return false;
  event.preventDefault();
  const { scrollTop, scrollHeight } = field;
  const doc = field.ownerDocument;
  if (typeof doc.execCommand !== 'function' || !doc.execCommand('insertText', false, '\n')) {
    field.setRangeText('\n', field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  field.scrollTop = scrollTop + Math.max(0, field.scrollHeight - scrollHeight);
  return true;
}

/** The surface the tools' keys work on: the nearest focusable box that holds the layer a field is drawn in. */
function surfaceOf(field: HTMLElement): HTMLElement | null {
  const root = field.getRootNode();
  const host = root instanceof ShadowRoot ? (root.host as HTMLElement) : field;
  return host.parentElement?.closest<HTMLElement>('[tabindex]') ?? null;
}

/** The box a text label is typed in, where the label goes, in its size and colour. */
function TextEditor<A>({ annotate }: { annotate: AnnotateController<A> }): ReactNode {
  const edit = annotate.store((s) => s.text)!;
  const field = useRef<HTMLTextAreaElement>(null);
  const cam = annotate.camera();
  const size = edit.size * cam.zoom;
  const lines = Math.max(1, edit.text.split('\n').length);
  // The words and one em of room for the caret.
  const width = Math.ceil(annotate.measure(edit.text, size) + size);
  // The field stays on the surface while it grows (the label is kept there too when it is committed).
  const edges = annotate.bounds();
  const corner = clampText(edit, width / cam.zoom, lines * LINE_HEIGHT * edit.size, edges);
  const at = { x: corner.x * cam.zoom + cam.x, y: corner.y * cam.zoom + cam.y };
  // Focused as it attaches (the layer may attach it after this component's first effects), and for each label edited:
  // a new label's caret at the end, an existing label's words all selected, so typing replaces them.
  const index = edit.index;
  const attach = useCallback(
    (el: HTMLTextAreaElement | null) => {
      field.current = el;
      if (!el) return;
      el.focus({ preventScroll: true });
      if (index === null) el.setSelectionRange(el.value.length, el.value.length);
      else el.select();
    },
    [index],
  );
  /** Typing ended on purpose: the surface takes the keys back. */
  const done = (keep: boolean): void => {
    const el = field.current;
    annotate.finishText(keep, true);
    if (el) surfaceOf(el)?.focus({ preventScroll: true });
  };
  return (
    <CommentsLayer className="pointer-events-none absolute inset-0" mark="data-annotate-text">
      <textarea
        ref={attach}
        data-annotate-text-field=""
        aria-label={annotateWord('textLabel')}
        value={edit.text}
        rows={lines}
        spellCheck={false}
        onChange={(event) => annotate.setText(event.currentTarget.value)}
        // Leaving the field (the toolbar, another window) keeps the label; the tool stays.
        onBlur={() => annotate.finishText(true)}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) return;
          // Opened by Enter: the same Enter, held, types nothing into it.
          if (event.key === 'Enter' && event.repeat && edit.byKey && !edit.text) {
            event.preventDefault();
            return;
          }
          if (insertLineBreak(event)) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            done(false);
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            done(true);
          }
        }}
        style={{
          position: 'absolute',
          left: at.x,
          top: at.y,
          width,
          minWidth: `min(40px, calc(100% - ${at.x}px))`,
          maxWidth: `calc(100% - ${at.x}px)`,
          height: lines * LINE_HEIGHT * size,
          maxHeight: `max(${LINE_HEIGHT}em, calc(100% - ${at.y}px))`,
          padding: 0,
          margin: 0,
          border: 0,
          outline: '1px dashed #2370cd',
          outlineOffset: 3,
          borderRadius: 0,
          background: 'transparent',
          color: edit.color,
          caretColor: edit.color,
          font: `${size}px/${LINE_HEIGHT} ${MARK_FONT}`,
          resize: 'none',
          overflow: 'hidden',
          whiteSpace: 'pre',
          pointerEvents: 'auto',
          boxSizing: 'border-box',
        }}
      />
    </CommentsLayer>
  );
}
