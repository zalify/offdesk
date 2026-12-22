import { prefersReducedMotion, useReducedMotion } from '../kit/platform.ts';
import { clipBoxToShown } from '../grid/view-boxes.ts';
import * as ReactDOM from 'react-dom';
import type { GridPoint, PaneRect } from '../grid/geometry.ts';
import type { DrawnBox } from '../grid/view-boxes.ts';
import type { ViewOfLitCells } from '../grid/grid-drawing.tsx';
import type { PlaceOfLink } from '../shell/sheet-links.ts';
import type { ScrollAlongAxis } from '../grid/scrollbars.tsx';
import * as React from 'react';
/** The control points of a CSS cubic-bezier easing: x1, y1, x2, y2. */
export type CubicBezier = [number, number, number, number];
/** One stretch of a bounce, played from one stretch of the grid to the next. */
export interface BounceLeg {
  from: GridPoint;
  to: GridPoint;
  ms: number;
  curve: CubicBezier;
}
export type BounceLegTiming = Pick<BounceLeg, 'ms' | 'curve'>;
/** Something a bounce moves: the grid, or a margin beside it drawn as lying on it. */
export interface BouncedElement {
  liesOnGrid?: boolean;
  style: CSSStyleDeclaration;
  clientWidth: number;
  clientHeight: number;
  animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Animation;
}
/** How the grid stretches past its edges when scrolled or flung beyond them, and springs back. */
export interface OverscrollBounce {
  /** Takes back the stretch that a scroll toward the middle undoes, and returns the scroll that is left. */
  easedBy(delta: GridPoint): GridPoint;
  pulledBy(overscroll: GridPoint, delta: GridPoint): void;
  /** Springs back, or with `isAtOnce` drops the stretch without springing, and returns the way a fling should go after it. */
  letGo(isAtOnce?: boolean): GridPoint;
  bumpedAt(speed: GridPoint): void;
  /** Holds a spring back that is playing where it is now, as a press comes. */
  heldAgain(): void;
  /** The stretch the grid stood at when it was last held again. */
  heldAway: () => GridPoint;
}
interface BouncePlaying {
  legs: BounceLeg[];
  played: Animation[];
}
export function overscrollOnAxis({ by, most }: Pick<ScrollAlongAxis, 'by' | 'most'>, delta: number) {
  const beyond = by + delta - Math.min(Math.max(by + delta, 0), Math.max(most, 0));
  return delta > 0 ? Math.min(Math.max(beyond, 0), delta) : Math.max(Math.min(beyond, 0), delta);
}
export function easedProgress([x1, y1, x2, y2]: CubicBezier, progress: number) {
  let [low, high] = [0, 1];
  for (let step = 0; step < 24; step += 1) {
    const middle = (low + high) / 2;
    if (cubicBezierAt(x1, x2, middle) < progress) low = middle;
    else high = middle;
  }
  return cubicBezierAt(y1, y2, (low + high) / 2);
}
export function createOverscrollBounce(
  isOn: boolean,
  elementsOf: () => BouncedElement[],
  zoomOf: () => number,
  now: () => number,
  isMotionReduced: () => boolean = () => false,
): OverscrollBounce {
  if (!isOn) return INERT_OVERSCROLL_BOUNCE;
  let pulled = NO_STRETCH;
  let stretchHeldAway: GridPoint = NO_STRETCH;
  let playing: BouncePlaying | null = null;
  let pullSpeed = NO_STRETCH;
  const roomOf = () => {
    const [first] = elementsOf();
    return first === undefined
      ? NO_STRETCH
      : {
          x: first.clientWidth * zoomOf(),
          y: first.clientHeight * zoomOf(),
        };
  };
  const stretchOfPull = ({ x, y }: GridPoint) => ({
    x: -rubberBandOffset(x, roomOf().x),
    y: -rubberBandOffset(y, roomOf().y),
  });
  const stretchPlayingNow = () => {
    if (playing === null) return NO_STRETCH;
    const startTime = playing.played[0]?.startTime;
    let elapsed = typeof startTime === 'number' ? now() - startTime : 0;
    for (const { from, to, ms, curve } of playing.legs) {
      if (elapsed < ms) {
        const eased = easedProgress(curve, Math.max(elapsed, 0) / ms);
        return {
          x: from.x + (to.x - from.x) * eased,
          y: from.y + (to.y - from.y) * eased,
        };
      }
      elapsed -= ms;
    }
    playing = null;
    return NO_STRETCH;
  };
  const stopPlaying = () => {
    for (const animation of playing?.played ?? []) animation.cancel();
    playing = null;
  };
  const play = (legs: BounceLeg[]) => {
    stopPlaying();
    const duration = legs.reduce((total, { ms }) => total + ms, 0);
    const played = elementsOf().map((element) => {
      Object.assign(element.style, {
        translate: '',
        zIndex: '',
      });
      let offset = 0;
      const keyframes = legs.map(({ from, ms, curve }) => {
        const keyframe = {
          ...stretchStyle(from, element),
          offset,
          easing: `cubic-bezier(${curve.join(', ')})`,
        };
        offset += ms / duration;
        return keyframe;
      });
      return element.animate([...keyframes, stretchStyle(legs.at(-1)?.to ?? NO_STRETCH, element)], {
        duration,
      });
    });
    playing = {
      legs,
      played,
    };
  };
  const drawPulled = () => {
    stopPlaying();
    for (const element of elementsOf())
      Object.assign(
        element.style,
        {
          translate: '',
          zIndex: '',
        },
        isNoStretch(pulled) ? {} : stretchStyle(stretchOfPull(pulled), element),
      );
  };
  const holdAgain = () => {
    const stretch = stretchPlayingNow();
    if (!isStretchShown(stretch)) return NO_STRETCH;
    pulled = {
      x: pullOfRubberBandOffset(-stretch.x, roomOf().x),
      y: pullOfRubberBandOffset(-stretch.y, roomOf().y),
    };
    drawPulled();
    return stretch;
  };
  return {
    easedBy(delta: GridPoint) {
      holdAgain();
      const takenBack = {
        x: stretchTakenBack(delta.x, pulled.x),
        y: stretchTakenBack(delta.y, pulled.y),
      };
      if (isNoStretch(takenBack)) return delta;
      pulled = {
        x: pulled.x + takenBack.x,
        y: pulled.y + takenBack.y,
      };
      drawPulled();
      return {
        x: delta.x - takenBack.x,
        y: delta.y - takenBack.y,
      };
    },
    pulledBy(overscroll: GridPoint, delta: GridPoint) {
      pullSpeed = {
        x: pullSpeed.x * PULL_AXIS_DECAY + Math.abs(delta.x),
        y: pullSpeed.y * PULL_AXIS_DECAY + Math.abs(delta.y),
      };
      const pull = {
        x: pullSpeed.y >= pullSpeed.x * PULL_AXIS_DOMINANCE ? 0 : overscroll.x,
        y: pullSpeed.x >= pullSpeed.y * PULL_AXIS_DOMINANCE ? 0 : overscroll.y,
      };
      if (isNoStretch(pull) || elementsOf().length === 0) return;
      pulled = {
        x: pulled.x + pull.x,
        y: pulled.y + pull.y,
      };
      drawPulled();
    },
    letGo(isAtOnce = false) {
      [pullSpeed, stretchHeldAway] = [NO_STRETCH, NO_STRETCH];
      const wasPulled = !isNoStretch(pulled);
      const stretch = wasPulled ? stretchOfPull(pulled) : stretchPlayingNow();
      if (((pulled = NO_STRETCH), isAtOnce && (wasPulled || playing !== null))) drawPulled();
      else if (wasPulled)
        play([
          {
            from: stretch,
            to: NO_STRETCH,
            ...SPRING_BACK_LEG,
          },
        ]);
      return {
        x: flingAfterLetGo(stretch.x),
        y: flingAfterLetGo(stretch.y),
      };
    },
    bumpedAt(speed: GridPoint) {
      const bump = {
        x: bumpOffsetOfSpeed(speed.x),
        y: bumpOffsetOfSpeed(speed.y),
      };
      if (Math.hypot(bump.x, bump.y) < BUMP_MIN_PX || isMotionReduced() || isStretchShown(stretchPlayingNow())) return;
      play([
        {
          from: NO_STRETCH,
          to: bump,
          ...BUMP_OUT_LEG,
        },
        {
          from: bump,
          to: NO_STRETCH,
          ...SPRING_BACK_LEG,
        },
      ]);
    },
    heldAgain: () => void (stretchHeldAway = holdAgain()),
    heldAway: () => stretchHeldAway,
  };
}
export function useOverscrollBounce(gridRef: React.RefObject<HTMLElement | null>, zoomOf: () => number, isOn: boolean) {
  const bounce = React.useMemo(
    () =>
      createOverscrollBounce(
        isOn,
        () => {
          if (gridRef.current === null) return [];
          const withMargins = gridRef.current.closest('.sheet-with-group-margins');
          const margins = [...(withMargins?.querySelectorAll<HTMLElement>('.sheet-group-margin') ?? [])];
          return [
            gridRef.current,
            ...(withMargins?.querySelectorAll<HTMLElement>('.sheet-import-proposal > *') ?? []),
            ...margins.map(
              (margin) => ({
                liesOnGrid: true,
                style: margin.style,
                clientWidth: margin.clientWidth,
                clientHeight: margin.clientHeight,
                animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => margin.animate(keyframes, options),
              }),
            ),
          ];
        },
        zoomOf,
        bounceClockNow,
        prefersReducedMotion,
      ),
    [gridRef, zoomOf, isOn],
  );
  React.useEffect(() => {
    const letGo = () => void bounce.letGo();
    for (const type of ['blur', 'pagehide', 'resize']) window.addEventListener(type, letGo);
    document.addEventListener('visibilitychange', letGo);
    return () => {
      for (const type of ['blur', 'pagehide', 'resize']) window.removeEventListener(type, letGo);
      document.removeEventListener('visibilitychange', letGo);
    };
  }, [bounce]);
  return bounce;
}

