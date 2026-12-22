/**
 * The annotation tools of one editor's comment mode: the tool in hand, its colour and width, the marks of the comment
 * being written and their history, the press being drawn, the selected mark, the text being typed, and posting a
 * comment with its marks and picture. A zustand store and the actions on it; no DOM but the picture.
 *
 * Created by `createComments` when the adapter has an `annotate` surface ({@link AnnotateSurface}), and reached as
 * `comments.annotate`. The views (`AnnotateToolbar`, the layer `CommentCapture` draws, the composer, the cards)
 * drive it; an editor only gives the surface and places the toolbar.
 *
 * Presses arrive in the layer's pixels (the box `CommentCapture` fills); marks are kept in the surface's space.
 */

import type { CommentThread } from '@openartifactsai/runtime';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { announce } from '../announce.ts';
import { isApplePlatform } from '../keys.ts';
import type { CommentsController, MessageOptions } from '../collab/comments.ts';
import type { Camera } from '../collab/pins.ts';
import {
  clampMove,
  clampStep,
  clampText,
  degenerate,
  dragHandle,
  DRAG_MIN,
  DRAG_MIN_TOUCH,
  draggedShape,
  GESTURE_MIN,
  GESTURE_MIN_TOUCH,
  handleAt,
  handleCursor,
  keepsShape,
  keyResize,
  markAt,
  moveMark,
  type Handle,
  type Pt,
} from './geometry.ts';
import {
  aspectMatches,
  boxToScreen,
  commitMarks,
  EMPTY_HISTORY,
  keptFreehand,
  markBounds,
  marksBounds,
  markToScreen,
  nextStepNumber,
  redoMarks,
  replaceMarks,
  roughMeasure,
  roundMark,
  sameSpace,
  scaleMarks,
  stepSize,
  TEXT_SIZE,
  textBox,
  unionBox,
  undoMarks,
  type MarkHistory,
  type MeasureText,
} from './model.ts';
import { composePicture, PICTURE_TIMEOUT_MS, pictureBox, pictureScale, withTimeout } from './picture.ts';
import type { AnnotateShape, AnnotateSurface, AnnotateToolName } from './surface.ts';
import { readFreehand, touchTargets } from './touch.ts';
import {
  ANNOTATE_COLORS,
  ANNOTATE_LIMITS,
  ANNOTATE_WIDTHS,
  type AnnotateTool,
  type AnnotationBox,
  type AnnotationMark,
  type AnnotationSpace,
  type CommentAnnotation,
  type CommentAnnotationInput,
  type TextMark,
} from './types.ts';
import { PEN_CURSOR } from './cursors.ts';
import { annotateWord, marksWords } from './words.ts';

/** How near (screen px) a line's end must be to a thing it names. */
const END_REACH = 12;
/** A pen keeps a point at least this far (screen px) from the last. */
const PEN_SPACING = 1.5;
/** Points a stroke may gather before it is thinned. */
const PEN_MOST_POINTS = 6000;

/** A text label being typed: a new one (`index` null) or an existing one, in the space. */
export interface TextEdit {
  index: number | null;
  x: number;
  y: number;
  size: number;
  color: string;
  text: string;
  /** Opened from the keyboard (Enter with the text tool): a held Enter does not type into it. */
  byKey?: boolean;
}

/** Taking the picture of a comment being posted. */
export type PictureState = { status: 'idle' } | { status: 'busy' } | { status: 'failed'; error: string };

export interface AnnotateState {
  /** The tool in hand: `pick` places comments and selects marks; the rest draw. */
  tool: AnnotateToolName;
  /** The shape menu's last pick (Rectangle at first). */
  shape: AnnotateShape;
  color: string;
  /** Stroke width in screen pixels at drawing time. */
  width: number;
  /** The marks of the comment being written. */
  history: MarkHistory;
  /** The space those marks are in (`null`: none drawn yet). */
  space: AnnotationSpace | null;
  /** The selected mark (index into the marks), with the pick tool. */
  selected: number | null;
  /** A mark being drawn (space units), before it is kept. */
  live: AnnotationMark | null;
  /** A press is drawing or dragging: the toolbar fades. */
  gesture: boolean;
  /** A text label being typed. */
  text: TextEdit | null;
  /** The question before unposted marks or words are dropped is open. */
  confirm: boolean;
  picture: PictureState;
  /** A thread whose posted marks show because its pin is hovered. */
  shown: string | null;
  /**
   * Counts "Write comment" presses: the composer takes focus each time, also when it is already open (pressed again
   * after more marks), so typed keys go to its field and not to the toolbar.
   */
  compose: number;
}

/** Where a press is: in the layer's pixels, with the keys held and the pointer that made it. */
export interface AnnotatePress extends Pt {
  shift?: boolean;
  /** A finger (larger reach and thresholds). Default: `pointerType` is `touch`. */
  coarse?: boolean;
  /**
   * The pointer's id. A press belongs to the pointer that began it: presses, moves and releases of other pointers (a
   * second finger) are ignored until it ends. Without ids every event is the press's own.
   */
  pointerId?: number;
  /** `mouse`, `pen` or `touch`. */
  pointerType?: string;
  /** `false` for a pointer that is not the primary one (a second finger): the stamp ignores it. */
  primary?: boolean;
}

/** A key in comment mode, as an editor's key handler reads it. */
export interface AnnotateKey {
  key: string;
  code?: string | undefined;
  /** ⌘ on Apple platforms, Ctrl elsewhere. */
  meta: boolean;
  shift: boolean;
  alt: boolean;
  /** Held down: the arrows keep acting on one undo step, and Enter adds nothing more. */
  repeat?: boolean;
}

/** What a posted annotation shows where it is now. */
export type PostedView =
  /** Its marks, scaled to where the anchor is now (layer px). */
  | { kind: 'marks'; marks: AnnotationMark[]; messageId: string; annotation: CommentAnnotation }
  /** The place changed too much (or is gone): the picture taken when it was posted. */
  | { kind: 'picture'; messageId: string; annotation: CommentAnnotation }
  /** Drawn in another space than the one showing (another slide): nothing here. */
  | { kind: 'elsewhere'; messageId: string; annotation: CommentAnnotation };

