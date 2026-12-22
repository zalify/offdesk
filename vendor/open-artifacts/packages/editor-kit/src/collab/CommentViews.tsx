













import { uiFormat, uiText } from './language.ts';
import { uiLocale } from '../language.ts';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type UIEvent, type WheelEvent } from 'react';
import { isComposingKey, useControlLabels } from '@openartifactsai/ui';
import type { AgentSessionInfo, CommentMessage, CommentThread } from '@openartifactsai/runtime';
import { type AuthorColor, useAuthorColor } from './author-colors.tsx';
import { Avatar, Button, cn, Icon, initials, Menu, MenuItems, MenuPopup, RobotGlyph, Tooltip, type MenuItemSpec } from './cds/cds.tsx';
import { Actions, Comment, CommentCard, DeleteConfirm, EditField, MoreMenu, Replies, ReplyField, ResolveAction, useLayerMenu, type WorkingState } from './cds/comment-card.tsx';
import { CommentComposer as CdsComposer } from './cds/comment-composer.tsx';
import { type MentionsSpec } from './mentions/mention-list.tsx';
import { EdgePiles, edgePiles, stackPins } from './cds/edge-piles.tsx';
import { CommentsLayer, InLayer } from './cds/layer.tsx';
import { commentMarkdown } from './cds/markdown.tsx';
import { commentTime } from './time.ts';
import { openMessageCount, queuedNote, WAIT_FOR_STATUS_CHANGE, type CommentsController } from './comments.ts';
import { ALL_COMMENTS_RIGHT } from './CommentList.tsx';
import { agentSessionLine, draftedText } from '../agent.ts';
import { AGENT_KEY, leadsWithAgent, mentionName, sentMentionNames } from './mentions.ts';
import { pinsUnderBars, screenBox, toScreenPoint, toWorldPoint, type AnchorState, type Box, type Camera, type PinPlace, type Point } from './pins.ts';
import { authorColors, pinBadgeColors, pinBadgeText, pinBadgeWidth, pinBox, pinColors, pinTooltip, pinLayout, commentActivity, type CommentActivity, type PinLayout, PIN_SIZE as PIN, PIN_BADGE_HEIGHT, PIN_BADGE_LEFT, PIN_STACK_GAP, threadNumber, type PinBox } from './pin-face.ts';
import { AnnotateLayer } from '../annotate/AnnotateLayer.tsx';
import type { AnnotatePress } from '../annotate/controller.ts';
import { cardBesideMarks, leastCovering, type CardBands, type CardBox } from './card-place.ts';
import { AnnotationAttachment } from '../annotate/AnnotationPicture.tsx';
import { MarksCanvas } from '../annotate/MarksCanvas.tsx';
import { drawMarks } from '../annotate/draw.ts';
import { marksBounds, markToScreen } from '../annotate/model.ts';
import type { AnnotationBox, AnnotationPictureUpload } from '../annotate/types.ts';
import { encodePastedPicture, referenceAnnotation } from '../annotate/picture.ts';
import { annotateWord } from '../annotate/words.ts';
import { PenLine } from 'lucide-react';

/** Pixels the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD = 5;
/** A dragged area narrower or shorter than this is dropped. */
const AREA_MIN = 12;

export const COMMENT_TARGET = '#ae7303';





const BUBBLE_SVG = "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'><path d='M 2 26 L 2 14 A 12 12 0 1 1 14 26 Z' fill='#000' stroke='#fff' stroke-width='2'/></svg>";
export const COMMENT_CURSOR = `url("data:image/svg+xml,${BUBBLE_SVG.replace(/[ '<>#]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}") 2 26, crosshair`;

/** The agent as comment UI shows it. */
export interface AgentBadge {
  available: boolean;
  name: string;
  /** false: an idle agent is not woken (Cursor); what is sent waits until the person next talks to it. */
  wakesIdle?: boolean;
  /** true: no agent session owns this artifact yet (`AgentStatus.unowned`). */
  unowned?: boolean;
  /** The owner session as its app shows it, said under "Working…" (`AgentStatus.session`). */
  session?: AgentSessionInfo;
}


/** Stops surface gestures from starting inside comment UI. */
const stop = (event: { stopPropagation(): void }): void => event.stopPropagation();

export { timeAgo } from './language.ts';

/* -------------------------------------------------------------------------- */
/* Capture                                                                     */
/* -------------------------------------------------------------------------- */

export interface CommentCaptureProps<A> {
  comments: CommentsController<A>;
  /** Comment mode applies here now (the editor's surface is showing). */
  enabled: boolean;
  /** Space is held: the surface underneath pans. */
  panning?: boolean;
  /** The surface's camera at this moment (read on release, so a live camera mid-glide is fine). */
  camera(): Camera;
  /** What lies under a world point. */
  anchorAt(world: Point): A;
  /** The anchor of a dragged area (world corners). */
  areaAnchor(a: Point, b: Point): A;
  /** The world box of an anchor: outlined under the pointer, so it shows what a click comments on. */
  highlight?(anchor: A): Box | null;
  /** What lies under the resting pointer (`null` once it leaves, drags or the camera moves). */
  onHover?(anchor: A | null): void;
  /** Changes when what lies under the pointer may have changed without it moving (e.g. an artboard finished loading). */
  revision?: unknown;
  /** Drags that draw marks instead of areas; without it every drag draws an area. */
  ink?: CommentInk;
}

/** Freehand marks drawn in comment mode. */
export interface CommentInk {
  /** Whether a press draws a mark (the rest draw areas). */
  draws(event: { pointerType: string; altKey: boolean }): boolean;
  /** A mark drawn, in this layer's pixels. */
  stroke(points: Point[]): void;
  /** The pen went down: what waits on the drawing waits on this mark too. */
  pressed?(): void;
  /** The press came to nothing (a click, Esc, or the pen lost). */
  nothing?(): void;
}

/** Marks keep a point at least this far (layer pixels) from the last, and this many points at most. */
const INK_SPACING = 2;
const INK_MOST_POINTS = 1500;