/** A box by its key. */
export interface KeyedBox<Box extends PaneRect = PaneRect> {
  key: string;
  box: Box;
}
/** A hole in the veil over the grid, drawn at a strength while lit cells move. */
export interface HoleInVeil extends KeyedBox {
  strength: number;
}
/** A group of lit boxes drawn at a strength while they move. */
export interface LitShape {
  key: string;
  boxes: readonly KeyedBox<DrawnBox>[];
  strength: number;
}
/** How lit cells move to another place: the boxes grow or shrink into the new ones, or the old fade out as the new fade in. */
export type LitMotionKind = 'morph' | 'cross-fade';
/** How lit cells are drawn while they move. */
export interface LitCellsMotion {
  kind: LitMotionKind | null;
  shapes: LitShape[];
  holes: HoleInVeil[];
}
/** What lights cells up: the boxes lit, the tables lit with them, and where the grid is scrolled to. */
export interface LitCellsNow {
  place: PlaceOfLink | null;
  boxes: readonly KeyedBox<DrawnBox>[];
  tables: readonly KeyedBox[];
  view: ViewOfLitCells | null;
}
/** A move of lit cells from the boxes lit before. */
export interface LitCellsMove {
  kind: LitMotionKind;
  /** How far the box before stood from the box now, at the start of a morph. */
  by: PaneRect | null;
  leaving: readonly KeyedBox<DrawnBox>[];
  staying: ReadonlySet<string>;
  holesBefore: ReadonlyMap<string, HoleInVeil>;
  view: ViewOfLitCells;
}
export interface LitCellsState extends LitCellsNow {
  motion: LitCellsMove | null;
  /** How far along the move is, from 0 to 1. */
  part: number;
}
/** Where a popup stood on the page, and the side of its anchor it was put on. */
export interface PopupPlace {
  left: number;
  top: number;
  side: string;
}
/** A popup about to move with the cells it points at, and where it stood before. */
export interface PopupPlaceBefore {
  place: PlaceOfLink;
  find: () => HTMLElement | null;
  before: PopupPlace;
}
/** How far the grid scrolled between two views of the same sheet, or null when lit cells should not move with it. */
export function viewShiftOf(view: ViewOfLitCells, viewNow: ViewOfLitCells | null): GridPoint | null {
  if (viewNow === null || view.sheetId !== viewNow.sheetId || viewNow.isGliding) return null;
  let shift = {
    x: view.x - viewNow.x,
    y: view.y - viewNow.y,
  };
  return (shift.x === 0 && shift.y === 0) || !viewNow.isFrozen ? shift : null;
}