/** One editor's annotation tools. `A` is its anchor type. */
export interface AnnotateController<A> {
  readonly store: UseBoundStore<StoreApi<AnnotateState>>;
  readonly surface: AnnotateSurface<A>;
  /** The tools can be used now: the viewer may comment and the surface has a space showing. */
  ready(): boolean;
  /** The marks of the comment being written, when they are in the space showing (else none). */
  marks(): readonly AnnotationMark[];
  /** Marks wait to be posted (in any space). */
  pending(): boolean;
  /** The surface's camera now. */
  camera(): Camera;
  /** Where marks may go (space units), or null when the space has no edges. */
  bounds(): AnnotationBox | null;
  /** How text is measured (a canvas once the layer has one). */
  setMeasure(measure: MeasureText): void;
  measure: MeasureText;
  /** The layer's size (px), told by the layer as it changes: Enter places marks in the middle of what shows. */
  setLayerSize(width: number, height: number): void;
  /**
   * Whether a letter stays the editor's own in comment mode ({@link AnnotateSurface.reservedKeys}): no tool takes it,
   * and the toolbar passes it on.
   */
  reserved(key: string, code?: string): boolean;

  setTool(tool: AnnotateToolName | AnnotateTool): void;
  setColor(color: string): void;
  setWidth(width: number): void;

  /** A press on the layer; resolves whether the tools took it (else it places a comment as before). */
  pointerDown(press: AnnotatePress): boolean;
  pointerMove(press: AnnotatePress): void;
  pointerUp(press: AnnotatePress): void;
  /**
   * Without a press (Esc): the press is dropped, and what it drew or moved goes back. With one (the pointer was
   * cancelled, or lost its capture): a stroke or a shape is kept as a release would keep it, and only a move or a
   * resize goes back. Resolves whether there was a press.
   */
  cancel(press?: AnnotatePress): boolean;
  /** A double click with the pick tool: edits the text label under it. */
  doubleClick(press: AnnotatePress): boolean;
  /** What the pointer would do over a point (the layer's cursor), or `null` for the comment cursor. */
  cursorAt(press: AnnotatePress): string | null;
  /** A key in comment mode (tools, undo, the selection, Enter); returns whether it was taken. */
  key(press: AnnotateKey): boolean;
  /** Escape: drops a press, then the selection; returns whether it did something. */
  escape(): boolean;

  /** Back one step (refused while a press draws or drags). */
  undo(): void;
  redo(): void;
  /** Removes every mark (one undo step). */
  clear(): void;
  deleteSelected(): void;

  /** The text label being typed changed. */
  setText(text: string): void;
  /**
   * Ends typing a label. `keep`: an empty new label is dropped and an emptied one removed; `false` drops the change.
   * `done` (⌘/Ctrl+Enter, Escape, a click elsewhere with the text tool): the pick tool is taken up, with the label
   * selected (the original one after Escape on an existing label). Without it (the field lost focus) the tool stays.
   */
  finishText(keep: boolean, done?: boolean): void;
  /** A label is being typed whose words differ from what is kept: it counts as an unposted mark. */
  labelPending(): boolean;

  /** Opens the composer for the marks: on the element it began on, else on the marks' own anchor. */
  writeComment(): void;
  /** Hides the composer and goes back to marking (the composer's "Add marks"). */
  keepMarking(): void;
  /** Ends comment mode, asking first when marks or the composer's words are not posted. */
  requestClose(): void;
  /** The new comment's composer holds words not posted (open, or hidden while marking). */
  unsentWords(): boolean;
  /** "Keep editing": closes the question. */
  keepEditing(): void;
  /** "Discard": drops the marks and the words written with them, and ends comment mode. */
  discard(): void;

  /** Posts a comment with the marks (the composer's send); resolves whether it was saved. */
  post(anchor: A, text: string, options?: MessageOptions): Promise<boolean>;
  /** After a picture that could not be taken: tries again, or posts without it. */
  retry(): Promise<boolean>;
  postWithoutPicture(): Promise<boolean>;

  /** The annotated message of a thread (its first), if any. */
  annotationOf(thread: CommentThread): { messageId: string; annotation: CommentAnnotation } | null;
  /** How a thread's annotation shows now. */
  view(thread: CommentThread): PostedView | null;
  /** A pin is hovered (`null`: left). */
  setShown(id: string | null): void;
}

/** The tool a Shell `comments_mode` asks for, as a toolbar tool. */
const SHAPES: readonly AnnotateShape[] = ['line', 'arrow', 'rect', 'ellipse', 'step'];
const isShape = (tool: string): tool is AnnotateShape => (SHAPES as readonly string[]).includes(tool);
/** The tool letters (V, P, R, O, A, L, T). */
export const TOOL_KEYS: Readonly<Record<string, AnnotateToolName>> = { v: 'pick', p: 'pen', r: 'rect', o: 'ellipse', a: 'arrow', l: 'line', t: 'text' };
/** Enter adds a shape over the middle quarter of what shows: from 37.5% to 62.5% across and down. */
const ENTER_FROM = 0.375;
const ENTER_TO = 0.625;

/** The letter a key names: its place on a Latin keyboard when it has one, else the character. */
const letterOf = (press: { key: string; code?: string | undefined }): string => (press.code?.startsWith('Key') ? press.code.slice(3).toLowerCase() : press.key.toLowerCase());

