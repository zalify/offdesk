import { uiText } from '../i18n/locale.ts';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { attributeValue, resolveElement } from '@openartifactsai/dc';
import { isComposingKey } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { useLiveCamera } from '../services/camera-frame.ts';
import { startPathEdit, usePathEdit } from '../services/path-edit.ts';
import { templateOf } from '../services/agent.ts';
import { liveElementOf } from '../services/capture.ts';
import { edit } from '../services/commands.ts';
import type { Selection } from '../lib/selection.ts';
import { lineElement } from '../lib/line-element.ts';
import { applyMatrix, inverseMove, type PathMatrix } from '../lib/path-points.ts';
import { gripPoint, moveGrip, noteBend, shaftData, type LineGrip, type Pair, type Shaft } from '../lib/line-route.ts';

interface Stroke {
  line: Shaft;
  matrix: PathMatrix;
  save: (next: Shaft) => void;
}

function selectedLine(selection: Selection): Stroke | null {
  const doc = useDocument.getState();
  if (selection.kind === 'objects' && !selection.boards.length && selection.notes.length === 1) {
    const id = selection.notes[0]!;
    const note = doc.canvas.notes[id];
    if (!note || note.locked || (note.kind !== 'line' && note.kind !== 'arrow') || note.points?.length !== 2 || note.rotate) return null;
    return {
      line: { from: note.points[0]!, to: note.points[1]!, bend: noteBend(note) },
      matrix: [1, 0, 0, 1, note.x, note.y],
      save: ({ from, to, bend }) => doc.updateCanvas(canvas => {
        if (canvas.notes[id] !== note || note.locked) return canvas;
        const { bendU, bendV, ...rest } = note;
        const points: [number, number][] = [[...from], [...to]];
        return { ...canvas, notes: { ...canvas.notes, [id]: { ...rest, points, ...bend } } };
      }, 'Line'),
    };
  }
  if (selection.kind !== 'elements' || selection.items.length !== 1) return null;
  const { board, items: [item] } = selection;
  const entry = doc.canvas.boards[board];
  const source = doc.boards[board]?.source;
  if (!item || !entry || entry.locked || !source) return null;
  const model = templateOf(source);
  const element = resolveElement(model, item.tid, item.path);
  const target = element && lineElement(model, element);
  if (!target || target.locked) return null;
  const live = liveElementOf(board, { ...target.target, instance: item.instance }, { descend: false, svg: false });
  if (!live || !('getScreenCTM' in live) || typeof live.getScreenCTM !== 'function') return null;
  const keys = target.shape.tag === 'path' ? ['d'] : ['x1', 'x2', 'y1', 'y2'];
  if (keys.some(key => live.getAttribute(key) !== (attributeValue(target.shape, key) ?? null))) return null;
  const m = (live as SVGGraphicsElement).getScreenCTM();
  if (!m) return null;
  return {
    line: target.line,
    matrix: [m.a, m.b, m.c, m.d, m.e + entry.x, m.f + entry.y],
    save: next => {
      if (useDocument.getState().boards[board]?.source === source) edit(board, target.change(next));
    },
  };
}

const names = { from: uiText('Move line start'), bend: uiText('Move curve'), to: uiText('Move line end') };
const arrow: Record<string, Pair> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

/** Preview the stroke in its own coordinates, then write exactly one change when the pointer is released. */
export function LineHandles() {
  const selection = useView(s => s.selection);
  const available = useView(s => s.mode === 'canvas' && s.tool === 'select' && !s.spacePan && !s.playing && !s.textEdit && !s.crop);
  useView(s => s.layoutTick);
  useDocument(s => s.revision);
  const readOnly = useDocument(s => s.readOnly);
  const editingPath = usePathEdit(s => !!s.edit);
  const visible = available && !readOnly && !editingPath;
  const stroke = visible ? selectedLine(selection) : null;
  const camera = useLiveCamera(!!stroke);
  const drag = useRef<{ pointerId: number; grip: LineGrip; x: number; y: number; original: Stroke; selection: typeof selection } | null>(null);
  const [preview, setPreview] = useState<Shaft | null>(null);
  const cancel = () => {
    drag.current = null;
    setPreview(null);
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (!drag.current || event.key !== 'Escape' || isComposingKey(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    if (!visible || selection.kind !== 'objects' && selection.kind !== 'elements') return;
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      cancel();
    };
  }, [selection, visible]);
  const back = stroke && inverseMove(stroke.matrix);
  if (!stroke || !back) return null;
  const { matrix, line } = stroke;
  const active = drag.current?.selection === selection && preview ? preview : line;
  const start = (event: ReactPointerEvent<HTMLButtonElement>, grip: LineGrip) => {
    if (event.button !== 0 || drag.current) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, grip, x: event.clientX, y: event.clientY, original: stroke, selection };
  };
  const move = (event: ReactPointerEvent, finish: boolean) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId || d.selection !== selection) return;
    event.stopPropagation();
    const [x, y] = gripPoint(d.original.line, d.grip);
    const [dx, dy] = back((event.clientX - d.x) / camera.zoom, (event.clientY - d.y) / camera.zoom);
    const next = moveGrip(d.original.line, d.grip, [x + dx, y + dy], event.shiftKey);
    if (!finish) return setPreview(next);
    cancel();
    if (dx || dy) d.original.save(next);
  };
  const grips: LineGrip[] = ['from', 'to'];
  const a = applyMatrix(matrix, ...line.from), b = applyMatrix(matrix, ...line.to);
  if (line.bend || Math.hypot(b.x - a.x, b.y - a.y) * camera.zoom > 42) grips.push('bend');
  return <>
    {active !== line && <svg className="absolute inset-0 size-full" aria-hidden>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.zoom}) matrix(${matrix.join(' ')})`}>
        <path d={shaftData(active)} fill="none" stroke="#257de0" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </g>
    </svg>}
    {grips.map(grip => {
      const point = gripPoint(active, grip);
      const { x, y } = applyMatrix(matrix, ...point);
      return <button key={grip} type="button" aria-label={names[grip]} data-line-handle={grip}
        className="pointer-events-auto absolute flex size-5 -translate-1/2 touch-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-accent"
        style={{ left: camera.x + x * camera.zoom, top: camera.y + y * camera.zoom, cursor: 'move' }}
        onPointerDown={e => start(e, grip)} onPointerMove={e => move(e, false)} onPointerUp={e => move(e, true)}
        onLostPointerCapture={e => { if (drag.current?.pointerId === e.pointerId) cancel(); }}
        onDoubleClick={event => {
          event.stopPropagation();
          if (grip === 'bend' && line.bend) stroke.save({ ...line, bend: null });
          else if (selection.kind === 'elements' && selection.items[0]) startPathEdit(selection.board, selection.items[0]);
        }}
        onKeyDown={event => {
          if (event.metaKey || event.ctrlKey || event.altKey || isComposingKey(event.nativeEvent)) return;
          const step = arrow[event.key];
          if (!step) return;
          event.preventDefault();
          event.stopPropagation();
          const factor = event.shiftKey ? 10 : 1;
          const [dx, dy] = back(step[0] * factor, step[1] * factor);
          stroke.save(moveGrip(line, grip, [point[0] + dx, point[1] + dy]));
        }}>
        <span className={grip === 'bend' ? 'size-2.5 rotate-45 rounded-[2px] border border-white bg-accent' : 'size-2.5 rounded-full border-2 border-accent bg-white'} />
      </button>;
    })}
  </>;
}