export function overscrollMotionOf({ boxes, tables, view, motion, part }: LitCellsState): LitCellsMotion {
  let shift = motion === null ? null : viewShiftOf(motion.view, view);
  if (motion === null || shift === null || !isZeroShift(shift) || (motion.by !== null && boxes.length !== 1)) {
    let holes = [...keyedShownBoxes(boxes, 'lit'), ...tables].map(withStrength(1));
    return {
      kind: null,
      shapes: [
        {
          key: 'lit',
          boxes,
          strength: 1,
        },
      ],
      holes,
    };
  }
  let eased = part <= 0 ? 0 : part >= 1 ? 1 : easedProgress(BOUNCE_EASING, part),
    left = 1 - eased,
    { kind, by, leaving, staying, holesBefore } = motion,
    boxesNow =
      by === null
        ? boxes
        : boxes.map(({ key, box }) => ({
            key,
            box: {
              ...box,
              left: box.left + Math.round(by.left * left),
              top: box.top + Math.round(by.top * left),
              width: box.width + Math.round(by.width * left),
              height: box.height + Math.round(by.height * left),
            },
          })),
    holesComing = by === null ? [...keyedShownBoxes(boxes, 'lit'), ...tables] : tables,
    keysComing = new Set(holesComing.map(({ key }) => key)),
    shapes = [
      {
        key: 'leaving',
        boxes: leaving,
        strength: left,
      },
      {
        key: 'staying',
        boxes: boxesNow.filter(({ key }) => staying.has(key)),
        strength: 1,
      },
      {
        key: 'lit',
        boxes: boxesNow.filter(({ key }) => !staying.has(key)),
        strength: by === null ? eased : 1,
      },
    ];
  return {
    kind,
    shapes: shapes.filter(({ boxes: shapeBoxes }) => shapeBoxes.length > 0),
    holes: [
      ...(by === null ? [] : keyedShownBoxes(boxesNow, 'lit').map(withStrength(1))),
      ...holesComing.map((hole) => {
        let strengthBefore = holesBefore.get(hole.key)?.strength ?? 0;
        return withStrength(strengthBefore + (1 - strengthBefore) * eased)(hole);
      }),
      ...Array.from(holesBefore.values()).flatMap(({ key, box, strength }) =>
        keysComing.has(key)
          ? []
          : [
              {
                key,
                box,
                strength: strength * left,
              },
            ],
      ),
    ],
  };
}

