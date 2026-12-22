import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import { Ellipsis } from 'lucide-react';
import { GridZoom } from './GridZoom.tsx';
import { maybeSession } from '../host/session.ts';
import { ToolButton, useExportAllowed } from '@openartifactsai/editor-kit/react';
import { isComposingKey, Menu, MenuItem, MenuSeparator } from '@openartifactsai/ui';
import { sameFilmView, shapeIdOfSize, type FilmView } from '@openartifactsai/motion-core';
import { filmSource, storedFilmDocuments } from '../host/live-film.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { ParkingLot, parkingPlace } from './film-pool.ts';
import { Follower } from './follower.ts';
import { fitGridHigh, GRID_CONTROLS, GRID_GAP, GRID_NAME_HEIGHT, GRID_RAIL_HEIGHT, GRID_MAX_LIVE, gridBoardWidth, gridBoards, liveBoards, reducedRatio, type GridBoard } from './grid.ts';
import { exportOf } from './grid-export.ts';
import { useHeld } from './held.ts';
import { pickView, viewDocuments } from './lens.ts';
import { rovingIndex } from './model.ts';
import { useVersions } from './store.ts';
import { useViewStill, useViewWash } from './stills.ts';
import { useCanChange, useStrip } from './use-strip.ts';
import { VersionGroupItems, ViewWash } from './ViewStrip.tsx';
import * as words from './words.ts';

/** Boards of the grid that went away, kept playing nothing out of sight in case they come back. */
const parkedBoards = new ParkingLot<HTMLElement, Follower>(parkingPlace);

interface LiveBoardProps {
  boardKey: string;
  view: FilmView;
  style: CSSProperties;
  onDuration: (duration: number) => void;
  /** Its turn to load among the grid's boards (lower first). */
  rank: () => number;
  /** Whether a board going away now may come back soon (the grid closes, or the board moves). */
  parks: () => boolean;
}

function LiveBoard({ boardKey, view, style, onDuration, rank, parks }: LiveBoardProps): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ rank, parks, onDuration });
  latest.current = { rank, parks, onDuration };
  // A layout effect: a board going away hands its player on while the player is still in the page.
  useLayoutEffect(() => {
    const element = host.current;
    if (element === null) return;
    const follower = parkedBoards.reuse(boardKey, element) ?? new Follower(element);
    const show = (): void => void follower.show(viewDocuments(storedFilmDocuments(), view), () => latest.current.rank());
    show();
    const stopFilm = filmSource.subscribe(show);
    const caughtUp = (): void => {
      const meta = follower.meta;
      if (meta !== null) latest.current.onDuration(meta.duration);
      const { time, playing, rate } = usePlayback.getState();
      follower.render(time, playing, rate);
    };
    const stopMeta = follower.onMeta(caughtUp);
    if (follower.meta !== null) caughtUp();
    const stopTime = usePlayback.subscribe((state) => follower.render(state.time, state.playing, state.rate));
    return () => {
      stopFilm();
      stopMeta();
      stopTime();
      if (follower.meta !== null && latest.current.parks()) {
        follower.render(usePlayback.getState().time, false);
        if (parkedBoards.park(boardKey, follower)) return;
      }
      follower.dispose();
    };
  }, [boardKey, view.version, view.ratio]);
  return <div ref={host} aria-hidden="true" className="absolute top-0 overflow-hidden rounded-md bg-black [&>*]:size-full" style={style} />;
}

function StillBoard({ view, style, at }: { view: FilmView; style: CSSProperties; at: number }): ReactElement {
  const still = useViewStill(view);
  const colors = useViewWash(view);
  return (
    <div
      aria-hidden="true"
      className="absolute top-0 overflow-hidden rounded-md bg-chrome-hover bg-cover bg-center"
      style={{
        ...style,
        ...(still === null ? {} : { backgroundImage: `url("${still}")` }),
      }}
    >
      <ViewWash colors={colors} at={at} state={still === null ? 'moving' : 'gone'} />
    </div>
  );
}

function Rail({ duration }: { duration: number }): ReactElement {
  const time = usePlayback((s) => s.time);
  const done = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
  return (
    <div aria-hidden="true" className="absolute inset-x-0 flex items-center" style={{ height: GRID_RAIL_HEIGHT }}>
      <div className="h-1 w-full overflow-hidden rounded-full bg-chrome-hover">
        <div className="h-full bg-chrome-accent" style={{ width: `${done * 100}%` }} />
      </div>
    </div>
  );
}

