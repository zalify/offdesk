import { useContext, useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Maximize2, Minimize2, Pause, Play, Repeat, RotateCcw } from 'lucide-react';
import { ChromeDivider, ToolButton } from '@openartifactsai/editor-kit/react';
import { restart, togglePlay } from '../engine/actions.ts';
import { toggleLoop, useLoopButton } from '../review/loop-span.ts';
import { useFilm } from '../stores/film.ts';
import { useFilmStrip, useFloatingTools } from '../timeline/strip-fit.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useComments } from '../comments/comments.ts';
import { useEditTools } from '../edit-tools/slots.ts';
import * as tools from '../edit-tools/words.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { fullscreenAvailable, toggleFullscreen } from './fullscreen.ts';
import { PlayRowControls } from './PlayRow.tsx';
import { MoreMenu } from './MoreMenu.tsx';
import { useKeepBarFocus } from './keep-focus.ts';
import { measured, SLIDER_ROOM, ToolbarPlaceContext, toolbarPlace, usePopupSide, useToolbarWidths, type ToolbarPlace } from './placement.ts';
import { useToolbar, type ToolbarItem } from './slots.ts';
import { TimeDisplay } from './TimeDisplay.tsx';
import { CaptionSwitch } from '../captions/CaptionSwitch.tsx';
import { VolumeControl } from './VolumeControl.tsx';
import * as words from './words.ts';

const BAR_CLASS =
  'flex h-9 pointer-coarse:h-10 shrink-0 items-center gap-1 rounded-xl bg-chrome px-1 shadow-chrome [&_button]:size-7! pointer-coarse:[&_button]:size-8! [&_button_svg]:size-4!';

export function useToolbarPlace(): ToolbarPlace {
  const fullscreen = useUi((s) => s.fullscreen);
  return useToolbarWidths((widths) => toolbarPlace(widths, fullscreen));
}

/** Keeps the page's width, which decides where the toolbar goes. */
export function useToolbarRoom(page: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = page.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => measured('room', element.clientWidth));
    observer.observe(element);
    measured('room', element.clientWidth);
    return () => observer.disconnect();
  }, [page]);
}

/** Measures a top bar whenever it changes size; the volume slider counts as open. A bar not drawn takes no room. */
function useBarWidth(bar: RefObject<HTMLDivElement | null>, key: 'playback' | 'actions'): void {
  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null) return;
    const measure = (): void => {
      const slider = element.querySelector<HTMLElement>('[data-volume-slider]');
      measured(key, element.offsetWidth + (slider === null ? 0 : SLIDER_ROOM - slider.offsetWidth));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [bar, key]);
}

function Items({ items, side, place }: { items: readonly ToolbarItem[]; side: ToolbarItem['side']; place?: ToolbarPlace }): ReactNode {
  const rank = (item: ToolbarItem): number => (place === 'bottom' ? (item.orderAtBottom ?? item.order) : item.order);
  return items
    .filter((item) => item.side === side)
    .sort((a, b) => rank(a) - rank(b))
    .map((item) => (
      <span key={item.id} className="contents">
        {item.render()}
      </span>
    ));
}

/** Play, back to the start and loop, then the time and sound; on top, a divider sets the time apart. */
function PlaybackControls({ divided = false }: { divided?: boolean }): ReactElement {
  const playing = usePlayback((s) => s.playing);
  const loop = useLoopButton();
  const ready = useFilm((s) => s.stage === 'ready');
  const tipSide = usePopupSide();
  return (
    <>
      <ToolButton
        label={playing ? words.PAUSE : ready ? words.PLAY : words.NO_ANIMATION_TO_PLAY}
        data-video-play=""
        shortcut="Space"
        size="lg"
        tipSide={tipSide}
        disabled={!ready}
        icon={playing ? <Pause /> : <Play />}
        onClick={togglePlay}
      />
      <ToolButton label={words.BACK_TO_START} shortcut="Home" size="lg" tipSide={tipSide} className="@max-[26rem]:hidden" disabled={!ready} icon={<RotateCcw />} onClick={restart} />
      <ToolButton label={words.LOOP} size="lg" tipSide={tipSide} className="@max-[22rem]:hidden" pressed={loop.on} tip={loop.tip} icon={<Repeat />} onClick={toggleLoop} />
      {divided ? <ChromeDivider /> : null}
      <TimeDisplay />
      <VolumeControl />
      <CaptionSwitch />
    </>
  );
}