/** How lit cells move when the place lit changes: a morph from one box to another, a cross-fade, or none. */
export function motionAfterPlaceChange(before: LitCellsState, { boxes, tables, view }: LitCellsNow): LitCellsMove | null {
  let shift = before.view === null ? null : viewShiftOf(before.view, view);
  if (view === null || shift === null) return null;
  let drawnBefore = overscrollMotionOf(
      before.motion?.kind === 'cross-fade'
        ? {
            ...before,
            motion: null,
          }
        : before,
    ),
    boxesBefore = drawnBefore.shapes[0]?.boxes ?? [],
    isTableHoleKept = (key: string) => isZeroShift(shift) || tables.some((table) => table.key === key),
    holesKept = drawnBefore.holes.filter(({ key }) => !key.startsWith('lit ') && isTableHoleKept(key)).map((hole): [string, HoleInVeil] => [hole.key, hole]),
    stillMove: Omit<LitCellsMove, 'kind' | 'holesBefore'> = {
      by: null,
      leaving: [],
      staying: new Set<string>(),
      view,
    },
    [boxBefore, boxNow] = [boxesBefore[0]?.box, boxes[0]?.box];
  if (boxesBefore.length === 1 && boxes.length === 1 && boxBefore !== void 0 && boxNow !== void 0) {
    let shifted = shiftBox(boxBefore, shift);
    if (areBoxesSame(shifted, boxNow)) return null;
    if (
      areBoxesSame(shifted.showsIn, boxNow.showsIn) &&
      areBoxesSame(clipBoxToShown(shifted), shifted) &&
      areBoxesSame(clipBoxToShown(boxNow), boxNow)
    ) {
      let by = {
        left: shifted.left - boxNow.left,
        top: shifted.top - boxNow.top,
        width: shifted.width - boxNow.width,
        height: shifted.height - boxNow.height,
      };
      return {
        ...stillMove,
        kind: 'morph',
        by,
        holesBefore: new Map(holesKept),
      };
    }
  }
  if (!isZeroShift(shift)) return null;
  let unmoved = boxes.filter(hasSameBoxIn(boxesBefore));
  if (unmoved.length === boxes.length && boxesBefore.every(hasSameBoxIn(boxes))) return null;
  let moved = [...boxesBefore, ...boxes].filter((keyed) => !hasSameBoxIn(unmoved)(keyed)),
    staying = unmoved.some(({ box }) => moved.some((other) => doBoxesTouch(box, other.box))) ? [] : unmoved,
    holesOfBefore = [
      ...keyedShownBoxes(unmoved, 'lit'),
      ...keyedShownBoxes(
        boxesBefore.filter((keyed) => !hasSameBoxIn(unmoved)(keyed)),
        'was',
      ),
    ];
  return {
    ...stillMove,
    kind: 'cross-fade',
    leaving: boxesBefore.filter((keyed) => !hasSameBoxIn(staying)(keyed)),
    staying: new Set(staying.map(({ key }) => key)),
    holesBefore: new Map([...holesKept, ...holesOfBefore.map((hole): [string, HoleInVeil] => [hole.key, withStrength(1)(hole)])]),
  };
}