function boardLabel(board: GridBoard): string {
  if (board.view === null || board.size === null) return words.versionMaking(board.name);
  const shape = words.shapeLabel(shapeIdOfSize(board.size), reducedRatio(board.size));
  return board.name === '' ? shape : words.versionAtRatio(board.name, shape);
}

function Caption({ board }: { board: GridBoard }): ReactElement {
  if (board.size === null) return <b className="font-medium">{board.name}</b>;
  const ratio = reducedRatio(board.size);
  const id = shapeIdOfSize(board.size);
  const head = board.name !== '' ? board.name : id !== null ? words.shapeName(id, ratio) : null;
  return head === null ? (
    <span>{words.shapeLabel(id, ratio)}</span>
  ) : (
    <>
      <b className="font-medium">{head}</b> <span className="text-chrome-muted">{ratio}</span>
    </>
  );
}

/** Escape alone, not part of typing and not handled already. */
const plainEscape = (event: globalThis.KeyboardEvent): boolean =>
  event.key === 'Escape' && !event.defaultPrevented && !isComposingKey(event) && !event.repeat && !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey);

/** A field, dialog or menu that takes Escape for itself. */
const ESCAPE_OWNERS = 'input, textarea, select, [role="dialog"], [role="alertdialog"], [role="menu"]';
const ownsEscape = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || target.closest(ESCAPE_OWNERS) !== null);

/** The versions and aspect ratios side by side, in place of the player; each board plays along with the playhead. */
export function ViewGrid(): ReactElement | null {
  const grid = useVersions((s) => s.grid);
  return grid ? <Grid /> : null;
}