/** In comment mode: clicks place threads, drags draw areas (or marks, with `ink`). */
export function CommentCapture<A>({ comments, enabled, panning = false, camera, anchorAt, areaAnchor, highlight, onHover, revision, ink }: CommentCaptureProps<A>): ReactNode {
  const on = comments.store((s) => s.on);
  // The annotation tools, when the comments have them (the same for the controller's life, so the hook stays put).
  const annotate = comments.annotate;
  const tool = annotate ? annotate.store((s) => s.tool) : 'pick';
  /** The press the annotation tools took, and the pointer that holds it (others are ignored until it ends). */
  const annotating = useRef<{ pointerId: number; mouse: boolean } | null>(null);
  /** The cursor the tools want over the resting pointer. */
  const [toolCursor, setToolCursor] = useState<string | null>(null);
  const open = comments.store((s) => s.draft !== null || Boolean(s.active));
  const element = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const [area, setArea] = useState<Box | null>(null);
  /** The mark being drawn (layer pixels), while the press draws one. */
  const marking = useRef<Point[] | null>(null);
  const [mark, setMark] = useState<Point[] | null>(null);
  // The box under the pointer, in this layer's pixels (one pick per frame).
  const [hover, setHover] = useState<Box | null>(null);
  const hoverFrame = useRef(0);
  /** Where the pointer rests (layer pixels), to pick again on `revision`. */
  const resting = useRef<Point | null>(null);
  const pickAgain = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelAnimationFrame(hoverFrame.current), []);
  const live = on && enabled;
  useEffect(() => {
    if (live) pickAgain.current?.();
  }, [revision]);
  // Escape during a drag drops the area (before the editor's own Escape).
  useEffect(() => {
    if (!area) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      press.current = null;
      marking.current = null;
      setArea(null);
      setMark(null);
      ink?.nothing?.();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [area !== null || mark !== null]);
  // Leaving comment mode forgets the pointer.
  useEffect(() => {
    if (live) return;
    resting.current = null;
    setHover(null);
  }, [live]);
  if (!on || !enabled || !comments.canComment()) return null;

  const local = (event: { clientX: number; clientY: number }): Point => {
    const bounds = element.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  /** A pointer event as the tools read it: where (layer px), the keys, which pointer. */
  const pressOf = (event: ReactPointerEvent<HTMLDivElement>): AnnotatePress => ({
    ...local(event),
    shift: event.shiftKey,
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    primary: event.isPrimary,
  });
  /** The tools' cursor where the pointer is now (a move grabs, a handle resizes). */
  const pointAt = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const cursor = annotate ? annotate.cursorAt(pressOf(event)) : null;
    if (cursor !== toolCursor) setToolCursor(cursor);
  };
  const onDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // A second pointer while the tools hold a press (a second finger) is nobody's.
    if (annotating.current && event.pointerId !== annotating.current.pointerId) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || panning) return;
    if (annotate?.pointerDown(pressOf(event))) {
      event.stopPropagation();
      event.preventDefault();
      annotating.current = { pointerId: event.pointerId, mouse: event.pointerType === 'mouse' };
      clearHover();
      pointAt(event);
      // The press's default is prevented, so nothing took focus: the layer takes it, so the tools' keys (undo, Delete,
      // the arrows, the tool letters) reach this page and not the one framing it. A label being typed keeps it.
      if (!annotate.store.getState().text) element.current!.focus({ preventScroll: true });
      try {
        element.current!.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic events carry no capturable pointer.
      }
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    press.current = local(event);
    marking.current = ink?.draws(event) ? [press.current] : null;
    if (marking.current) ink?.pressed?.();
    try {
      element.current!.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events carry no capturable pointer.
    }
  };
  const clearHover = (): void => {
    cancelAnimationFrame(hoverFrame.current);
    resting.current = null;
    setHover(null);
    onHover?.(null);
  };
  const trackHover = (point: Point): void => {
    resting.current = point;
    if (!highlight && !onHover) return;
    cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = requestAnimationFrame(() => {
      const cam = camera();
      const anchor = anchorAt(toWorldPoint(cam, point));
      onHover?.(anchor);
      if (!highlight) return;
      const box = highlight(anchor);
      const next = box ? { x: box.x * cam.zoom + cam.x, y: box.y * cam.zoom + cam.y, w: box.w * cam.zoom, h: box.h * cam.zoom } : null;
      setHover((last) => (last && next && last.x === next.x && last.y === next.y && last.w === next.w && last.h === next.h ? last : next));
    });
  };
  pickAgain.current = () => {
    if (resting.current && !press.current) trackHover(resting.current);
  };
  /** The tools' press ends: at a release (`up`), or the pointer was cancelled and keeps what it drew. */
  const endTools = (event: ReactPointerEvent<HTMLDivElement>, up: boolean): void => {
    annotating.current = null;
    if (up) annotate?.pointerUp(pressOf(event));
    else annotate?.cancel(pressOf(event));
    pointAt(event);
  };
  const cancelDrag = (): void => {
    if (marking.current) ink?.nothing?.();
    press.current = null;
    marking.current = null;
    setArea(null);
    setMark(null);
  };
  /** Adds the pointer's points (all of them since the last event) to the mark. */
  const sampleMark = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const points = marking.current;
    if (!points) return;
    for (const each of [...(event.nativeEvent.getCoalescedEvents?.() ?? []), event.nativeEvent]) {
      const point = local(each);
      const last = points[points.length - 1]!;
      if (points.length < INK_MOST_POINTS && Math.hypot(point.x - last.x, point.y - last.y) >= INK_SPACING) points.push(point);
    }
  };
  const onMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (annotating.current) {
      if (event.pointerId !== annotating.current.pointerId) return;
      // The button came up out of sight (another window took the release): the press ends as a release would.
      if (annotating.current.mouse && (event.buttons & 1) === 0) {
        endTools(event, true);
        return;
      }
      for (const each of event.nativeEvent.getCoalescedEvents?.() ?? []) annotate?.pointerMove({ ...pressOf(event), ...local(each) });
      annotate?.pointerMove(pressOf(event));
      return;
    }
    const start = press.current;
    if (!start) {
      const point = local(event);
      const cursor = annotate ? annotate.cursorAt({ ...pressOf(event), ...point }) : null;
      if (cursor !== toolCursor) setToolCursor(cursor);
      // Over a mark, or with a drawing tool, nothing is outlined.
      if (panning || event.buttons || cursor !== null || tool !== 'pick') clearHover();
      else trackHover(point);
      return;
    }
    // The button came up out of sight (another window took the release): the drag is over.
    if ((event.buttons & 1) === 0) {
      cancelDrag();
      return;
    }
    const point = local(event);
    // Hidden while pressed; what lies under the pointer stays as it was (the release picks it).
    if (hover) setHover(null);
    sampleMark(event);
    if (!area && !mark && Math.hypot(point.x - start.x, point.y - start.y) < DRAG_THRESHOLD) return;
    if (marking.current) {
      setMark([...marking.current]);
      return;
    }
    setArea({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) });
  };
  const onUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (annotating.current) {
      if (event.pointerId !== annotating.current.pointerId) return;
      event.stopPropagation();
      endTools(event, true);
      return;
    }
    const start = press.current;
    press.current = null;
    if (!start) return;
    event.stopPropagation();
    const cam = camera();
    const point = local(event);
    const state = comments.store.getState();
    // Decided from the press and the release, not the drawn area: the last move may not have rendered yet.
    const w = Math.abs(point.x - start.x);
    const h = Math.abs(point.y - start.y);
    const points = marking.current;
    marking.current = null;
    if (points && (mark || Math.hypot(w, h) >= DRAG_THRESHOLD)) {
      sampleMark(event);
      setMark(null);
      ink?.stroke(points);
      return;
    }
    if (points) ink?.nothing?.();
    if (!points && (area || Math.hypot(w, h) >= DRAG_THRESHOLD)) {
      setArea(null);
      // Too small to be an area: dropped.
      if (w < AREA_MIN || h < AREA_MIN) return;
      state.setDraft(areaAnchor(toWorldPoint(cam, start), toWorldPoint(cam, point)));
      return;
    }
    
    state.setDraft(anchorAt(toWorldPoint(cam, point)));
  };

  /** The pointer was cancelled (the browser took the touch) or lost its capture. */
  const onLost = (event: ReactPointerEvent<HTMLDivElement>, lost: boolean): void => {
    const held = annotating.current;
    if (held) {
      if (event.pointerId !== held.pointerId) return;
      // A mouse that lost its capture was let go out of sight; any other pointer was cancelled.
      endTools(event, lost && held.mouse);
      return;
    }
    if (!lost) cancelDrag();
  };

  return (
    <div
      ref={element}
      data-comment-capture=""
      // With the annotation tools it is a surface of its own: a Tab stop whose keys (Enter, the arrows) draw and move marks.
      role={annotate ? 'application' : undefined}
      aria-label={uiText('Comment mode: click to comment, drag to comment on an area')}
      aria-roledescription={annotate ? annotateWord('layer') : undefined}
      tabIndex={annotate ? 0 : -1}
      className="absolute inset-0 z-[2] outline-none focus-visible:shadow-[inset_0_0_0_2px_#2370cd]"
      // Fingers draw here: the browser neither pans nor zooms under them.
      style={{ cursor: panning ? 'grab' : (toolCursor ?? COMMENT_CURSOR), touchAction: annotate ? 'none' : undefined }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={(event) => onLost(event, false)}
      onLostPointerCapture={(event) => onLost(event, true)}
      // A press the tools took moves no focus (a label's field, or the layer, has it).
      onMouseDown={(event) => {
        if (annotating.current) event.preventDefault();
      }}
      onPointerLeave={clearHover}
      // The camera moves under a still pointer: the next move picks again.
      onWheel={clearHover}
      onDoubleClick={(event) => {
        event.stopPropagation();
        annotate?.doubleClick({ ...local(event) });
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {annotate ? <AnnotateLayer annotate={annotate} /> : null}
      {hover && !area && !open && !panning ? (
        <div data-comment-hover="" className="pointer-events-none absolute rounded" style={{ left: hover.x, top: hover.y, width: hover.w, height: hover.h, border: `1.5px solid ${COMMENT_TARGET}` }} />
      ) : null}
      {area && press.current ? <AreaOutline area={area} start={press.current} /> : null}
      {mark ? <InkLine points={mark} /> : null}
    </div>
  );
}


/** A mark as it is drawn: a line through its points (layer pixels). */
export function InkLine({ points, className }: { points: readonly Point[]; className?: string }): ReactNode {
  const d = points.map((point, i) => `${i === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join('');
  return <InkPaths d={d} className={className} />;
}

/** Ink as it shows on the picture: a dark edge under a light core; `open` draws it thicker, `resolved` dashed. */
export function InkPaths({ d, className, open = false, resolved = false }: { d: string; className?: string; open?: boolean; resolved?: boolean }): ReactNode {
  return (
    <svg data-comment-ink="" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round" className={cn('pointer-events-none absolute inset-0 size-full overflow-visible', className)}>
      <path d={d} className="stroke-neutral-950" strokeWidth={open ? 7 : 5} />
      <path d={d} className={resolved ? 'stroke-neutral-400' : 'stroke-amber-200'} strokeWidth={open ? 5 : 3} strokeDasharray={resolved ? '6 6' : undefined} strokeLinecap={resolved ? 'butt' : 'round'} />
    </svg>
  );
}

function AreaOutline({ area, start }: { area: Box; start: Point }): ReactNode {
  return (
    <>
      <div data-comment-area="" className="pointer-events-none absolute" style={{ left: area.x, top: area.y, width: area.w, height: area.h, border: `1px dashed ${COMMENT_TARGET}` }} />
      <div className="pointer-events-none absolute rounded-full" style={{ left: start.x - 5, top: start.y - 5, width: 10, height: 10, background: COMMENT_TARGET }} />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Placing pins and cards                                                      */
/* -------------------------------------------------------------------------- */


const EDGE = 8;
/** A thread's card and the composer: 330px wide, 6px from the pin. */
const CARD_WIDTH = 330;
const CARD_GAP = 6;
/** The least room a card keeps beside its pin, however near the edge the pin is. */
const CARD_MIN_ROOM = 48;

type Size = { width: number; height: number };

export { pinBox, type PinBox } from './pin-face.ts';

const cardCap = (height: number): number => Math.max(320, Math.round(height * 0.6));

/** How tall the card beside `pin` may be: the cap, or the room on the pin's side, whichever is less. */
function cardMaxHeight(pin: PinBox, viewport: Size): number {
  const top = EDGE;
  const bottom = viewport.height - EDGE;
  const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
  const room = pin.up
    ? clamp(pin.top + PIN + 2, Math.min(bottom, top + CARD_MIN_ROOM), bottom) - top
    : bottom - clamp(pin.top - 2, top, Math.max(top, bottom - CARD_MIN_ROOM));
  return Math.min(cardCap(viewport.height), Math.max(0, room));
}

export interface CommentPopoverProps {
  /** Beside this pin… */
  pin?: PinBox;
  /** …or with its top-left corner here (a page that marks its threads itself). */
  corner?: Point;
  /** The surface it is kept inside (px, from the layer's top-left corner). */
  viewport: Size;
  /** Its width (px; default 330). */
  width?: number;
  onEscape(): void;
  /** A function gets the height the card may take, and the popover keeps to it. */
  children: ReactNode | ((maxHeight: number) => ReactNode);
  /** The box of the comment's marks as drawn (layer px): the card goes beside them, not over them. */
  marks?: CardBox | null;
  /** Bars across the surface's top and bottom (px): a card beside marks stays between them. */
  bands?: CardBands;
  /** Other bars on the surface (px), such as a zoom bar: a card beside marks keeps its header clear of them. */
  avoid?: readonly Box[];
}

/** The annotation toolbar's box in the layer's pixels, when it shows over the layer. */
function toolbarBoxes(card: HTMLElement): CardBox[] {
  const layer = card.offsetParent;
  if (!layer) return [];
  const origin = layer.getBoundingClientRect();
  return [...card.ownerDocument.querySelectorAll('[data-annotate-toolbar]')].map((bar) => {
    const r = bar.getBoundingClientRect();
    return { left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height };
  });
}


export function CommentPopover({ pin, corner, viewport, width: wanted = CARD_WIDTH, onEscape, children, marks, bands, avoid: bars }: CommentPopoverProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setHeight(el.offsetHeight);
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const width = Math.max(0, Math.min(wanted, viewport.width - 2 * EDGE));
  let left: number;
  let top: number;
  let maxHeight: number | undefined;
  if (corner || !pin) {
    const at = corner ?? { x: EDGE, y: EDGE };
    left = Math.max(EDGE, Math.min(at.x, viewport.width - EDGE - width));
    top = Math.max(EDGE, Math.min(at.y, viewport.height - EDGE - height));
    if (typeof children === 'function') maxHeight = Math.min(cardCap(viewport.height), Math.max(CARD_MIN_ROOM, viewport.height - EDGE - Math.max(EDGE, at.y)));
  } else {
    left = pin.left + (pin.width ?? PIN) + CARD_GAP;
    if (left + width > viewport.width - EDGE) {
      const before = pin.left - CARD_GAP - width;
      left = before >= EDGE ? before : Math.max(EDGE, viewport.width - EDGE - width);
    }
    top = pin.up ? pin.top + PIN + 2 - height : pin.top - 2;
    top = Math.max(EDGE, Math.min(top, viewport.height - EDGE - height));
    if (typeof children === 'function') maxHeight = cardMaxHeight(pin, viewport);
    if (marks && height > 0) {
      // Beside the marks when the card fits there whole; else where it would go, covering the least of them. Either
      // way it stays off the editor's bars and the annotation toolbar, and its header always shows.
      const card = { width, height };
      const avoid = [...(ref.current ? toolbarBoxes(ref.current) : []), ...(bars ?? []).map((b) => ({ left: b.x, top: b.y, width: b.w, height: b.h }))];
      const place = { viewport, avoid, bands, edge: EDGE };
      const beside = cardBesideMarks({ card, marks, pin: { left: pin.left, top: top }, gap: CARD_GAP * 2, ...place });
      const before = pin.left - CARD_GAP - width;
      const allowed = [{ left, top }, ...(before >= EDGE ? [{ left: before, top }] : [])];
      ({ left, top } = beside ?? leastCovering(allowed, card, marks, place));
    }
  }
  // Unmeasured, it is see-through rather than hidden: a hidden textarea can't take focus.
  const style: CSSProperties & { '--comment-card-room'?: string } = {
    position: 'absolute',
    left,
    top,
    width,
    pointerEvents: 'auto',
    ...(maxHeight === undefined ? {} : { maxHeight, '--comment-card-room': `${maxHeight}px`, display: 'flex', flexDirection: 'column' }),
    ...(height ? {} : { opacity: 0, pointerEvents: 'none' }),
  };
  return (
    <div
      ref={ref}
      style={style}
      data-comment-card=""
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
        event.preventDefault();
        onEscape();
      }}
    >
      {typeof children === 'function' ? children(maxHeight!) : children}
    </div>
  );
}

const PIN_CLASS =
  'cds-reset absolute flex items-center justify-center rounded-full rounded-bl-none border-0 p-0 cursor-[var(--cds-cursor-interactive)] outline-none focus-visible:outline-hidden focus-visible:shadow-focus';


/**
 * What a numbered pin shows: the pin itself is the author's avatar (their colour here, else their name's; the agent's
 * brand colour and glyph), with a badge for its thread's number and a dot when there is news.
 */
export interface PinFace {
  n: number;
  /** The author's colour and the initial's on it; `null` (no author name): the plain avatar's grey. */
  colors: { fill: string; ink: string } | null;
  /** One character of the author's name. */
  initial: string;
  agent: boolean;
  resolved: boolean;
  /** Something new since the viewer last opened it. */
  fresh: boolean;
}

/** The number badge (`pinBadgeColors`): a white rim and a soft shadow in both themes. */
const BADGE_SHADOW = '0 0 0 1.5px #ffffff, 0 1px 3px rgb(0 0 0 / 0.3), 0 2px 6px -1px rgb(0 0 0 / 0.2)';
/** A numbered pin: a white rim round its whole shape and a soft shadow, in both themes. */
const FACE_RIM_WIDTH = 2;
const FACE_RIM = `${FACE_RIM_WIDTH}px solid #ffffff`;
const FACE_SHADOW = 'shadow-[0_0_0_0.5px_rgb(0_0_0/0.14),0_2px_6px_-1px_rgb(0_0_0/0.28)]';
/** The plain avatar's grey, made opaque on the surface. */
const FACE_NEUTRAL = 'linear-gradient(var(--cds-fill-control), var(--cds-fill-control)), var(--cds-surface-1)';
/** An open thread's pin: a gap of the surface, then the accent, round it (the focus ring still wins). */
const PIN_OPEN_RING = 'aria-expanded:shadow-[0_0_0_2px_var(--cds-surface-1),0_0_0_4px_var(--cds-fill-accent)] aria-expanded:focus-visible:shadow-focus';

function PinButton({
  pin,
  avatar,
  body = PIN,
  activity,
  face,
  draft = false,
  parked = false,
  label,
  title,
  expanded,
  faded = false,
  screenTransform = false,
  ...handlers
}: {
  pin: PinBox;
  /** An avatar pin (a thread without a number). */
  avatar?: ReactNode;
  body?: number;
  activity?: CommentActivity;
  /** A numbered pin. */
  face?: PinFace;
  draft?: boolean;
  /** A comment set aside: drawn like the one being written, and pressed to take it up again. */
  parked?: boolean;
  label: string;
  title?: string;
  expanded?: boolean;
  faded?: boolean;
  screenTransform?: boolean;
  onClick?(event: ReactMouseEvent<HTMLButtonElement>): void;
  onPointerDown?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerMove?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerUp?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerCancel?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onLostPointerCapture?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerEnter?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerLeave?(event: ReactPointerEvent<HTMLButtonElement>): void;
  pinId?: string;
}): ReactNode {
  const { pinId, ...events } = handlers;
  const pencil = draft || parked;
  const multiple = body > PIN;
  const notice = !activity ? '' : activity === 'queued'
    ? (uiLocale().startsWith('en') ? 'queued for the agent' : uiText('Waiting for the agent'))
    : (uiLocale().startsWith('en') ? 'the agent is working' : uiText('Working\u2026'));
  const style: CSSProperties = {
    ...(screenTransform
      ? { left: 0, top: 0, transform: `translate3d(${pin.left}px, ${pin.top}px, 0)` }
      : { left: pin.left, top: pin.top }),
    width: body,
    height: PIN,
    pointerEvents: draft ? 'none' : 'auto',
    touchAction: 'none',
    ...(pin.flip ? { borderRadius: '0 9999px 9999px 9999px' } : {}),
    // A numbered pin is filled with its author's colour (grey once resolved) inside a white rim.
    ...(face && !pencil
      ? {
          border: FACE_RIM,
          background: !multiple && face.colors && !face.resolved ? face.colors.fill : FACE_NEUTRAL,
          color: face.resolved ? 'var(--cds-text-secondary)' : (face.colors?.ink ?? 'var(--cds-text-primary)'),
        }
      : {}),
    ...(faded ? { opacity: 0.7 } : {}),
    // The pencil pin keeps a 2px ring of the surface apart from what is under it.
    ...(pencil ? { boxShadow: '0 0 0 2px var(--cds-surface-1)' } : {}),
  };
  return (
    <button
      type="button"
      data-comment-pin={pinId}
      data-comment-draft={draft ? '' : undefined}
      data-comment-parked={parked ? '' : undefined}
      data-comment-number={face ? face.n : undefined}
      data-comment-fresh={face?.fresh ? '' : undefined}
      data-comment-activity={activity}
      aria-label={notice ? `${label}, ${notice}` : label}
      title={title}
      aria-expanded={expanded}
      tabIndex={draft ? -1 : undefined}
      className={cn(PIN_CLASS, pencil ? 'bg-fill-accent text-on-primary' : cn(face ? FACE_SHADOW : 'bg-surface-2 shadow-panel-sm', PIN_OPEN_RING))}
      style={style}
      {...events}
    >
      {pencil ? (
        <PenLine size={16} strokeWidth={2} aria-hidden="true" />
      ) : face ? (
        <>
          {multiple ? avatar : face.agent ? (
            <span aria-hidden="true" className="flex size-7 items-center justify-center">
              <RobotGlyph />
            </span>
          ) : (
            <span aria-hidden="true" className="font-sans font-medium leading-none" style={{ fontSize: 15 }}>
              {face.initial}
            </span>
          )}
          {/* The thread's number at the bottom-right corner (placed from inside the rim): its left edge stays put, a longer number grows right. */}
          <span
            aria-hidden="true"
            data-comment-pin-badge=""
            className="absolute flex items-center justify-center rounded-full font-sans font-semibold tabular-nums leading-none text-white"
            style={{ left: body - PIN + PIN_BADGE_LEFT - FACE_RIM_WIDTH, top: PIN + 5 - PIN_BADGE_HEIGHT - FACE_RIM_WIDTH, width: pinBadgeWidth(face.n), height: PIN_BADGE_HEIGHT, fontSize: 11.5, background: pinBadgeColors(face.resolved).fill, color: pinBadgeColors(face.resolved).ink, boxShadow: BADGE_SHADOW }}
          >
            {pinBadgeText(face.n)}
          </span>
          {face.fresh && !activity ? (
            <span aria-hidden="true" data-comment-pin-dot="" className="absolute rounded-full bg-fill-accent" style={{ width: 9, height: 9, top: -2, right: -2, boxShadow: '0 0 0 1.5px #ffffff' }} />
          ) : null}
        </>
      ) : (
        /* A surface-colored backing makes the translucent avatar opaque. */
        <span className="flex rounded-full bg-surface-1">{avatar}</span>
      )}
      {activity && (
        <span
          aria-hidden="true"
          data-comment-status=""
          className={cn('absolute rounded-full', activity === 'queued' ? 'bg-surface-1 text-secondary' : 'bg-fill-accent')}
          style={{ width: 10, height: 10, top: -2, right: -2, boxSizing: 'border-box', border: activity === 'queued' ? '2px solid currentColor' : 0, boxShadow: '0 0 0 1.5px #ffffff' }}
        />
      )}
    </button>
  );
}

/** The pin of a comment being written, or (`onClick`) of one set aside, for a page that places it itself. */
export function DraftPin({ pin, onClick }: { pin: PinBox; onClick?(): void }): ReactNode {
  return onClick === undefined ? <PinButton pin={pin} draft label={uiText('New comment')} /> : <PinButton pin={pin} parked label={uiText('Your draft comment')} onClick={onClick} />;
}

/** A message's author as the cards name them. */
function authorName(message: CommentMessage, agent: AgentBadge): string {
  if (message.author.kind === 'agent') return message.author.name || agent.name;
  return message.author.name || uiText('Someone');
}

/**
 * Who a box's `@` can name: the agent (when the viewer may send to it), who has the artifact and who is here (asked for
 * at the first `@`), then whoever the threads name. `picked`: whom a message being edited already names.
 */
export function useMentionsSpec<A>(comments: CommentsController<A>, agent: AgentBadge, sendable: boolean, picked?: readonly string[]): MentionsSpec {
  const self = comments.store((s) => s.self);
  const present = useAuthorColor();
  // The list draws from these: a change redraws it.
  comments.store((s) => s.known);
  comments.store((s) => s.threads);
  return {
    agentName: agent.name,
    agentListed: sendable,
    people: () => comments.mentionPeople(),
    self: self ?? { name: comments.viewerName() },
    onFirstUse: () => comments.followPeople(),
    avatar: (option) =>
      option.kind === 'agent' ? <Avatar name={option.label} variant="agent" className="size-[14px]" /> : <Avatar name={option.label} colors={authorColors(option.label, false, present)} className="size-[14px] text-[7px]" />,
    ...(picked ? { picked: picked.filter((key) => key !== AGENT_KEY).map((key) => ({ key, name: mentionName(key) })) } : {}),
  };
}

/**
 * A message's text, with the `@names` it was sent to drawn as mentions; one a person sent to the agent without naming it
 * leads with an `@agent` tag.
 */
function messageText(message: CommentMessage, agent: AgentBadge, flat = false): ReactNode {
  const text = commentMarkdown(message.text, { flat, mentions: sentMentionNames(message.to, agent.name) });
  if (!leadsWithAgent(message, agent.name)) return text;
  return (
    <>
      <span data-sent-to-agent="" className="font-medium text-accent">{`@${agent.name}`}</span> {text}
    </>
  );
}

function threadAvatar(layout: PinLayout, agent: AgentBadge, present?: AuthorColor): ReactNode {
  return (
    <span aria-hidden="true" className="flex items-center text-primary">
      {layout.people.map((person, index) => {
        const bot = person.kind === 'agent';
        const name = person.name || (bot ? agent.name : uiText('Someone'));
        return (
          <span key={index} className="flex rounded-full bg-surface-1" style={{ marginLeft: index ? -6 : 0 }}>
            <Avatar name={name} variant={bot ? 'agent' : 'default'} colors={authorColors(person.name, bot, present)} size={layout.body === PIN ? 'sm' : 'md'} />
          </span>
        );
      })}
      {layout.more > 0 && (
        <span data-comment-more="" className="font-sans font-medium" style={{ width: 24, fontSize: 11, marginLeft: -2 }}>+{layout.more}</span>
      )}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Pins                                                                        */
/* -------------------------------------------------------------------------- */

export interface CommentPinsProps<A> {
  /** Outside comment mode only a thread opened on purpose and the draft keep their pins. */
  hideIdle?: boolean;
  comments: CommentsController<A>;
  /** The surface's camera (pins re-place when it changes). */
  camera: Camera;
  /** The surface's size: pins and cards are kept inside it; pins past its edges become "More comments" tabs. */
  viewport: Size;
  /** Where an anchor's pin sits on the surface shown now; `null`: not here (another page, no pin, orphaned). */
  place(anchor: A): PinPlace | null;
  /** The world box an open thread highlights, optionally rotated about its center. */
  highlight?(anchor: A): (Box & { rotate?: number }) | null;
  /** What lies under a world point (where a dragged pin lands); without it (and {@link onMove}) pins are not dragged. */
  anchorAt?(world: Point): A;
  /** Pins can be dragged to move their thread (default: when {@link anchorAt} or {@link onMove} is given); a function
   * decides it thread by thread. */
  movable?: boolean | ((thread: CommentThread) => boolean);
  /** A pin dropped at a screen point: the host moves the thread itself (instead of `comments.move(anchorAt(…))`). */
  onMove?(id: string, screen: Point): void;
  agent: AgentBadge;
  /** Changes whenever pins may have moved without threads or camera changing (document edits, layout). */
  revision?: unknown;
  /** Position pins with transforms and keep their world anchors until `place` or `revision` changes. */
  screenTransform?: boolean;
  /** Pins past the surface's edges become "More comments" tabs at that edge (default: on). */
  piles?: boolean;
  /** Bars over the surface's edges (px): a toolbar at its top or its bottom, which the tabs keep clear of. */
  insets?: { top?: number; bottom?: number };
  /**
   * Boxes on the surface (px) that pins must not sit under, such as a zoom bar: a pin there (but the open thread's)
   * joins the tab at the nearer of the top and bottom edges.
   */
  avoid?(): readonly Box[];
  /** The colour a person has in this artifact, for the fill of their numbered pins; default: the one their name always gets. */
  authorColor?(name: string): string | undefined;
}

interface Anchored<A> {
  key: string;
  thread: CommentThread | null;
  anchor: A;
  state: AnchorState;
  world: Point;
}






/** Per controller, how many messages of each thread the viewer has seen (its card open), for the new-activity dot. */
const seenBy = new WeakMap<object, Map<string, number>>();

/** Threads with messages the viewer has not seen: what was there when the page first had threads counts as seen. */
function useFresh<A>(comments: CommentsController<A>, threads: readonly CommentThread[], active: string | null): (thread: CommentThread) => boolean {
  let seen = seenBy.get(comments);
  if (!seen) {
    seen = new Map();
    seenBy.set(comments, seen);
  }
  const counts = seen;
  if (counts.size === 0 && threads.length > 0) for (const thread of threads) counts.set(thread.id, thread.messages.length);
  const open = active ? threads.find((t) => t.id === active) : undefined;
  if (open) counts.set(open.id, open.messages.length);
  return (thread) => thread.id !== active && thread.messages.length > (counts.get(thread.id) ?? 0) && thread.messages.at(-1)?.author.name !== comments.viewerName();
}

export function CommentPins<A>({ comments, hideIdle = false, camera, viewport, place, highlight, anchorAt, movable, onMove, agent, revision, screenTransform = false, piles = true, insets, avoid, authorColor }: CommentPinsProps<A>): ReactNode {
  const canMove = movable !== false && Boolean(anchorAt || onMove);
  const present = useAuthorColor();
  const movableThread = (thread: CommentThread): boolean => canMove && (typeof movable !== 'function' || movable(thread));
  const available = comments.store((s) => s.available);
  const threads = comments.store((s) => s.threads);
  const active = comments.store((s) => s.active);
  const draft = comments.store((s) => s.draft);
  const parked = comments.store((s) => s.parked);
  const on = comments.store((s) => s.on);
  const showResolved = comments.store((s) => s.showResolved);
  const listOpen = comments.store((s) => s.listOpen);
  // A dragged pin's offset from its place.
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const fresh = useFresh(comments, threads, active);
  const layouts = useMemo(() => new Map(threads.map((thread) => [thread.id, pinLayout(thread)])), [threads]);
  const annotate = comments.annotate;
  const shownMarks = annotate ? annotate.store((s) => s.shown) : null;
  const draftHistory = annotate ? annotate.store((s) => s.history) : null;

  const placementCamera = screenTransform ? null : camera;
  const anchored = useMemo((): Anchored<A>[] => {
    if (!available) return [];
    const out: Anchored<A>[] = [];
    for (const thread of threads) {
      if (thread.messages.length === 0 || (hideIdle && !on && active !== thread.id)) continue;
      if (thread.status !== 'open' && !showResolved && thread.id !== active) continue;
      // On the whole artifact: no pin (its card opens by the list, or where the type puts it).
      if (comments.isWhole(thread)) continue;
      const anchor = comments.anchorOf(thread);
      const at = place(anchor);
      if (at) out.push({ key: thread.id, thread, anchor, state: at.state, world: at.world });
    }
    if (draft !== null && !comments.isWholeAnchor(draft)) {
      const at = place(draft);
      if (at) out.push({ key: 'draft', thread: null, anchor: draft, state: at.state, world: at.world });
    }
    if (parked !== null) {
      const at = place(parked.anchor);
      if (at) out.push({ key: 'parked', thread: null, anchor: parked.anchor, state: at.state, world: at.world });
    }
    return out;
  }, [available, threads, active, draft, parked, showResolved, place, revision, comments, placementCamera, hideIdle, on]);

  const focusKey = draft !== null ? 'draft' : active;
  const focusedAnchor = anchored.find((p) => p.key === focusKey)?.anchor;
  const cachedHighlight = useMemo(() => screenTransform && focusedAnchor !== undefined ? highlight?.(focusedAnchor) : null, [screenTransform, focusedAnchor, highlight, place, revision]);

  if (!available) return null;
  if (!on && !active && draft === null && anchored.length === 0) return null;

  const placed = anchored.map((p) => ({ ...p, screen: toScreenPoint(camera, p.world) }));
  const focus = placed.find((p) => p.key === focusKey);
  const lit = screenTransform ? cachedHighlight : focus && highlight ? highlight(focus.anchor) : null;
  const pinned = placed.filter((p) => p.thread);

  const bars = piles ? (avoid?.() ?? []) : [];
  const widthOf = (thread: CommentThread | null): number => (thread ? layouts.get(thread.id)!.width : PIN);
  const covered = bars.length === 0 ? undefined : pinsUnderBars(
    pinned.filter((p) => p.key !== active).map((p) => {
      const width = widthOf(p.thread);
      return { id: p.key, ...pinBox(p.screen, viewport, width), width };
    }),
    bars,
    PIN,
    viewport.height,
  );
  const pileSet = piles
    ? edgePiles({
        points: pinned.map((p) => ({ id: p.key, x: p.screen.x, y: p.screen.y })),
        openId: active,
        box: { left: 0, top: 0, width: viewport.width, height: viewport.height },
        top: 0,
        floor: insets?.top ?? 0,
        foot: insets?.bottom ? insets.bottom + 8 : 0,
        reserveRight: listOpen ? ALL_COMMENTS_RIGHT : 0,
        covered,
      })
    : null;
  // The pencil and set-aside draft stay clear of the same number badges as a saved comment.
  const shown = placed.filter((p) => !p.thread || !pileSet?.piled.has(p.key)).map((p) => ({ ...p, box: pinBox(p.screen, viewport, widthOf(p.thread)) }));
  const numbered = shown.some((p) => p.thread && threadNumber(p.thread) !== undefined);
  const stacked = stackPins(
    shown.map((p) => ({ id: p.key, x: p.box.left, y: p.box.top, w: widthOf(p.thread) })),
    viewport.width,
    PIN,
    numbered ? PIN_STACK_GAP : undefined,
  );
  const positioned = shown.map((p) => {
    const move = drag?.id === p.key ? drag : null;
    const left = p.box.left + (stacked.get(p.key) ?? 0) + (move?.x ?? 0);
    return { ...p, box: { ...p.box, left, top: p.box.top + (move?.y ?? 0) } };
  });
  // The marks of the open thread and of a hovered pin, drawn where their anchor is now.
  const marked = annotate
    ? [active, shownMarks]
        .filter((id, i, all): id is string => id !== null && all.indexOf(id) === i)
        .map((id) => threads.find((t) => t.id === id))
        .map((thread) => (thread ? annotate.view(thread) : null))
        .filter((view) => view?.kind === 'marks')
    : [];
  const select = (id: string | null): void => comments.store.getState().setActive(id);
  const waiting = positioned.find((p) => p.key === 'parked');
  const writing = positioned.find((p) => p.key === 'draft');
  const open = focus?.thread ? positioned.find((p) => p.key === focus.key) : undefined;
  // The boxes of the marks the open card and the composer are about, as drawn now.
  const asCard = (box: AnnotationBox | null): CardBox | null => (box ? { left: box.x, top: box.y, width: box.w, height: box.h } : null);
  const openView = open?.thread && annotate ? annotate.view(open.thread) : null;
  const openMarks = openView?.kind === 'marks' ? asCard(marksBounds(openView.marks)) : null;
  const draftMarks = annotate && draftHistory && draftHistory.present.length > 0 ? asCard(marksBounds(draftHistory.present.map((mark) => markToScreen(mark, annotate.camera())))) : null;

  return (
    <>
      {marked.length > 0 ? (
        <div data-comment-marks="" className="pointer-events-none absolute inset-0 z-[3]">
          <MarksCanvas draw={(ctx) => drawMarks(ctx, marked.flatMap((view) => (view?.kind === 'marks' ? view.marks : [])))} />
        </div>
      ) : null}
      {lit ? (
        // An area is drawn as it was dragged (dashed); an element, a board or a note gets the hover ring.
        <div
          data-comment-target=""
          className={cn('pointer-events-none absolute', !lit.area && 'rounded')}
          style={{ ...screenBox(camera, lit), transform: lit.rotate ? `rotate(${lit.rotate}deg)` : undefined, border: lit.area ? `1px dashed ${COMMENT_TARGET}` : `1.5px solid ${COMMENT_TARGET}` }}
        />
      ) : null}
      <CommentsLayer
        className="pointer-events-none absolute inset-0 z-[3]"
        mark="data-comment-layer"
        onEscape={() => {
          const state = comments.store.getState();
          if (state.draft !== null || state.active) {
            state.setDraft(null);
            state.setActive(null);
            return true;
          }
          return false;
        }}
      >
        {positioned.map((p) => {
          const thread = p.thread;
          if (!thread) return null;
          return (
            <ThreadPin
              key={p.key}
              comments={comments}
              thread={thread}
              box={p.box}
              layout={layouts.get(p.key)!}
              agent={agent}
              fresh={fresh(thread)}
              authorColor={authorColor ?? present}
              expanded={active === thread.id}
              detached={p.state === 'detached'}
              onDrag={(delta) => setDrag(delta ? { id: thread.id, ...delta } : null)}
              movable={movableThread(thread)}
              screenTransform={screenTransform}
              onDrop={(delta) => {
                const screen = { x: p.screen.x + delta.x, y: p.screen.y + delta.y };
                if (onMove) onMove(thread.id, screen);
                else if (anchorAt) void comments.move(thread.id, anchorAt(toWorldPoint(camera, screen)));
              }}
            />
          );
        })}
        {pileSet ? (
          <div style={{ display: 'contents', pointerEvents: 'auto' }}>
            <EdgePiles
              piles={pileSet}
              onOpen={(id) => {
                const thread = threads.find((t) => t.id === id);
                if (thread) comments.show(thread);
              }}
            />
          </div>
        ) : null}
        {open ? (
          <CommentPopover key={open.key} pin={open.box} viewport={viewport} marks={openMarks} bands={insets} avoid={avoid?.()} onEscape={() => select(null)}>
            {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={open.thread!} state={open.state} maxHeight={maxHeight} />}
          </CommentPopover>
        ) : null}
        {waiting && parked ? (
          <PinButton
            pin={waiting.box}
            parked
            screenTransform={screenTransform}
            label={uiText('Your draft comment')}
            onClick={() => comments.store.getState().setDraft(parked.anchor)}
          />
        ) : null}
        {writing && draft !== null ? (
          <>
            <PinButton pin={writing.box} draft screenTransform={screenTransform} label={uiText('New comment')} />
            <CommentPopover pin={writing.box} viewport={viewport} marks={draftMarks} bands={insets} avoid={avoid?.()} onEscape={() => comments.store.getState().setDraft(null)}>
              {() => <CommentComposer comments={comments} agent={agent} anchor={draft} />}
            </CommentPopover>
          </>
        ) : null}
      </CommentsLayer>
    </>
  );
}

/** One thread's pin: a click opens its card, a drag moves the thread. */
function ThreadPin<A>({
  comments,
  thread,
  box,
  layout,
  agent,
  fresh,
  authorColor,
  expanded,
  detached,
  movable,
  screenTransform,
  onDrag,
  onDrop,
}: {
  comments: CommentsController<A>;
  thread: CommentThread;
  box: PinBox;
  layout: PinLayout;
  agent: AgentBadge;
  fresh: boolean;
  authorColor?: (name: string) => string | undefined;
  expanded: boolean;
  detached: boolean;
  movable: boolean;
  screenTransform: boolean;
  onDrag(delta: Point | null): void;
  onDrop(delta: Point): void;
}): ReactNode {
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  /** The last press was a drag: the click that follows it does nothing. */
  const dragged = useRef(false);
  const resolved = thread.status === 'resolved';
  const n = threadNumber(thread);
  const first = thread.messages[0];
  const author = first ? authorName(first, agent) : '';
  const face: PinFace | undefined =
    n === undefined
      ? undefined
      : { n, colors: pinColors(thread, authorColor), initial: initials(author, 1), agent: first?.author.kind === 'agent', resolved, fresh };
  const numberedLabel = n === undefined ? undefined : annotateWord(resolved ? 'pinResolved' : fresh ? 'pinFresh' : 'pinOpen', thread.label, n, author);
  const dropUnmoved = (): void => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return;
    // A click that still arrives belongs to the drag, as after a drop.
    dragged.current = true;
    onDrag(null);
  };
  return (
    <PinButton
      pinId={thread.id}
      pin={box}
      screenTransform={screenTransform}
      avatar={face && layout.body === PIN ? undefined : threadAvatar(layout, agent, authorColor)}
      body={layout.body}
      activity={commentActivity(thread)}
      face={face}
      expanded={expanded}
      faded={detached}
      label={numberedLabel ?? (resolved ? uiFormat`Comment: ${thread.label} (resolved)` : uiFormat`Comment: ${thread.label}`)}
      title={detached ? uiText('What this comment was on is gone') : face ? pinTooltip(thread, author) : thread.label}
      onPointerEnter={() => comments.annotate?.setShown(thread.id)}
      onPointerLeave={() => comments.annotate?.setShown(null)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        press.current = { x: event.clientX, y: event.clientY, moved: false };
        dragged.current = false;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // no capturable pointer
        }
      }}
      onPointerMove={(event) => {
        const p = press.current;
        if (!p || !movable || !comments.canResolve(thread)) return;
        const dx = event.clientX - p.x;
        const dy = event.clientY - p.y;
        if (!p.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        p.moved = true;
        onDrag({ x: dx, y: dy });
      }}
      onPointerUp={(event) => {
        const p = press.current;
        press.current = null;
        if (!p?.moved) return;
        dragged.current = true;
        onDrag(null);
        onDrop({ x: event.clientX - p.x, y: event.clientY - p.y });
      }}
      // A drag the browser takes away (a cancelled touch, capture lost to another element) puts the pin back unmoved.
      onPointerCancel={() => dropUnmoved()}
      onLostPointerCapture={() => dropUnmoved()}
      onClick={(event) => {
        const wasDrag = dragged.current;
        dragged.current = false;
        // Only the click that ends a drag is the drag's: Enter or Space on the pin (no pointer, `detail` 0) opens it.
        if (wasDrag && event.detail !== 0) return;
        const state = comments.store.getState();
        state.setActive(state.active === thread.id ? null : thread.id);
      }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* A thread's card                                                             */
/* -------------------------------------------------------------------------- */


function useFollowReplies(region: RefObject<HTMLDivElement | null>, thread: CommentThread) {
  const follow = useRef<{ after: string | undefined; at: number } | null>(null);
  useLayoutEffect(() => {
    const f = follow.current;
    const el = region.current;
    if (!f || !el) return;
    el.scrollTop = el.scrollHeight;
    const newest = thread.messages.at(-1);
    if (newest && newest.id !== f.after && newest.author.kind === 'agent') {
      const item = [...el.querySelectorAll('[data-cds-part="comment"]')].at(-1);
      const over = item ? el.getBoundingClientRect().top - item.getBoundingClientRect().top : 0;
      if (over > 0) {
        el.scrollTop -= over;
        follow.current = null;
        return;
      }
    }
    f.at = el.scrollTop;
  });
  const stop = (): void => {
    follow.current = null;
  };
  return {
    start: () => {
      follow.current = { after: thread.messages.at(-1)?.id, at: 0 };
    },
    regionProps: {
      onPointerDownCapture: stop,
      onWheelCapture: (event: WheelEvent<HTMLElement>) => {
        if (event.deltaY < 0) stop();
      },
      onScroll: (event: UIEvent<HTMLElement>) => {
        const el = event.currentTarget;
        const f = follow.current;
        if (f && Math.abs(el.scrollTop - f.at) > 2 && el.scrollHeight - el.scrollTop - el.clientHeight > 2) stop();
      },
    },
  };
}

export interface ThreadCardProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  thread: CommentThread;
  /** How its anchor resolves (default: asked of the controller); a note under the first comment says what changed. */
  state?: AnchorState;
  /** The comments scroll past this height; the reply box stays under them. */
  maxHeight?: number;
  /** The close button (default: closes the card). */
  onClose?(): void;
}

export function ThreadCard<A>(props: ThreadCardProps<A>): ReactNode {
  return (
    <InLayer>
      <ThreadCardBody {...props} />
    </InLayer>
  );
}

function ThreadCardBody<A>({ comments, agent, thread, state, maxHeight, onClose }: ThreadCardProps<A>): ReactNode {
  const { uiText, uiFormat, lang } = useControlLabels();
  const present = useAuthorColor();
  const [confirming, setConfirming] = useState(false);
  // What is being edited and what is on its way live in the store: the panel's composer waits for them.
  const editing = comments.store((s) => (s.editing?.thread === thread.id ? s.editing : null));
  const deleting = comments.store((s) => s.writing.includes(`delete:${thread.id}`));
  const replying = comments.store((s) => s.writing.includes(`reply:${thread.id}`));
  const saving = comments.store((s) => editing !== null && s.writing.includes(`edit:${editing.message}`));
  const setEditing = (next: { id: string; send: boolean; changed?: boolean } | null): void =>
    comments.store.getState().setEditing(next && { thread: thread.id, message: next.id, send: next.send, changed: next.changed ?? false });
  // An edit ends with its card.
  useEffect(
    () => () => {
      const state = comments.store.getState();
      if (state.editing?.thread === thread.id) state.setEditing(null);
    },
    [comments, thread.id],
  );
  const change = comments.store((s) => s.statusChange);
  const nameId = useId();
  const region = useRef<HTMLDivElement>(null);
  const follow = useFollowReplies(region, thread);
  const draft = comments.store((s) => s.replies[thread.id]) ?? { text: '', send: false };
  const sendable = comments.canSendToAgent() && agent.available;
  const commenting = comments.canComment();
  const canResolve = comments.canResolve(thread);
  const [top, ...replies] = thread.messages;
  const mentions = useMentionsSpec(comments, agent, sendable);
  const editMentions = useMentionsSpec(comments, agent, sendable, thread.messages.find((m) => m.id === editing?.message)?.to);
  if (!top) return null;
  const close = onClose ?? (() => comments.store.getState().setActive(null));
  const note = comments.stateNote(state ?? comments.stateOf(comments.anchorOf(thread)));
  const sendLabel = uiFormat`Send to ${agent.name}`;
  const deliveryNote = comments.deliveryNote?.(thread);
  const working: WorkingState | undefined = commentActivity(thread);
  const setDraft = (next: { text: string; send: boolean }): void => comments.store.getState().setReply(thread.id, next);
  const editItem = (message: CommentMessage): MenuItemSpec[] =>
    comments.canEdit(message.author) ? [{ label: uiText('Edit'), icon: 'Edit', onSelect: () => setEditing({ id: message.id, send: false }) }] : [];
  const topItems: MenuItemSpec[] = [
    ...editItem(top),
    ...(comments.canRemove(thread) ? [{ label: uiText('Delete thread'), icon: 'Trash' as const, variant: 'danger' as const, onSelect: () => setConfirming(true) }] : []),
  ];
  /** The edit box in place of a message's text, while it is the one being edited. */
  const editor = (message: CommentMessage): ReactNode =>
    editing?.message === message.id ? (
      <EditField
        key={message.id}
        savedValue={message.text}
        busy={saving}
        mentions={editMentions}
        sendBox={sendable ? { label: sendLabel, checked: editing.send, onCheckedChange: (send) => setEditing({ id: editing.message, send, changed: editing.changed }) } : undefined}
        onChanged={(changed) => {
          const now = comments.store.getState().editing;
          if (now?.message === message.id && now.changed !== changed) comments.store.getState().setEditing({ ...now, changed });
        }}
        onCancel={() => setEditing(null)}
        onSave={(text, { send, to }) => {
          // A message that went to the agent keeps saying so.
          const named = message.to?.includes(AGENT_KEY) && !to.includes(AGENT_KEY) ? [AGENT_KEY, ...to] : to;
          void comments.edit(thread.id, message.id, text, { send: sendable && send, to: named }).then((saved) => {
            if (saved && comments.store.getState().editing?.message === message.id) setEditing(null);
          });
        }}
      />
    ) : undefined;

  const canPastePicture = Boolean(comments.capability()?.asset);
  const replyPicture = usePastedPicture(canPastePicture);

  return (
    <CommentCard
      expanded
      active
      onClose={close}
      labelledBy={nameId}
      maxHeight={maxHeight}
      scrollRef={region}
      scrollProps={follow.regionProps}
      className="min-h-0 flex-1"
      reply={
        commenting && (
          <ReplyField>
            <CdsComposer
              label={uiText('Reply')}
              placeholder={thread.status === 'resolved' ? uiText('Reply to reopen\u2026') : sendable && draft.send ? uiText('What do you want to edit?') : undefined}
              value={draft.text}
              onChange={(text) => setDraft({ ...draft, text })}
              sendBox={sendable ? { label: sendLabel, checked: draft.send, onCheckedChange: (send) => setDraft({ ...draft, send }) } : undefined}
              mentions={mentions}
              busy={replying || replyPicture.state.status === 'busy'}
              allowEmpty={replyPicture.state.status === 'ready'}
              extra={<PastedPicturePreview state={replyPicture.state} onRemove={replyPicture.clear} />}
              onPasteImage={canPastePicture ? replyPicture.attach : undefined}
              onSubmit={(text, { send, to }) => {
                follow.start();
                const annotation = replyPicture.state.status === 'ready' ? referenceAnnotation(replyPicture.state.upload) : undefined;
                void comments.reply(thread.id, text, { send: sendable && send, to, ...(annotation ? { annotation } : {}) }).then((ok) => {
                  if (ok) replyPicture.clear();
                });
              }}
              onCancel={close}
            />
          </ReplyField>
        )
      }
    >
      <Comment
        nameId={nameId}
        authorName={authorName(top, agent)}
        agent={top.author.kind === 'agent'}
        colors={authorColors(top.author.name, top.author.kind === 'agent', present)}
        timestamp={threadNumber(thread) !== undefined ? `#${threadNumber(thread)} \xb7 ${commentTime(top.at, undefined, lang)}` : commentTime(top.at, undefined, lang)}
        footnote={note ?? undefined}
        editor={editor(top)}
        confirm={
          confirming ? (
            <DeleteConfirm
              busy={deleting}
              onCancel={() => setConfirming(false)}
              onDelete={() => void comments.remove(thread.id)}
            />
          ) : undefined
        }
        actions={
          canResolve || topItems.length > 0 ? (
            <Actions>
              {canResolve ? (
                <ResolveAction
                  resolved={thread.status === 'resolved'}
                  disabled={change !== null}
                  onResolve={() => void comments.resolve(thread.id, true)}
                />
              ) : null}
              <MoreMenu
                items={topItems}
                disabled={change !== null && change.id !== thread.id}
                waitReason={change?.id === thread.id ? uiText(WAIT_FOR_STATUS_CHANGE) : undefined}
              />
            </Actions>
          ) : undefined
        }
      >
        {messageText(top, agent)}
        <AnnotationAttachment comments={comments} thread={thread} message={top} />
      </Comment>
      {replies.length > 0 || working || deliveryNote ? (
        <Replies>
          {replies.map((message) => (
            <Comment
              key={message.id}
              authorName={authorName(message, agent)}
              agent={message.author.kind === 'agent'}
              colors={authorColors(message.author.name, message.author.kind === 'agent', present)}
              timestamp={commentTime(message.at, undefined, lang)}
              editor={editor(message)}
              actions={
                comments.canEdit(message.author) ? (
                  <Actions>
                    <MoreMenu items={editItem(message)} />
                  </Actions>
                ) : undefined
              }
            >
              {messageText(message, agent)}
              <AnnotationAttachment comments={comments} thread={thread} message={message} />
            </Comment>
          ))}
          {working ? (
            <Comment authorName={agent.name} agent working={working} footnote={working === 'queued' ? queuedNote(agent, { uiText, uiFormat }) : thread.agent?.drafted ? (lang ? uiText('In the conversation, for you to send') : draftedText(agent.name).label) : uiText('Working\u2026')}>
              <SessionLine session={agent.session} />
            </Comment>
          ) : null}
          {deliveryNote ? <p role="status" className="text-caption text-secondary">{deliveryNote}</p> : null}
        </Replies>
      ) : null}
    </CommentCard>
  );
}

/** Where the agent works on a thread: the session in its app, the model and its effort ({@link agentSessionLine}). */
function SessionLine({ session }: { session: AgentSessionInfo | undefined }): ReactNode {
  const line = agentSessionLine(session, useControlLabels());
  if (!line) return null;
  return (
    <span data-agent-session="" title={line.tip} className="block truncate text-caption text-[color:var(--cds-text-stays-secondary,var(--cds-text-muted))]">
      {line.text}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* The new comment's composer                                                  */
/* -------------------------------------------------------------------------- */

export interface CommentComposerProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  /** What the new thread is on. */
  anchor: A;
  /** Escape and Cancel (default: drops the draft). */
  onCancel?(): void;
}


export function CommentComposer<A>(props: CommentComposerProps<A>): ReactNode {
  return (
    <InLayer>
      <ComposerBody {...props} />
    </InLayer>
  );
}

function ComposerBody<A>({ comments, agent, anchor, onCancel }: CommentComposerProps<A>): ReactNode {
  const { uiText, uiFormat } = useControlLabels();
  const text = comments.store((s) => s.draftText);
  const send = comments.store((s) => s.sendNew);
  const busy = comments.store((s) => s.writing.includes('new'));
  const field = useRef<HTMLTextAreaElement>(null);
  const sendable = comments.canSendToAgent() && agent.available;
  const mentions = useMentionsSpec(comments, agent, sendable);
  const tools = comments.annotate;
  // Each "Write comment" press, also with the composer already open, puts focus in the field, after its words.
  const compose = tools ? tools.store((s) => s.compose) : 0;
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, [anchor, compose]);
  const cancel = (): void => (onCancel ? onCancel() : comments.store.getState().setDraft(null));
  // On the whole artifact (the panel's composer): no line saying what it is on.
  const whole = comments.isWholeAnchor(anchor);
  // The marks of the comment being written (in the space showing) go with it; not with one on the whole artifact.
  const history = tools ? tools.store((s) => s.history) : null;
  const picture = tools ? tools.store((s) => s.picture) : null;
  const annotate = whole ? undefined : tools;
  const marks = history && annotate ? annotate.marks().length : 0;
  const taking = picture?.status === 'busy';
  const canPastePicture = Boolean(comments.capability()?.asset) && marks === 0;
  const pasted = usePastedPicture(canPastePicture);
  const extra =
    annotate && annotate.ready() && (picture?.status === 'busy' || picture?.status === 'failed') ? (
      <ComposerPicture annotate={annotate} picture={picture} />
    ) : (
      <PastedPicturePreview state={pasted.state} onRemove={pasted.clear} />
    );
  return (
    <CdsComposer
      textareaRef={field}
      context={whole ? undefined : comments.labelOf(anchor)}
      contextAction={annotate && annotate.ready() ? <MarkButton annotate={annotate} count={marks} /> : undefined}
      {...(whole ? { placeholder: uiText('Add a comment'), label: uiText('Add a comment') } : {})}
      value={text}
      onChange={(next) => comments.store.getState().setDraftText(next)}
      sendBox={sendable ? { label: uiFormat`Send to ${agent.name}`, checked: send, onCheckedChange: (on) => comments.store.getState().setSendNew(on) } : undefined}
      mentions={mentions}
      busy={busy || taking || pasted.state.status === 'busy'}
      allowEmpty={marks > 0 || pasted.state.status === 'ready'}
      extra={extra}
      onPasteImage={canPastePicture ? pasted.attach : undefined}
      onSubmit={(body, how) => {
        if (busy || taking || pasted.state.status === 'busy') return;
        const options = { send: sendable && how.send, to: how.to };
        if (annotate && marks > 0) void annotate.post(anchor, body, options);
        else {
          const annotation = pasted.state.status === 'ready' ? referenceAnnotation(pasted.state.upload) : undefined;
          void comments.create(anchor, body, { ...options, ...(annotation ? { annotation } : {}) }).then((ok) => {
            if (ok) pasted.clear();
          });
        }
      }}
      onCancel={cancel}
    />
  );
}

type PastedPictureState =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'ready'; upload: AnnotationPictureUpload; previewUrl: string }
  | { status: 'error'; message: string };

/** Holds one clipboard-pasted reference image in a comment composer, revoking its preview URL when cleared or unmounted. */
function usePastedPicture(enabled: boolean): { state: PastedPictureState; attach(file: Blob): void; clear(): void } {
  const [state, setState] = useState<PastedPictureState>({ status: 'idle' });
  const previewRef = useRef<string | null>(null);
  const seqRef = useRef(0);
  const revoke = (): void => {
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
      previewRef.current = null;
    }
  };
  useEffect(() => () => revoke(), []);
  useEffect(() => {
    if (!enabled) {
      seqRef.current++;
      revoke();
      setState({ status: 'idle' });
    }
  }, [enabled]);
  const clear = (): void => {
    seqRef.current++;
    revoke();
    setState({ status: 'idle' });
  };
  const attach = (file: Blob): void => {
    if (!enabled) return;
    const seq = ++seqRef.current;
    revoke();
    setState({ status: 'busy' });
    void encodePastedPicture(file).then(
      (upload) => {
        if (seq !== seqRef.current) return;
        const previewUrl = URL.createObjectURL(file);
        previewRef.current = previewUrl;
        setState({ status: 'ready', upload, previewUrl });
      },
      (error: unknown) => {
        if (seq !== seqRef.current) return;
        setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      },
    );
  };
  return { state, attach, clear };
}

/** Shows the pasted reference image thumbnail inside a composer, with a remove button. */
function PastedPicturePreview({ state, onRemove }: { state: PastedPictureState; onRemove(): void }): ReactNode {
  if (state.status === 'idle') return null;
  if (state.status === 'busy') {
    return (
      <div data-comment-pasted-picture="" className="mb-sm">
        <span role="status" className="text-caption text-secondary">
          {annotateWord('capturing')}
        </span>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div data-comment-pasted-picture="" className="mb-sm flex items-center justify-between gap-sm">
        <span role="alert" className="text-caption text-secondary">
          {state.message}
        </span>
        <Button variant="ghost" iconOnly icon="X" aria-label={annotateWord('close')} onClick={onRemove} />
      </div>
    );
  }
  return (
    <div data-comment-pasted-picture="" className="mb-sm flex items-start gap-sm">
      <span className="block overflow-hidden rounded border bg-surface-1" style={{ aspectRatio: `${state.upload.width} / ${state.upload.height}`, maxHeight: 96, maxWidth: 160 }}>
        <img src={state.previewUrl} alt={annotateWord('pictureAlt')} className="block size-full object-contain" draggable={false} />
      </span>
      <Button variant="ghost" iconOnly icon="X" aria-label={annotateWord('close')} onClick={onRemove} />
    </div>
  );
}

/** The composer's "Add marks" (with marks, "Marks · 3"), at the right of its header: it goes back to marking. */
function MarkButton<A>({ annotate, count }: { annotate: NonNullable<CommentsController<A>['annotate']>; count: number }): ReactNode {
  return (
    <Button variant="ghost" data-comment-mark="" data-marks={count} className="-my-xs shrink-0" icon={<Icon name="Pen" size="sm" className="me-1 inline-flex" />} onClick={() => annotate.keepMarking()}>
      {count === 0 ? annotateWord('addMarks') : annotateWord('markCount', count)}
    </Button>
  );
}

/** While the picture of the marks is taken, a line saying so; when it could not be, "Try again" and "Post without picture". */
function ComposerPicture<A>({ annotate, picture }: { annotate: NonNullable<CommentsController<A>['annotate']>; picture: { status: string; error?: string } | null }): ReactNode {
  if (picture?.status !== 'busy' && picture?.status !== 'failed') return null;
  return (
    <div data-comment-marks-line="" className="mb-md flex flex-col gap-xs">
      {picture.status === 'busy' ? (
        <span role="status" className="text-caption text-secondary">
          {annotateWord('capturing')}
        </span>
      ) : (
        <div role="alert" className="flex flex-col gap-xs">
          <span className="text-caption text-danger">{annotateWord('captureFailed')}</span>
          <div className="flex flex-wrap justify-end gap-sm">
            <Button variant="secondary" onClick={() => void annotate.retry()}>
              {annotateWord('tryAgain')}
            </Button>
            <Button variant="primary" onClick={() => void annotate.postWithoutPicture()}>
              {annotateWord('postWithout')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The comments button                                                         */
/* -------------------------------------------------------------------------- */

export interface CommentsButtonProps<A> {
  comments: CommentsController<A>;
  /** The comment-mode key its tooltip names (default C). */
  shortcut?: string;
  /** The tooltips' side (default: below, for a bar at the top). */
  side?: 'top' | 'bottom';
}

export function CommentsButton<A>({ comments, shortcut = 'C', side = 'bottom' }: CommentsButtonProps<A>): ReactNode {
  const available = comments.store((s) => s.available);
  if (!available) return null;
  return (
    <CommentsLayer inline mark="data-comments-button">
      <ButtonBody comments={comments} shortcut={shortcut} side={side} />
    </CommentsLayer>
  );
}

function ButtonBody<A>({ comments, shortcut, side }: Required<CommentsButtonProps<A>>): ReactNode {
  const { uiText, uiFormat } = useControlLabels();
  const [menuOpen, setMenuOpen] = useLayerMenu();
  const count = comments.store((s) => openMessageCount(s.threads));
  const on = comments.store((s) => s.on);
  const panelOpen = comments.store((s) => s.listOpen);
  const waiting = !on && count > 0;
  const tip = on ? uiText('Done commenting') : count > 0 && !panelOpen ? uiFormat`Comment, ${count} open` : uiText('Comments');
  const setPanel = (open: boolean): void => {
    setMenuOpen(false);
    comments.store.getState().setListOpen(open);
  };
  const item: MenuItemSpec = panelOpen ? { label: uiText('Hide comments'), onSelect: () => setPanel(false) } : { label: uiText('Show all comments'), ...(count > 0 ? { name: uiFormat`Show all comments, ${count} open` } : {}), trailing: count, onSelect: () => setPanel(true) };
  return (
    <span className="flex shrink-0 items-center">
      {comments.canComment() ? (
        <Tooltip content={tip} shortcut={shortcut} side={side}>
          <Button
            variant="ghost"
            iconOnly
            tooltip={false}
            aria-label={uiText('Comments')}
            aria-pressed={on}
            icon={
              <span className="relative inline-flex">
                <Icon name={on ? 'CommentFilled' : 'Comment'} size="sm" />
                {waiting ? (
                  <span aria-hidden className="absolute rounded-full bg-fill-accent" style={{ top: -1, right: -2, width: 6, height: 6, boxShadow: '0 0 0 1.5px var(--cds-page-bg)' }} />
                ) : null}
              </span>
            }
            onClick={() => {
              if (!on) comments.store.getState().setOn(true);
              else if (comments.annotate) comments.annotate.requestClose();
              else comments.store.getState().setOn(false);
            }}
          />
        </Tooltip>
      ) : null}
      <Menu.Root open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
        <Tooltip content={uiText('More comment options')} disabled={menuOpen} side={side}>
          <Menu.Trigger
            render={
              <Button variant="ghost" aria-label={uiText('More comment options')} style={{ paddingInline: 2 }}>
                <Icon name="CaretDown" size="xs" />
              </Button>
            }
          />
        </Tooltip>
        <MenuPopup align="end">
          <MenuItems items={[item]} />
        </MenuPopup>
      </Menu.Root>
    </span>
  );
}