export function overscrollStateAfter(before: LitCellsState | null, now: LitCellsNow): LitCellsState {
  if (before !== null && before.place !== now.place)
    return {
      ...now,
      motion: motionAfterPlaceChange(before, now),
      part: 0,
    };
  let state = {
    ...now,
    motion: before?.motion ?? null,
    part: before?.part ?? 0,
  };
  return overscrollMotionOf(state).kind === null
    ? {
        ...state,
        motion: null,
      }
    : state;
}

/** Notes where a popup stands before the place it points at changes, for it to glide to where it goes with the lit cells. */
export function notePopupPlaceBefore(place: PlaceOfLink, find: () => HTMLElement | null) {
  let popup = find();
  popupPlaceBefore =
    popup === null || prefersReducedMotion()
      ? null
      : {
          place,
          find,
          before: popupPlaceOf(popup),
        };
}

/** Glides a popup from where it stood to where it is now, once it has moved; tries once more a frame later if it has not moved yet. */
export function animatePopupMove(
  { find, before }: Pick<PopupPlaceBefore, 'find' | 'before'>,
  startTime: number,
  isCancelled: () => boolean,
  isTriedAgain = !1,
) {
  requestAnimationFrame(() => {
    let popup = isCancelled() ? null : find();
    if (popup === null) return;
    let placeNow = popupPlaceOf(popup);
    if (!isTriedAgain && placeNow.left === before.left && placeNow.top === before.top)
      return animatePopupMove(
        {
          find,
          before,
        },
        startTime,
        isCancelled,
        !0,
      );
    let keyframes = popupMoveKeyframes(before, placeNow);
    if (keyframes === null) return;
    let animation = popup.animate(keyframes, {
      id: CARD_WITH_CELLS_LIT,
      duration: BOUNCE_DURATION_MS,
      easing: `cubic-bezier(${BOUNCE_EASING.join(', ')})`,
      fill: 'backwards',
    });
    animation.startTime = startTime;
    return;
  });
}