function Grid(): ReactElement {
  const canExport = useExportAllowed(maybeSession()?.downloads);
  const model = useStrip();
  const view = useVersions((s) => s.view);
  const canChange = useCanChange();
  const held = useHeld();
  const mainDuration = useFilm((s) => s.meta?.duration ?? 0);
  const root = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [durations, setDurations] = useState<ReadonlyMap<string, number>>(new Map());
  const [focusAt, setFocusAt] = useState(-1);
  const boards = gridBoards(model);
  const fit = fitGridHigh(boards, room);
  const high = fit * zoom;
  const live = liveBoards(boards, view);
  const liveNow = useRef(live);
  liveNow.current = live;
  const closing = useRef(false);
  useLayoutEffect(() => {
    closing.current = false;
    return () => void (closing.current = true);
  }, []);
  const open = boards.findIndex((board) => board.view !== null && sameFilmView(board.view, view));
  const tabAt = focusAt >= 0 && focusAt < boards.length ? focusAt : Math.max(0, open);

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const measure = (): void => setRoom({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent): void => {
      if (!plainEscape(event) || ownsEscape(event.target)) return;
      event.preventDefault();
      useVersions.setState({ grid: false });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const next = rovingIndex(event.key, index, boards.length);
    if (next === null) return;
    event.preventDefault();
    setFocusAt(next);
    root.current?.querySelectorAll<HTMLElement>('[data-grid-board]')[next]?.focus();
  };

  // Dragging the space between the boards pans the grid. A board's menu, drawn elsewhere, still passes its presses
  // up through here: only the grid's own background takes them.
  const grab = (event: PointerEvent<HTMLDivElement>): void => {
    const { target, currentTarget } = event;
    if (
      event.pointerType === 'touch' ||
      (event.button !== 0 && event.button !== 2) ||
      !(target instanceof Element) ||
      !currentTarget.contains(target)
    )
      return;
    if (event.button === 0 && target.closest('[data-grid-cell]')) return;
    if (event.button === 2) event.preventDefault();
    currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.buttons === 0 || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.currentTarget.scrollLeft -= event.movementX;
    event.currentTarget.scrollTop -= event.movementY;
  };

  const rows = boards.length === 0 ? 0 : Math.max(...boards.map((board) => board.row)) + 1;
  return (
    <div data-film-grid="" className="absolute inset-0 z-[8] bg-chrome">
      <div
        ref={root}
        data-grid-pan=""
        className="absolute inset-0 overflow-auto"
        onPointerDown={grab}
        onPointerMove={drag}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div
          role="group"
          aria-label={words.ASPECT_RATIOS}
          className="flex min-h-full w-max min-w-full flex-col items-center justify-center"
          style={{ gap: GRID_GAP, padding: GRID_GAP, paddingBottom: GRID_CONTROLS }}
        >
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} className="flex items-start" style={{ gap: GRID_GAP }}>
              {boards
                .map((board, index) => ({ board, index }))
                .filter(({ board }) => board.row === row)
                .map(({ board, index }) => {
                  const isOpen = index === open;
                  const width = gridBoardWidth(board.size, high);
                  const picture: CSSProperties = {
                    top: GRID_NAME_HEIGHT,
                    left: 0,
                    width,
                    height: high,
                  };
                  const label = boardLabel(board);
                  const duration = isOpen ? mainDuration : (durations.get(board.key) ?? 0);
                  const boardHeld = held !== null && !isOpen ? held : null;
                  const versionRows = canChange && model.groups !== null;
                  return (
                    <div
                      key={board.key}
                      data-grid-cell=""
                      className="relative shrink-0"
                      style={{
                        width,
                        height: GRID_NAME_HEIGHT + high + GRID_RAIL_HEIGHT,
                      }}
                      data-open={isOpen || undefined}
                      data-making={board.view === null || undefined}
                    >
                      <div aria-hidden="true" title={label} className="truncate pr-8 text-[13px]" style={{ height: GRID_NAME_HEIGHT, lineHeight: `${GRID_NAME_HEIGHT}px` }}>
                        <Caption board={board} />
                      </div>
                      {board.view === null ? (
                        <div aria-hidden="true" data-status="loading" className="absolute overflow-hidden rounded-md bg-chrome-hover" style={picture}>
                          <ViewWash colors={null} at={index} state="moving" />
                        </div>
                      ) : live.has(board.key) ? (
                        <LiveBoard
                          boardKey={board.key}
                          rank={() => liveNow.current.get(board.key) ?? GRID_MAX_LIVE}
                          parks={() => closing.current || liveNow.current.has(board.key)}
                          view={board.view}
                          style={picture}
                          onDuration={(seconds) => setDurations((known) => (known.get(board.key) === seconds ? known : new Map(known).set(board.key, seconds)))}
                        />
                      ) : (
                        <StillBoard view={board.view} style={picture} at={index} />
                      )}
                      <button
                        type="button"
                        data-grid-board=""
                        aria-current={isOpen || undefined}
                        aria-label={label}
                        aria-disabled={board.view === null || boardHeld !== null || undefined}
                        title={boardHeld ?? undefined}
                        tabIndex={index === tabAt ? 0 : -1}
                        onFocus={() => setFocusAt(index)}
                        onKeyDown={(event) => move(event, index)}
                        onClick={() => board.view !== null && !isOpen && boardHeld === null && pickView(board.view)}
                        className="absolute rounded-md outline-none ring-chrome-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chrome-focus data-[open]:ring-2"
                        data-open={isOpen || undefined}
                        style={picture}
                      />
                      <div className="absolute inset-x-0" style={{ top: GRID_NAME_HEIGHT + high }}>
                        <Rail duration={duration} />
                      </div>
                      {(board.view !== null && canExport) || versionRows ? (
                        <span className="absolute right-0 top-0.5">
                          <Menu side="bottom" align="end" trigger={<ToolButton size="md" label={words.optionsFor(label)} tipSide="bottom" icon={<Ellipsis />} />}>
                            {board.view !== null && canExport ? (
                              <MenuItem onSelect={() => board.view !== null && exportOf(board.view)} disabled={boardHeld !== null} title={boardHeld ?? undefined}>
                                {words.EXPORT}
                              </MenuItem>
                            ) : null}
                            {versionRows ? (
                              <>
                                {board.view !== null && canExport ? <MenuSeparator /> : null}
                                {model.groups?.[board.row] !== undefined ? (
                                  <VersionGroupItems group={model.groups[board.row]!} order={model.groups.map((group) => group.version)} />
                                ) : null}
                              </>
                            ) : null}
                          </Menu>
                        </span>
                      ) : null}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
      </div>
      <GridZoom root={root} fit={fit} zoom={zoom} setZoom={setZoom} current={tabAt} boards={boards} />
    </div>
  );
}