/** Two marks are the same mark (a drag that came back where it began changed nothing). */
const sameMark = (a: AnnotationMark | undefined, b: AnnotationMark | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Marks a pointer or a key can select: all but freehand strokes. */
const selectable = (mark: AnnotationMark): boolean => mark.kind !== 'freehand';

/** Creates the tools for a comments controller and its surface. */
export function createAnnotate<A>(comments: CommentsController<A>, surface: AnnotateSurface<A>): AnnotateController<A> {
  const store = create<AnnotateState>()(() => ({
    tool: 'pick',
    shape: 'rect',
    color: ANNOTATE_COLORS[0],
    width: ANNOTATE_WIDTHS[1],
    history: EMPTY_HISTORY,
    space: null,
    selected: null,
    live: null,
    gesture: false,
    text: null,
    confirm: false,
    picture: { status: 'idle' },
    shown: null,
    compose: 0,
  }));
  let measure: MeasureText = roughMeasure;
  /** The layer's size (px), as the layer last told it. */
  let layer = { width: 0, height: 0 };
  /** The element a comment was begun on, kept while marking (the composer's "Add marks"). */
  let base: A | null = null;
  /** A post waiting on a picture that could not be taken. */
  let waiting: { anchor: A; text: string; options: MessageOptions | undefined; input: CommentAnnotationInput } | null = null;
  /** The marks after the last arrow key: a held key's repeats act on that step instead of adding one each. */
  let lastNudge: readonly AnnotationMark[] | null = null;

  /**
   * The press in progress, held by one pointer (`null`: events without ids). `last` is where it was last seen (layer
   * px): a cancelled pointer's stroke ends there.
   */
  type Drag =
    | { kind: 'draw'; pointerId: number | null; start: Pt; last: Pt; points: Pt[]; moved: boolean; coarse: boolean }
    | { kind: 'shape'; pointerId: number | null; start: Pt; last: Pt; moved: boolean; coarse: boolean }
    | { kind: 'move'; pointerId: number | null; start: Pt; last: Pt; index: number; before: MarkHistory; mark: AnnotationMark; moved: boolean; coarse: boolean }
    | { kind: 'handle'; pointerId: number | null; start: Pt; last: Pt; index: number; before: MarkHistory; mark: AnnotationMark; handle: Handle; moved: boolean; coarse: boolean };
  let drag: Drag | null = null;

  const camera = (): Camera => {
    const cam = surface.camera();
    return cam.zoom > 0 ? cam : { ...cam, zoom: 1 };
  };
  const toSpace = (p: Pt, cam = camera()): Pt => ({ x: (p.x - cam.x) / cam.zoom, y: (p.y - cam.y) / cam.zoom });
  const space = (): AnnotationSpace | null => surface.space();
  /** Whether a thread is still on the spot its marks were drawn on (`drawnOn`, the anchor kept with them). */
  const onDrawnSpot = (thread: CommentThread, drawnOn: string): boolean =>
    thread.anchor === drawnOn || comments.adapter.serialize(comments.adapter.parse(drawnOn)) === comments.adapter.serialize(comments.anchorOf(thread));
  const bounds = (): AnnotationBox | null => {
    if (surface.bounds) return surface.bounds();
    const s = space();
    return s && s.width && s.height ? { x: 0, y: 0, w: s.width, h: s.height } : null;
  };
  /** Marks drawn in `a` belong where the surface is in `b` (the surface's own test, else the same kind, unit and place). */
  const same = (a: AnnotationSpace | null | undefined, b: AnnotationSpace | null | undefined): boolean => (a && b && surface.sameSpace ? surface.sameSpace(a, b) : sameSpace(a, b));
  /** The draft's marks are in the space showing (or there are none). */
  const here = (state = store.getState()): boolean => state.space === null || state.history.present.length === 0 || same(state.space, space());
  const present = (): readonly AnnotationMark[] => store.getState().history.present;
  const ready = (): boolean => comments.canComment() && comments.store.getState().available && space() !== null;
  const coarseOf = (press: AnnotatePress): boolean => press.coarse ?? press.pointerType === 'touch';
  /** Another pointer than the one holding the press. */
  const foreign = (press: AnnotatePress, d: Drag): boolean => press.pointerId !== undefined && d.pointerId !== null && press.pointerId !== d.pointerId;

  /** A new step in the history, in the space showing. */
  const commit = (next: readonly AnnotationMark[], also: Partial<AnnotateState> = {}): void => {
    const state = store.getState();
    store.setState({ history: commitMarks(state.history, next), space: next.length ? space() : state.space, ...also });
  };

  const screenMarks = (cam = camera()): AnnotationMark[] => present().map((mark) => markToScreen(mark, cam));

  /**
   * What shows of the space (space units): the layer (or the part of it the surface says shows) through the camera,
   * cut to the bounds when they cross.
   */
  const visibleBox = (): AnnotationBox | null => {
    const edges = bounds();
    const told = surface.shownLayer?.() ?? null;
    const shown = told && told.w > 0 && told.h > 0 ? told : { x: 0, y: 0, w: layer.width, h: layer.height };
    if (shown.w <= 0 || shown.h <= 0) return edges;
    const cam = camera();
    const view = { x: (shown.x - cam.x) / cam.zoom, y: (shown.y - cam.y) / cam.zoom, w: shown.w / cam.zoom, h: shown.h / cam.zoom };
    if (!edges) return view;
    const x = Math.max(view.x, edges.x);
    const y = Math.max(view.y, edges.y);
    const w = Math.min(view.x + view.w, edges.x + edges.w) - x;
    const h = Math.min(view.y + view.h, edges.y + edges.h) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : edges;
  };

  /** Tells the surface whether drawing is under way (a mark tool in hand, or marks waiting). */
  let drawing = false;
  const syncDrawing = (): void => {
    const state = store.getState();
    const on = comments.store.getState().on && (state.tool !== 'pick' || state.history.present.length > 0);
    if (on === drawing) return;
    drawing = on;
    surface.drawing?.(on);
  };
  store.subscribe(syncDrawing);
  comments.store.subscribe((next, prev) => {
    if (next.on === prev.on) return;
    // Out of comment mode: the press and the tool go; the marks wait for the mode to come back.
    if (!next.on) {
      controller.cancel();
      if (store.getState().text) controller.finishText(true);
      store.setState({ tool: 'pick', selected: null, confirm: false, shown: null });
      // Marks still waiting (the mode was ended without the question): the words written for them wait with them.
      if (present().length > 0 && prev.draftText !== '' && next.draftText === '') comments.store.setState({ draftText: prev.draftText, sendNew: prev.sendNew });
    }
    syncDrawing();
  });

  /** Ends typing a label, keeping it; the tool stays. */
  const endText = (): void => {
    if (store.getState().text) controller.finishText(true);
  };

  const reset = (): void => {
    base = null;
    waiting = null;
    drag = null;
    lastNudge = null;
    store.setState({ history: EMPTY_HISTORY, space: null, selected: null, live: null, gesture: false, text: null, picture: { status: 'idle' } });
  };

  /** Starts typing a label: at a point (new, layer px), or over an existing one. */
  const editText = (index: number | null, at?: Pt, byKey = false): void => {
    const state = store.getState();
    if (index !== null) {
      const mark = present()[index];
      if (mark?.kind !== 'text') return;
      store.setState({ text: { index, x: mark.x, y: mark.y, size: mark.size, color: mark.color, text: mark.text }, selected: index });
      return;
    }
    if (!at) return;
    const cam = camera();
    const p = toSpace(at, cam);
    store.setState({ text: { index: null, x: p.x, y: p.y, size: TEXT_SIZE / cam.zoom, color: state.color, text: '', ...(byKey ? { byKey } : {}) }, selected: null });
  };

  /** The marks' name in an announcement. */
  const nameOf = (mark: AnnotationMark): string => {
    switch (mark.kind) {
      case 'step':
        return annotateWord('stepName', mark.value);
      case 'text':
        return annotateWord('textName', mark.text.length > 30 ? `${mark.text.slice(0, 29)}…` : mark.text);
      case 'freehand':
        return annotateWord('drawing');
      default:
        return annotateWord(mark.kind === 'rect' ? 'rect' : mark.kind);
    }
  };

  /**
   * Says a mark and where it is (`Rectangle, 20% to 45% across, 10% to 30% down`, of the space's edges or of what
   * shows), or with none, how many marks there are to select. After keyboard actions and undo and redo.
   */
  const describe = (mark?: AnnotationMark | null): void => {
    if (!mark) {
      const count = present().filter(selectable).length;
      announce(count === 0 ? annotateWord('noMarks') : count === 1 ? annotateWord('oneMarkToSelect') : annotateWord('marksToSelect', count));
      return;
    }
    const frame = bounds() ?? visibleBox();
    if (!frame || frame.w <= 0 || frame.h <= 0) {
      announce(nameOf(mark));
      return;
    }
    const box = markBounds(mark, measure);
    const share = (value: number, from: number, size: number): number => Math.round(Math.min(Math.max((value - from) / size, 0), 1) * 100);
    announce(annotateWord('where', nameOf(mark), share(box.x, frame.x, frame.w), share(box.x + box.w, frame.x, frame.w), share(box.y, frame.y, frame.h), share(box.y + box.h, frame.y, frame.h)));
  };

  /** Builds what is posted with a comment on `anchor`: the marks rounded, what they touch, the frame. */
  const annotationFor = (anchor: A): { input: CommentAnnotationInput; detail: string } | null => {
    const state = store.getState();
    const s = state.space ?? space();
    if (!s || state.history.present.length === 0) return null;
    const cam = camera();
    const marksBox = marksBounds(state.history.present, measure);
    const frame = surface.boxOf(anchor) ?? marksBox ?? { x: 0, y: 0, w: 0, h: 0 };
    const read = readFreehand(state.history.present, cam.zoom);
    const near = marksBox ? unionBox(frame, marksBox) : frame;
    const touched = touchTargets(read, surface.targets(near), { reach: END_REACH / cam.zoom, measure });
    const marks = touched.marks.slice(0, ANNOTATE_LIMITS.marks).map(roundMark);
    const version = surface.version?.();
    const round = (v: number): number => Math.round(v * 10) / 10 || 0;
    const spot = comments.adapter.serialize(anchor);
    const input: CommentAnnotationInput = {
      version: 1,
      space: s,
      frame: { x: round(frame.x), y: round(frame.y), w: round(frame.w), h: round(frame.h) },
      ...(spot !== '' && [...spot].length <= ANNOTATE_LIMITS.anchor ? { anchor: spot } : {}),
      marks,
      ...(touched.targets.length ? { targets: touched.targets } : {}),
      ...(version ? { artifactVersion: version } : {}),
    };
    return { input, detail: marksWords(marks, touched.targets) };
  };

  /** The picture of the marks on the content: within 3 seconds, or it throws. */
  const takePicture = async (input: CommentAnnotationInput): Promise<CommentAnnotationInput['picture']> => {
    const cam = camera();
    // What is in view, with the marks and what they are on: the picture is what the person saw, not the marks alone.
    const box = pictureBox(input.frame.w > 0 || input.frame.h > 0 ? input.frame : null, marksBounds(input.marks, measure), cam.zoom, bounds(), visibleBox());
    if (!box || box.w <= 0 || box.h <= 0) throw new Error('Nothing to take a picture of.');
    const ratio = typeof globalThis.devicePixelRatio === 'number' ? globalThis.devicePixelRatio : 1;
    const scale = pictureScale(box, cam.zoom, ratio);
    return withTimeout(
      (async () => composePicture(await surface.picture(box, scale), box, scale, input.marks))(),
      PICTURE_TIMEOUT_MS,
    );
  };

  /** Creates the thread; on success the marks are done with. */
  const send = async (anchor: A, text: string, options: MessageOptions | undefined, annotation: CommentAnnotationInput, detail: string): Promise<boolean> => {
    const saved = await comments.create(anchor, text, { ...options, annotation, detail });
    if (saved) {
      reset();
      store.setState({ tool: 'pick' });
    }
    return saved;
  };

  /** Keeps what a stroke or a shape drew, as its release at `p` (layer px) would; a move or a resize is kept as dropped. */
  const finish = (d: Drag, p: Pt): void => {
    const state = store.getState();
    const cam = camera();
    switch (d.kind) {
      case 'draw': {
        const live = state.live;
        store.setState({ live: null, gesture: false });
        // Every press of the pen is kept: a click is a dot.
        if (live?.kind !== 'freehand' || present().length >= ANNOTATE_LIMITS.marks) return;
        const at = toSpace(p, cam);
        const last = d.points[d.points.length - 1]!;
        if (at.x !== last.x || at.y !== last.y) d.points.push(at);
        commit([...present(), keptFreehand({ ...live, points: d.points })]);
        return;
      }
      case 'shape': {
        const live = state.live;
        store.setState({ live: null, gesture: false });
        if (!live || (live.kind !== 'line' && live.kind !== 'arrow' && live.kind !== 'rect' && live.kind !== 'ellipse')) return;
        if (!keepsShape(markToScreen(live, cam) as typeof live) || present().length >= ANNOTATE_LIMITS.marks) return;
        commit([...present(), live]);
        // Drawn: the mark is selected with the pick tool, to adjust it.
        store.setState({ tool: 'pick', selected: present().length - 1 });
        return;
      }
      case 'move':
      case 'handle': {
        store.setState({ gesture: false });
        if (!d.moved) return;
        const now = state.history.present;
        // Back where it began (or folded flat): no step.
        if (degenerate(now[d.index]!) || sameMark(now[d.index], d.before.present[d.index])) {
          store.setState({ history: d.before });
          return;
        }
        store.setState({ history: commitMarks(d.before, now), selected: d.index });
        return;
      }
    }
  };

  /** A mark added from the keyboard (Enter) with the tool in hand, over the middle of what shows. */
  const addByKey = (tool: AnnotateToolName): AnnotationMark | 'text' | null => {
    const box = visibleBox();
    if (!box || present().length >= ANNOTATE_LIMITS.marks) return null;
    const state = store.getState();
    const zoom = camera().zoom;
    const x1 = box.x + box.w * ENTER_FROM;
    const y1 = box.y + box.h * ENTER_FROM;
    if (tool === 'text') {
      const cam = camera();
      editText(null, { x: x1 * cam.zoom + cam.x, y: y1 * cam.zoom + cam.y }, true);
      return 'text';
    }
    if (tool === 'step') {
      return clampStep({ kind: 'step' as const, color: state.color, x: box.x + box.w / 2, y: box.y + box.h / 2, size: stepSize(state.width) / zoom, value: nextStepNumber(present()) }, bounds());
    }
    if (tool !== 'line' && tool !== 'arrow' && tool !== 'rect' && tool !== 'ellipse') return null;
    return { kind: tool, color: state.color, x1, y1, x2: box.x + box.w * ENTER_TO, y2: box.y + box.h * ENTER_TO, width: state.width / zoom };
  };

  /** Back or forward in the history, refused while a press draws or drags; says the first mark that came back. */
  const travel = (move: (history: MarkHistory) => MarkHistory): void => {
    if (drag) return;
    endText();
    const before = present();
    store.setState((state) => ({ history: move(state.history), selected: null }));
    lastNudge = null;
    describe(present().find((mark) => selectable(mark) && !before.includes(mark)));
  };

  const controller: AnnotateController<A> = {
    store,
    surface,
    ready,
    marks: () => (here() ? present() : []),
    pending: () => present().length > 0,
    camera,
    bounds,
    setMeasure(next) {
      measure = next;
      controller.measure = next;
    },
    measure,
    setLayerSize(width, height) {
      layer = { width, height };
    },
    reserved(key, code) {
      const keys = surface.reservedKeys;
      if (!keys || keys.length === 0) return false;
      const letter = letterOf({ key, code });
      return keys.some((each) => each.toLowerCase() === letter || each.toLowerCase() === key.toLowerCase());
    },

    setTool(tool) {
      endText();
      controller.cancel();
      const next: AnnotateToolName = tool === 'pick' || tool === 'pen' || tool === 'text' || isShape(tool) ? tool : 'pick';
      store.setState({ tool: next, ...(isShape(next) ? { shape: next } : {}), ...(next !== 'pick' ? { selected: null } : {}) });
    },
    setColor(color) {
      const state = store.getState();
      const index = state.selected;
      const mark = index === null ? undefined : present()[index];
      // A new label takes the colour; one being edited keeps its own.
      if (state.text && state.text.index === null) store.setState({ text: { ...state.text, color } });
      if (mark && mark.color !== color && !state.text) {
        const marks = [...present()];
        marks[index!] = { ...mark, color };
        commit(marks, { color });
        return;
      }
      store.setState({ color });
    },
    setWidth(width) {
      const state = store.getState();
      const index = state.selected;
      const mark = index === null ? undefined : present()[index];
      if (mark && mark.kind !== 'text' && !state.text) {
        const z = camera().zoom;
        const marks = [...present()];
        marks[index!] = mark.kind === 'step' ? clampStep({ ...mark, size: stepSize(width) / z }, bounds()) : { ...mark, width: width / z };
        commit(marks, { width });
        return;
      }
      store.setState({ width });
    },

    pointerDown(press) {
      if (!ready()) return false;
      const state = store.getState();
      if (state.confirm) return true;
      const id = press.pointerId ?? null;
      if (drag) {
        // The press belongs to the pointer that began it: another (a second finger) is ignored while it lasts.
        if (foreign(press, drag)) return true;
        // The same pointer pressed again: its release was lost, so what it drew is kept as a release would keep it.
        const lost = drag;
        drag = null;
        finish(lost, lost.last);
      }
      const cam = camera();
      const p = { x: press.x, y: press.y };
      const coarse = coarseOf(press);
      if (state.tool === 'pick') {
        // A label being typed is kept; the press then selects as any other.
        endText();
        if (!here()) return false;
        const now = store.getState();
        const shown = screenMarks(cam);
        const selected = now.selected === null ? undefined : shown[now.selected];
        if (selected) {
          const handle = handleAt(selected, p, coarse, measure);
          if (handle) {
            drag = { kind: 'handle', pointerId: id, start: p, last: p, index: now.selected!, before: now.history, mark: present()[now.selected!]!, handle: handle.handle, moved: false, coarse };
            return true;
          }
        }
        const hit = markAt(shown, p, { coarse, measure });
        if (hit) {
          const index = shown.indexOf(hit);
          store.setState({ selected: index });
          drag = { kind: 'move', pointerId: id, start: p, last: p, index, before: store.getState().history, mark: present()[index]!, moved: false, coarse };
          return true;
        }
        if (now.selected !== null) {
          store.setState({ selected: null });
          return true;
        }
        return false;
      }
      if (!here()) {
        endText();
        announce(annotateWord('elsewhere'));
        return true;
      }
      if (state.tool === 'text') {
        const label = (): AnnotationMark | null => markAt(screenMarks(cam), p, { coarse, measure, only: 'text' });
        const editing = state.text;
        // On a label: that one is edited (one being typed is kept first).
        if (label()) {
          endText();
          const hit = label();
          if (hit) editText(screenMarks(cam).findIndex((mark) => sameMark(mark, hit)));
          return true;
        }
        // Elsewhere while a label is typed: this press only ends it, and the tool with it.
        if (editing) {
          controller.finishText(true, true);
          return true;
        }
        editText(null, p);
        return true;
      }
      endText();
      const at = toSpace(p, cam);
      const width = state.width / cam.zoom;
      switch (state.tool) {
        case 'pen':
          drag = { kind: 'draw', pointerId: id, start: p, last: p, points: [at], moved: false, coarse };
          store.setState({ live: { kind: 'freehand', color: state.color, width, points: [at] }, selected: null });
          return true;
        case 'step': {
          if (press.primary === false || present().length >= ANNOTATE_LIMITS.marks) return true;
          const mark = clampStep({ kind: 'step' as const, color: state.color, x: at.x, y: at.y, size: stepSize(state.width) / cam.zoom, value: nextStepNumber(present()) }, bounds());
          commit([...present(), mark], { selected: null });
          return true;
        }
        default:
          drag = { kind: 'shape', pointerId: id, start: at, last: p, moved: false, coarse };
          store.setState({ live: { kind: state.tool, color: state.color, x1: at.x, y1: at.y, x2: at.x, y2: at.y, width }, selected: null });
          return true;
      }
    },
    pointerMove(press) {
      const d = drag;
      if (!d || foreign(press, d)) return;
      const cam = camera();
      const p = { x: press.x, y: press.y };
      d.last = p;
      const state = store.getState();
      switch (d.kind) {
        case 'draw': {
          const at = toSpace(p, cam);
          const last = d.points[d.points.length - 1]!;
          if (Math.hypot(at.x - last.x, at.y - last.y) * cam.zoom >= PEN_SPACING) {
            // At the most points the last one follows the pen, so the line never stops short of it.
            if (d.points.length < PEN_MOST_POINTS) d.points.push(at);
            else d.points[d.points.length - 1] = at;
          }
          if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) >= (d.coarse ? GESTURE_MIN_TOUCH : GESTURE_MIN)) {
            d.moved = true;
            store.setState({ gesture: true });
          }
          if (state.live?.kind === 'freehand') store.setState({ live: { ...state.live, points: [...d.points] } });
          return;
        }
        case 'shape': {
          if (state.live?.kind !== 'line' && state.live?.kind !== 'arrow' && state.live?.kind !== 'rect' && state.live?.kind !== 'ellipse') return;
          const start = boxToScreen({ ...d.start, w: 0, h: 0 }, cam);
          if (!d.moved && Math.hypot(p.x - start.x, p.y - start.y) >= (d.coarse ? GESTURE_MIN_TOUCH : GESTURE_MIN)) {
            d.moved = true;
            store.setState({ gesture: true });
          }
          store.setState({ live: draggedShape(state.live, d.start, toSpace(p, cam), Boolean(press.shift)) });
          return;
        }
        case 'move':
        case 'handle': {
          if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < (d.coarse ? DRAG_MIN_TOUCH : DRAG_MIN)) return;
          if (!d.moved) store.setState({ gesture: true });
          d.moved = true;
          let next: AnnotationMark;
          if (d.kind === 'move') {
            // Only the centre is kept inside: a stamp may go half out, as any mark.
            const delta = clampMove(d.mark, (p.x - d.start.x) / cam.zoom, (p.y - d.start.y) / cam.zoom, bounds(), measure);
            next = moveMark(d.mark, delta.x, delta.y);
          } else {
            next = dragHandle(d.mark, d.handle, toSpace(p, cam), Boolean(press.shift), measure);
          }
          const marks = [...d.before.present];
          marks[d.index] = next;
          store.setState({ history: { ...d.before, present: marks } });
          return;
        }
      }
    },
    pointerUp(press) {
      const d = drag;
      if (!d || foreign(press, d)) return;
      drag = null;
      finish(d, { x: press.x, y: press.y });
    },
    cancel(press) {
      const d = drag;
      if (!d) return false;
      if (press && foreign(press, d)) return false;
      drag = null;
      // The pointer was lost: a stroke or a shape is kept where it got to.
      if (press && (d.kind === 'draw' || d.kind === 'shape')) {
        finish(d, d.last);
        return true;
      }
      if (d.kind === 'move' || d.kind === 'handle') store.setState({ history: d.before, gesture: false });
      else store.setState({ live: null, gesture: false });
      return true;
    },
    doubleClick(press) {
      const state = store.getState();
      if (!ready() || !here() || state.tool !== 'pick' || state.text) return false;
      const shown = screenMarks();
      const hit = markAt(shown, press, { coarse: coarseOf(press), measure, only: 'text' });
      if (!hit) return false;
      controller.cancel();
      editText(shown.indexOf(hit));
      return true;
    },
    cursorAt(press) {
      const state = store.getState();
      if (!ready()) return null;
      if (drag?.kind === 'move') return 'grabbing';
      if (drag?.kind === 'handle') return handleCursor(drag.handle);
      switch (state.tool) {
        case 'pen':
          return PEN_CURSOR;
        case 'line':
        case 'arrow':
        case 'rect':
        case 'ellipse':
        case 'step':
          return 'crosshair';
        case 'text':
          return 'text';
      }
      if (!here()) return null;
      const shown = screenMarks();
      const selected = state.selected === null ? undefined : shown[state.selected];
      const coarse = coarseOf(press);
      const handle = selected ? handleAt(selected, press, coarse, measure) : null;
      if (handle) return handleCursor(handle.handle);
      return markAt(shown, press, { coarse, measure }) ? 'grab' : null;
    },
    key(press) {
      if (!ready() || !comments.store.getState().on) return false;
      const state = store.getState();
      if (state.text || state.confirm) return false;
      const letter = letterOf(press);
      if (press.meta && !press.alt) {
        if (letter === 'z') {
          if (press.shift) controller.redo();
          else controller.undo();
          return true;
        }
        // Ctrl+Y redoes too, off Apple platforms.
        if (letter === 'y' && !press.shift && !isApplePlatform()) {
          controller.redo();
          return true;
        }
      }
      const arrow = press.key === 'ArrowLeft' || press.key === 'ArrowRight' || press.key === 'ArrowUp' || press.key === 'ArrowDown';
      const enter = press.key === 'Enter' && !press.meta && !press.alt;
      // While a press draws or drags, the keys that act on marks wait for it.
      if (drag && (arrow || enter || press.key === 'Delete' || press.key === 'Backspace')) return true;
      const index = state.selected;
      const mark = index === null ? undefined : present()[index];
      if (arrow && mark && !press.alt) {
        const step = (press.shift ? 10 : 1) / camera().zoom;
        const dx = press.key === 'ArrowLeft' ? -step : press.key === 'ArrowRight' ? step : 0;
        const dy = press.key === 'ArrowUp' ? -step : press.key === 'ArrowDown' ? step : 0;
        let next: AnnotationMark;
        if (press.meta) next = keyResize(mark, dx, dy, bounds());
        else {
          const delta = clampMove(mark, dx, dy, bounds(), measure);
          next = delta.x === 0 && delta.y === 0 ? mark : moveMark(mark, delta.x, delta.y);
        }
        if (!press.repeat) lastNudge = null;
        if (!sameMark(next, mark)) {
          const marks = [...present()];
          marks[index!] = next;
          // A held key's repeats are one undo step with its first press.
          if (press.repeat && lastNudge !== null && lastNudge === present()) store.setState({ history: replaceMarks(state.history, marks), selected: index });
          else commit(marks, { selected: index });
          lastNudge = present();
        }
        describe(present()[index!]);
        return true;
      }
      if (press.meta || press.alt) return false;
      if ((press.key === 'Delete' || press.key === 'Backspace') && mark) {
        controller.deleteSelected();
        return true;
      }
      if (enter) {
        if (state.tool === 'pen') return false;
        if (state.tool === 'pick') {
          if (!here()) return false;
          const marks = present();
          const pickable = marks.map((m, i) => (selectable(m) ? i : -1)).filter((i) => i >= 0);
          // Nothing to select: Enter stays the editor's.
          if (pickable.length === 0) return false;
          if (press.repeat) return true;
          const next = pickable.find((i) => index === null || i > index) ?? pickable[0]!;
          store.setState({ selected: next });
          describe(marks[next]);
          return true;
        }
        if (press.repeat) return true;
        if (!here()) {
          announce(annotateWord('elsewhere'));
          return true;
        }
        const added = addByKey(state.tool);
        if (added === 'text' || added === null) return true;
        // Added: selected with the pick tool, to move it with the arrows.
        commit([...present(), added], { tool: 'pick', selected: present().length });
        describe(present().at(-1));
        return true;
      }
      if (press.shift) return false;
      if (controller.reserved(press.key, press.code)) return false;
      const tool = TOOL_KEYS[letter];
      if (!tool) return false;
      // P again puts the pen down.
      controller.setTool(tool === 'pen' && state.tool === 'pen' ? 'pick' : tool);
      return true;
    },
    escape() {
      if (controller.cancel()) return true;
      const state = store.getState();
      if (state.confirm) {
        store.setState({ confirm: false });
        return true;
      }
      if (state.text) {
        controller.finishText(false, true);
        return true;
      }
      if (state.selected !== null) {
        store.setState({ selected: null });
        describe();
        return true;
      }
      return false;
    },

    undo() {
      travel(undoMarks);
    },
    redo() {
      travel(redoMarks);
    },
    clear() {
      endText();
      controller.cancel();
      lastNudge = null;
      if (present().length === 0) return;
      commit([], { selected: null });
      describe();
    },
    deleteSelected() {
      const index = store.getState().selected;
      const mark = index === null ? undefined : present()[index];
      if (!mark || drag) return;
      lastNudge = null;
      commit(
        present().filter((_, i) => i !== index),
        { selected: null },
      );
      announce(annotateWord('deleted', nameOf(mark)));
    },

    setText(text) {
      const edit = store.getState().text;
      if (edit) store.setState({ text: { ...edit, text: [...text].slice(0, ANNOTATE_LIMITS.text).join('') } });
    },
    finishText(keep, done = false) {
      const edit = store.getState().text;
      if (!edit) return;
      store.setState({ text: null });
      /** The label once typing ends (its index), to select when the tool ends. */
      let kept: number | null = keep ? null : edit.index;
      if (keep) {
        const text = edit.text.trimEnd();
        const marks = [...present()];
        if (edit.index === null) {
          if (text && marks.length < ANNOTATE_LIMITS.marks) {
            const box = textBox({ x: edit.x, y: edit.y, size: edit.size, text }, measure);
            // As the field showed it while typing: the words and a caret's room.
            const at = clampText(edit, box.w + edit.size, box.h, bounds());
            const mark: TextMark = { kind: 'text', color: edit.color, x: at.x, y: at.y, size: edit.size, text };
            commit([...marks, mark]);
            kept = marks.length;
          }
        } else {
          const old = marks[edit.index];
          if (old?.kind === 'text') {
            if (!text) {
              commit(
                marks.filter((_, i) => i !== edit.index),
                { selected: null },
              );
            } else {
              kept = edit.index;
              if (old.text !== text || old.color !== edit.color) {
                const box = textBox({ ...old, text }, measure);
                marks[edit.index] = { ...old, ...clampText(old, box.w + old.size, box.h, bounds()), text, color: edit.color };
                commit(marks, { selected: edit.index });
              }
            }
          }
        }
      }
      if (!done) return;
      // Typing ended on purpose: the pick tool, with the label selected to adjust it.
      const label = kept === null ? undefined : present()[kept];
      store.setState({ tool: 'pick', selected: label ? kept : null });
      if (label) describe(label);
    },
    labelPending() {
      const edit = store.getState().text;
      if (!edit) return false;
      const text = edit.text.trimEnd();
      if (edit.index === null) return text !== '';
      const old = present()[edit.index];
      return old?.kind !== 'text' || old.text.trimEnd() !== text;
    },

    writeComment() {
      endText();
      controller.cancel();
      const marks = controller.marks();
      if (marks.length === 0) return;
      const box = marksBounds(marks, measure);
      if (!box) return;
      const anchor = base ?? surface.anchorOf(box);
      const state = comments.store.getState();
      state.setDraft(anchor);
      if (comments.store.getState().draft === null) {
        announce(annotateWord('elsewhere'));
        return;
      }
      store.setState({ selected: null, compose: store.getState().compose + 1 });
    },
    keepMarking() {
      const state = comments.store.getState();
      if (state.draft !== null && !comments.isWholeAnchor(state.draft)) base = state.draft;
      // The composer hides; its words stay for when it opens again.
      comments.store.setState({ draft: null });
      if (store.getState().tool === 'pick') store.setState({ tool: 'pen' });
    },
    requestClose() {
      endText();
      controller.cancel();
      // Marks or words not posted: ask first (the question names which go).
      if (present().length > 0 || controller.unsentWords()) {
        store.setState({ confirm: true });
        return;
      }
      base = null;
      comments.store.getState().setOn(false);
    },
    unsentWords() {
      return comments.store.getState().draftText.trim() !== '';
    },
    keepEditing() {
      store.setState({ confirm: false });
    },
    discard() {
      reset();
      store.setState({ confirm: false, tool: 'pick' });
      // The words written for the marks go with them (leaving comment mode empties the composer).
      comments.store.getState().setOn(false);
    },

    async post(anchor, text, options) {
      const built = annotationFor(anchor);
      if (!built) return comments.create(anchor, text, options);
      if (store.getState().picture.status === 'busy') return false;
      store.setState({ picture: { status: 'busy' } });
      let picture: CommentAnnotationInput['picture'];
      try {
        picture = await takePicture(built.input);
      } catch (error) {
        waiting = { anchor, text, options, input: built.input };
        store.setState({ picture: { status: 'failed', error: error instanceof Error ? error.message : String(error) } });
        return false;
      }
      store.setState({ picture: { status: 'idle' } });
      return send(anchor, text, options, { ...built.input, ...(picture ? { picture } : {}) }, built.detail);
    },
    async retry() {
      const w = waiting;
      if (!w) return false;
      waiting = null;
      store.setState({ picture: { status: 'idle' } });
      return controller.post(w.anchor, w.text, w.options);
    },
    async postWithoutPicture() {
      const w = waiting;
      if (!w) return false;
      waiting = null;
      store.setState({ picture: { status: 'idle' } });
      return send(w.anchor, w.text, w.options, w.input, marksWords(w.input.marks, w.input.targets ?? []));
    },

    annotationOf(thread) {
      for (const message of thread.messages) if (message.annotation) return { messageId: message.id, annotation: message.annotation };
      return null;
    },
    view(thread) {
      const found = controller.annotationOf(thread);
      if (!found) return null;
      const { annotation } = found;
      // Drawn on another slide (or frame) than the one showing: nothing here, and not "the place changed" either (its
      // anchor does not resolve here because it is elsewhere).
      // A surface showing several spaces at once draws the marks in their own; else only while its space is theirs.
      const shown = surface.cameraIn ? surface.cameraIn(annotation.space) : same(annotation.space, space()) ? camera() : null;
      if (!shown) return { kind: 'elsewhere', ...found };
      const cam = shown.zoom > 0 ? shown : { ...shown, zoom: 1 };
      // Its pin was dragged to another spot since: the marks stay where they were drawn. On the spot they were drawn
      // on, they follow its box as it moves and resizes.
      if (annotation.anchor !== undefined && !onDrawnSpot(thread, annotation.anchor)) return { kind: 'marks', marks: annotation.marks.map((mark) => markToScreen(mark, cam)), ...found };
      const anchor = comments.anchorOf(thread);
      const box = surface.cameraIn ? surface.boxOf(anchor, annotation.space) : surface.boxOf(anchor);
      if (!box) return { kind: 'picture', ...found };
      if (!aspectMatches(annotation.frame, box)) return { kind: 'picture', ...found };
      return { kind: 'marks', marks: scaleMarks(annotation.marks, annotation.frame, box).map((mark) => markToScreen(mark, cam)), ...found };
    },
    setShown(id) {
      if (store.getState().shown !== id) store.setState({ shown: id });
    },
  };
  return controller;
}