/** Moves lit cells when the place lit changes, and glides the popup that points at them along. */
export function useBounceAtEdges(litCells: LitCellsNow): LitCellsMotion {
  let isMotionReduced = useReducedMotion(),
    [state, setState] = React.useState<LitCellsState>(() => overscrollStateAfter(null, litCells));
  if (state.boxes !== litCells.boxes) setState(overscrollStateAfter(isMotionReduced ? null : state, litCells));
  else if (isMotionReduced && state.motion !== null)
    setState({
      ...state,
      motion: null,
    });
  let { motion, place } = state;
  return (
    React.useLayoutEffect(() => {
      let popupBefore = popupPlaceBefore?.place === place ? popupPlaceBefore : null;
      if (popupBefore !== null) popupPlaceBefore = null;
      if (motion === null) return;
      let startTime = performance.now(),
        isCancelled = !1;
      if (popupBefore !== null && motion.kind === 'morph') animatePopupMove(popupBefore, startTime, () => isCancelled);
      let step = () => {
          let part = (performance.now() - startTime) / BOUNCE_DURATION_MS;
          if (
            (ReactDOM.flushSync(() => {
              setState((stateNow) =>
                stateNow.motion !== motion
                  ? stateNow
                  : part < 1
                    ? {
                        ...stateNow,
                        part,
                      }
                    : {
                        ...stateNow,
                        motion: null,
                      },
              );
            }),
            part < 1 && !isCancelled)
          )
            frame = requestAnimationFrame(step);
        },
        frame = requestAnimationFrame(step);
      return () => {
        ((isCancelled = !0), cancelAnimationFrame(frame));
        for (let animation of popupBefore?.find()?.getAnimations() ?? []) if (animation.id === CARD_WITH_CELLS_LIT) animation.cancel();
      };
    }, [motion, place]),
    React.useMemo(() => overscrollMotionOf(state), [state])
  );
}
export const RUBBER_BAND_FACTOR = 0.5;
export const SPRING_BACK_LEG: BounceLegTiming = {
  ms: 500,
  curve: [0.45, 0.9, 0.45, 0.95],
};
export const BUMP_PX_PER_SPEED_SQUARED = 12.5;
export const BUMP_MAX_PX = 120;
export const BUMP_MIN_PX = 3;
export const BUMP_OUT_LEG: BounceLegTiming = {
  ms: 100,
  curve: [0, 0.6, 0.4, 1],
};
export const PULL_AXIS_DECAY = 0.7;
export const PULL_AXIS_DOMINANCE = 2;
export const STRETCH_SHOWN_PX = 2;
export const rubberBandOffset = (pull: number, room: number) =>
  room <= 0 ? 0 : Math.sign(pull) * (1 - 1 / ((Math.abs(pull) * RUBBER_BAND_FACTOR) / room + 1)) * room;
export const pullOfRubberBandOffset = (offset: number, room: number) =>
  room <= 0 || Math.abs(offset) >= room ? 0 : (Math.sign(offset) * (1 / (1 - Math.abs(offset) / room) - 1) * room) / RUBBER_BAND_FACTOR;
export const overscrollOf = (
  { rows, columns }: Record<'rows' | 'columns', Pick<ScrollAlongAxis, 'by' | 'most'>>,
  delta: GridPoint,
): GridPoint => ({
  x: columns.most <= 0 ? 0 : overscrollOnAxis(columns, delta.x),
  y: overscrollOnAxis(rows, delta.y),
});
export const cubicBezierAt = (p1: number, p2: number, t: number) =>
  3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3;