/**
 * The buttons the page's parts add (Add video, Export), full screen, More, and the panel toggle with Watch last. While
 * watching, the bar on top keeps only what the page's parts add.
 */
function ActionControls(): ReactElement {
  const fullscreen = useUi((s) => s.fullscreen);
  const items = useToolbar((s) => s.items);
  const place = useContext(ToolbarPlaceContext);
  const watching = useWorking((s) => s.watching);
  const canFullscreen = fullscreenAvailable();
  const pared = watching && place === 'top';
  const tipSide = usePopupSide();
  return (
    <>
      <Items items={items} side="start" />
      <Items items={items} side="end" />
      {pared ? null : (
        <ToolButton
          label={!canFullscreen ? words.FULL_SCREEN_UNAVAILABLE : fullscreen ? words.EXIT_FULL_SCREEN : words.FULL_SCREEN}
          shortcut="F"
          size="lg"
          tipSide={tipSide}
          disabled={!canFullscreen}
          icon={fullscreen ? <Minimize2 /> : <Maximize2 />}
          onClick={toggleFullscreen}
        />
      )}
      {pared ? null : <MoreMenu />}
      <Items items={items} side="last" place={place} />
    </>
  );
}

/**
 * Playback on the left and actions on the right while both fit. Only the filmstrip gets a separate play row.
 */
export function TopBars(): ReactElement | null {
  const place = useToolbarPlace();
  if (place !== 'top') return null;
  return <MeasuredTopBars />;
}

function MeasuredTopBars(): ReactElement {
  const floating = useFloatingTools();
  const strip = useFilmStrip();
  const playback = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  useBarWidth(playback, 'playback');
  useBarWidth(actions, 'actions');
  useKeepBarFocus(bars);
  return (
    <ToolbarPlaceContext.Provider value="top">
      <div ref={bars} className="col-start-1 row-start-1 flex items-center justify-between gap-2 px-3 py-3">
        {strip ? (
          <span />
        ) : (
          <div ref={playback} role="toolbar" aria-label={words.PLAYBACK} className={BAR_CLASS} data-video-transport="" data-play-row={floating ? '' : undefined}>
            {floating ? <PlayRowControls compact /> : <PlaybackControls divided />}
          </div>
        )}
        <div ref={actions} role="toolbar" aria-label={words.ACTIONS} className={BAR_CLASS} data-video-transport="">
          <ActionControls />
        </div>
      </div>
    </ToolbarPlaceContext.Provider>
  );
}

/** The one bar at the bottom, when the top bars do not fit or in full screen. */
export function Transport(): ReactElement | null {
  const place = useToolbarPlace();
  if (place !== 'bottom') return null;
  return <BottomBar />;
}

function PhoneActions(): ReactElement | null {
  const writable = useWorking(editingShown);
  const busy = useWorking((s) => (s.activity === 'working' ? tools.whileWorking(s.name) : null));
  const commenting = useComments((s) => s.on);
  const title = useEditTools((s) => s.tools.find((t) => t.id === 'title'));
  // Comments are the Shell's (its Comments button, or C).
  if (!writable || !title?.shown()) return null;
  return <>{title.render({ off: commenting ? tools.WHILE_COMMENTING : busy })}</>;
}

function BottomBar(): ReactElement {
  const stacked = useToolbarWidths((s) => s.room !== null && s.room <= 540);
  const bar = useRef<HTMLDivElement>(null);
  useKeepBarFocus(bar);
  return (
    <ToolbarPlaceContext.Provider value="bottom">
      <div
        ref={bar}
        role="toolbar"
        aria-label={words.PLAYBACK}
        className="@container motion-bottom-bar"
        data-video-transport=""
        data-phone-bands={stacked ? '' : undefined}
      >
        <div className="motion-play-tools">
          <PlaybackControls />
        </div>
        <div className="motion-action-tools">
          {stacked && <PhoneActions />}
          <ActionControls />
        </div>
      </div>
    </ToolbarPlaceContext.Provider>
  );
}