export const stretchTakenBack = (delta: number, pull: number) =>
  delta * pull < 0 ? Math.sign(delta) * Math.min(Math.abs(delta), Math.abs(pull)) : 0;
export const bumpOffsetOfSpeed = (speed: number) =>
  -Math.sign(speed) * Math.min(BUMP_PX_PER_SPEED_SQUARED * speed ** 2, BUMP_MAX_PX);
export const flingAfterLetGo = (stretch: number) => (Math.abs(stretch) > STRETCH_SHOWN_PX ? -Math.sign(stretch) : 0);
export const bounceClockNow = () => performance.now();
export const NO_STRETCH: GridPoint = {
  x: 0,
  y: 0,
};
export const isNoStretch = ({ x, y }: GridPoint) => x === 0 && y === 0;
export const isStretchShown = ({ x, y }: GridPoint) => Math.hypot(x, y) > STRETCH_SHOWN_PX;
export const stretchStyle = ({ x, y }: GridPoint, { liesOnGrid }: Pick<BouncedElement, 'liesOnGrid'>) => ({
  translate: `${x}px ${y}px`,
  ...(liesOnGrid && {
    zIndex: '1',
  }),
});
export const INERT_OVERSCROLL_BOUNCE: OverscrollBounce = {
  easedBy: (delta: GridPoint) => delta,
  pulledBy: () => {},
  letGo: () => NO_STRETCH,
  bumpedAt: () => {},
  heldAgain: () => {},
  heldAway: () => NO_STRETCH,
};

export const BOUNCE_DURATION_MS = 150;

export const BOUNCE_EASING: CubicBezier = [0.165, 0.84, 0.44, 1];

export const shiftBox = <Box extends PaneRect>(box: Box, { x, y }: GridPoint): Box => ({
  ...box,
  left: box.left + x,
  top: box.top + y,
});

export const isZeroShift = ({ x, y }: GridPoint): boolean => x === 0 && y === 0;

export const areBoxesSame = (box: PaneRect, other: PaneRect): boolean =>
  Math.abs(box.left - other.left) < 0.5 &&
  Math.abs(box.top - other.top) < 0.5 &&
  Math.abs(box.width - other.width) < 0.5 &&
  Math.abs(box.height - other.height) < 0.5;

export const hasSameBoxIn = (boxes: readonly KeyedBox[]) => (keyed: KeyedBox): boolean => boxes.some((other) => areBoxesSame(keyed.box, other.box));

export const doBoxesTouch = (box: PaneRect, other: PaneRect): boolean =>
  box.left <= other.left + other.width && other.left <= box.left + box.width && box.top <= other.top + other.height && other.top <= box.top + box.height;

export const keyedShownBoxes = (boxes: readonly KeyedBox<DrawnBox>[], prefix: string): KeyedBox[] =>
  boxes.map(({ key, box }) => ({
    key: `${prefix} ${key}`,
    box: clipBoxToShown(box),
  }));

export const withStrength =
  (strength: number) =>
  ({ key, box }: KeyedBox): HoleInVeil => ({
    key,
    box,
    strength,
  });

export const popupPlaceOf = (popup: HTMLElement): PopupPlace => {
  let { left, top } = popup.getBoundingClientRect();
  return {
    left,
    top,
    side: `${popup.dataset.side} ${popup.dataset.align}`,
  };
};

/** Keyframes that glide a popup from where it stood, or null when it went to another side of its anchor. */
export const popupMoveKeyframes = (before: PopupPlace, now: PopupPlace): Keyframe[] | null =>
  before.side !== now.side
    ? null
    : [
        {
          translate: `${before.left - now.left}px ${before.top - now.top}px`,
        },
        {},
      ];

/** The id of the glide of a popup that moves with the cells it points at. */
export const CARD_WITH_CELLS_LIT = 'card-with-cells-lit';

export let popupPlaceBefore: PopupPlaceBefore | null = null;
