/**
 * Presenting: the playable slides full screen, one at a time.
 *
 * - Forward: → ↓ PgDn Space Enter, a click or a swipe left. Back: ← ↑
 *   PgUp Backspace or a swipe right. Home / End go to the first / last
 *   slide; typing a number jumps to that slide; F toggles full screen;
 *   Escape exits.
 * - Builds play one step per press (an `auto` step follows the one before
 *   it by itself); going back to a slide shows it with all builds done.
 * - Transitions: fade, push and magic move (see transitions.ts).
 * - Clips start with the slide or on a click, at most four at once.
 * - Three ways to play (`PresentMode`): full screen; filling this window
 *   (no full-screen request); or in a window of its own, while this page
 *   shows the speaker view (SpeakerPage.tsx). Closing that window ends the
 *   show; ending the show closes it.
 * - The control bar hides 1.8 s after the last pointer move, and stays at
 *   least 6 s after a start without full screen or a return from it. A
 *   mouse press that only focuses the window shows it instead of advancing.
 * - With speaker notes, a popup shows notes, the next step and a timer. A
 *   full-screen show docks the notes under the slide when it is blocked;
 *   any other plays without them and says why.
 * - Opened from a `.only` link, one slide shows on its own on its own
 *   background: every build done, arrows page whole slides, no control bar,
 *   no full screen; Escape returns to the editor at that slide.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { localSlide, reportSlide } from '../../services/location.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { ChevronLeft, ChevronRight, Maximize, Minimize, Pause, Play, StickyNote, X } from 'lucide-react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, slideTitle, type Slide } from '@openartifactsai/slides-core';
import { openAddress } from '../../services/location.ts';
import { Button, IconButton, cn, isComposingKey, shortcutLetter, toast } from '@openartifactsai/ui';
import { useDeck } from '../../state/deck.ts';
import { useView } from '../../state/view.ts';
import { buildPhases, buildSteps, hiddenFragments, playableSlides, playbackOptions } from '../../services/present.ts';
import { resolveSrc } from '../../services/session.ts';
import { BUILD_MS, buildTransform } from '../../render/css.ts';
import { createSlideBleed, type BleedRoom, type BleedTravel } from '../../services/bleed.ts';
import { sceneArrival, type SceneArrival } from '../../code-frames/arrival.ts';
import { SlideView, type RenderOptions } from '../../render/SlideView.tsx';
import { NotesEditor } from '../NotesPane.tsx';
import { NotesSizeControl, useNotesSize } from './NotesSize.tsx';
import { SpeakerWindow, openSpeakerPopup, usePopupClosed, usePopupStyles, type ShowClock } from './SpeakerWindow.tsx';
import { SpeakerPage } from './SpeakerPage.tsx';
import { popupRoot } from '../../services/popups.ts';
import { deckHasNotes, showWindowOpen } from '../../services/show.ts';
import { useCoarsePointer } from '../../services/pointer.ts';
import type { PresentMode } from '../../lib/present-start.ts';
import {
  CONTROLS_IDLE_MS,
  CONTROLS_LINGER_MS,
  EXIT_LABEL,
  controlsHideAt,
  fullscreenLabel,
  isFocusingPress,
  notesAtStart,
  notesBlocked,
  notesToggle,
  notesToggleLabel,
  type NotesPlace,
} from '../../lib/present-controls.ts';
import { prefersReducedMotion, runTransition, transitionBetween } from './transitions.ts';
import { useSlideMotion } from './motion.ts';
import { pagerText } from '../../lib/inline-view.ts';
import { blankScreenWords, END_OF_SHOW, showKeyReader, type BlankScreen } from '../../lib/show-keys.ts';
import { useSingleKeys } from '../../state/single-keys.ts';
import { announce } from '@openartifactsai/editor-kit';

/** Where the show is. */
export interface ShowPosition {
  /** Slide on screen. */
  id: string;
  /** Build steps played on it. */
  done: number;
  arrival?: SceneArrival;
  /** The last step was just played (draw it entering / exiting). */
  animate: boolean;
}

/** A transition in progress: the slide leaving and how. */
interface Leaving {
  slide: Slide;
  done: number;
  direction: 1 | -1;
  kind: NonNullable<ReturnType<typeof transitionBetween>>;
}

const bleed = createSlideBleed();
const NO_ROOM: BleedRoom = { x: 0, y: 0 };

/** Builds of a slide's objects, as the transforms they start or end at. */
function buildTravel(root: HTMLElement, slide: Slide): BleedTravel[] {
  const travel: BleedTravel[] = [];
  slide.children.forEach((node, i) => {
    const el = root.querySelector(`[data-open-artifacts-path="${i}"]`);
    if (!el) return;
    const timed = node.timing && node.timing !== 'none' ? node.timing.effect : undefined;
    for (const effect of [timed, node.buildIn?.effect, node.buildOut?.effect]) {
      const transform = buildTransform(effect);
      if (transform !== 'none') travel.push([el, transform]);
    }
  });
  return travel;
}

/** One slide drawn at full size, scaled into the screen. */
function ShowSlide({
  slide,
  done,
  animate,
  scale,
  rootRef,
  arrival,
  startedClips,
  onStartClip,
  onNavigateLink,
  className,
  motion = false,
  paused = false,
  showWindow = false,
  room = NO_ROOM,
}: {
  slide: Slide;
  done: number;
  animate: boolean;
  scale: number;
  rootRef?: React.RefObject<HTMLDivElement | null>;
  arrival?: SceneArrival;
  startedClips?: ReadonlySet<string>;
  onStartClip?: (key: string) => void;
  onNavigateLink?: (href: string) => void;
  className?: string;
  /** Play the slide's motion as it appears (the slide shown, not the one leaving). */
  motion?: boolean;
  paused?: boolean;
  /** Drawn in a show window of its own (links inert, embeds still). */
  showWindow?: boolean;
  /** Spare room around the slide that its edge-to-edge backgrounds may fill. */
  room?: BleedRoom;
}): ReactNode {
  const steps = useMemo(() => buildSteps(slide), [slide]);
  const builds = useMemo(() => buildPhases(slide, steps, done, animate), [slide, steps, done, animate]);
  const hidden = useMemo(() => hiddenFragments(slide, steps, done), [slide, steps, done]);
  const options = useMemo<RenderOptions>(
    () => ({
      mode: 'present',
      resolveSrc,
      slideId: slide.id,
      sceneArrival: arrival,
      scenePaused: paused,
      builds,
      startedClips,
      onStartClip,
      onNavigateLink,
      showWindow,
    }),
    [slide.id, builds, startedClips, onStartClip, onNavigateLink, showWindow, arrival, paused],
  );
  const box = useRef<HTMLDivElement>(null);
  useSlideMotion(box, slide, hidden, motion);
  useLayoutEffect(() => {
    if (!motion || !paused || !box.current) return;
    const loops = box.current.getAnimations({ subtree: true }).filter(a =>
      a.playState === 'running' && a.effect?.getTiming().iterations === Infinity);
    for (const animation of loops) animation.pause();
    return () => {
      for (const animation of loops) if (animation.playState === 'paused') animation.play();
    };
  }, [slide, motion, paused]);
  const bleeds = room.x + room.y > 0;
  useLayoutEffect(() => {
    const surface = box.current?.querySelector<HTMLElement>('.open-artifacts-slide');
    if (!surface || !bleeds) return;
    return bleed.apply(surface, room, buildTravel(surface, slide));
  }, [slide, bleeds, room.x, room.y]);
  return (
    <div ref={box} className={cn('absolute left-1/2 top-1/2', className)} style={{ width: SLIDE_WIDTH * scale, height: SLIDE_HEIGHT * scale, translate: '-50% -50%' }}>
      <div className={cn('origin-top-left', !bleeds && 'overflow-hidden')} style={{ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, transform: `scale(${scale})` }}>
        <SlideView slide={slide} options={options} rootRef={rootRef} />
      </div>
    </div>
  );
}

const ownsPress = 'a, button, input, textarea, select, video, iframe, [contenteditable], [data-open-artifacts-clip-controls], [data-presenter-controls], [data-presenter-notes]';

/** Keep Tab in the open show. A slide still fading out can have a second copy of a link. */
function cycleShow(root: HTMLElement, current: HTMLElement | null, backward: boolean, blank: boolean): void {
  const stops = [...root.querySelectorAll<HTMLElement>('button, a[href], textarea, input, select, [tabindex]')].filter((item) => {
    if (item.tabIndex < 0 || item.matches(':disabled') || item.closest('[hidden], [inert], [aria-hidden="true"], [data-base-ui-focus-guard], [data-focus-guard]')) return false;
    if (item.closest('[data-open-artifacts-mode="present"]') && (blank || !current?.contains(item))) return false;
    return item.getClientRects().length > 0 && getComputedStyle(item).visibility === 'visible';
  });
  const now = stops.indexOf(root.ownerDocument.activeElement as HTMLElement);
  const at = now < 0 ? (backward ? stops.length - 1 : 0) : (now + (backward ? -1 : 1) + stops.length) % stops.length;
  (stops[at] ?? root).focus({ preventScroll: true });
}

/** The show. Mounted while `view.presenting` is set. */
export function Presenter(): ReactNode {
  const presenting = useView((s) => s.presenting);
  const run = useView((s) => s.presentRun);
  if (!presenting) return null;
  const only = presenting.only === true;
  return <Show key={run} start={presenting.start} speaker={presenting.speaker && !only} only={only} mode={only ? 'page' : (presenting.mode ?? 'screen')} />;
}

/** Build steps of a slide in the deck (0 when it is gone). */
function stepCount(id: string): number {
  const slide = useDeck.getState().slides[id]?.slide;
  return slide ? buildSteps(slide).length : 0;
}

/** A slide's own colour or gradient, to fill around it when it shows on its own. */
function backdrop(slide: Slide): string | undefined {
  const value = slide.style.background;
  return value && !value.includes('url(') ? value : undefined;
}

function Show({ start, speaker, only, mode }: { start: string; speaker: boolean; only: boolean; mode: PresentMode }): ReactNode {
  const slides = useDeck(useShallow(state => playableSlides(state).map(id => state.slides[id]!.slide)));
  const playable = useMemo(() => slides.map(item => item.id), [slides]);
  const options = useMemo(() => playbackOptions(slides), [slides]);
  const hasTimedAdvance = options.timed;
  const hasLooping = options.motion && !prefersReducedMotion();
  const [position, setPosition] = useState<ShowPosition>(() => ({ id: start, done: only ? stepCount(start) : 0, animate: false }));
  const index = Math.max(0, playable.indexOf(position.id));
  const slide = useDeck((s) => s.slides[position.id]?.slide);
  const steps = useMemo(() => (slide ? buildSteps(slide) : []), [slide]);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const [startedClips, setStartedClips] = useState<ReadonlySet<string>>(() => new Set());
  const [autoPaused, setAutoPaused] = useState(false);
  const [controls, setControls] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  /** The browser refused full screen. */
  const [denied, setDenied] = useState(false);
  /** Speaker notes docked under the slide. */
  const [panel, setPanel] = useState(false);
  /** A notes popup was blocked earlier in this show. */
  const [blockedBefore, setBlockedBefore] = useState(false);
  const [speakerWindow, setSpeakerWindow] = useState<Window | null>(null);
  /** The window of its own a "New window" show plays in. */
  const [showWindow] = useState(() => (mode === 'window' ? showWindowOpen() : null));
  const coarse = useCoarsePointer();
  const hasNotes = useDeck(deckHasNotes);
  const [clock, setClock] = useState<ShowClock>(() => ({ startedAt: Date.now(), pausedAt: null }));
  const root = useRef<HTMLDivElement>(null);
  const currentRoot = useRef<HTMLDivElement>(null);
  const leavingRoot = useRef<HTMLDivElement>(null);
  const finishTransition = useRef<(() => void) | null>(null);
  /** Where a touch began (swipes turn slides on touch screens). */
  const swipe = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const swiped = useRef(false);
  const host = showWindow ?? window;
  const [size, setSize] = useState({ w: host.innerWidth, h: host.innerHeight });
  const screenStarted = mode === 'screen';
  const notes: NotesPlace = speakerWindow ? 'window' : panel ? 'panel' : 'off';
  const notesUnder = panel;
  const [notesSize, setNotesSize] = useNotesSize();
  const stageH = notesUnder ? size.h * 0.72 : size.h;
  const scale = Math.min(size.w / SLIDE_WIDTH, stageH / SLIDE_HEIGHT);
  const room = bleed.room(size.w, stageH, SLIDE_WIDTH, SLIDE_HEIGHT);

  useEffect(() => {
    reportSlide(position.id, only ? { position: index + 1, count: playable.length } : undefined);
    // Others in the room (and anyone following) see the slide on screen, not the one the editor had.
    useView.getState().setShowing(position.id);
  }, [position.id, only, index, playable.length]);

  // A slide that left the show (deleted, skipped) hands over to its neighbour.
  useEffect(() => {
    if (playable.length === 0) {
      useView.getState().present(null);
      return;
    }
    if (!playable.includes(position.id)) {
      const id = playable[Math.min(index, playable.length - 1)]!;
      setPosition({ id, done: only ? stepCount(id) : 0, animate: false });
    }
  }, [playable, position.id, index, only]);

  /* ----- Navigation ----- */

  /** A black or white screen, or the end of the show, over the slide. */
  const [blank, setBlank] = useState<BlankScreen | null>(null);
  const showBlank = useCallback((next: BlankScreen | null) => {
    setBlank(next);
    if (next) announce(blankScreenWords(next));
  }, []);
  const exitRef = useRef<() => void>(() => undefined);
  useEffect(() => setBlank(null), [position.id]);

  const go = useCallback(
    (target: number, direction: 1 | -1, options: { allDone?: boolean; cut?: boolean } = {}) => {
      const list = playableSlides();
      const id = list[target];
      if (!id || id === position.id) return;
      finishTransition.current?.();
      const deck = useDeck.getState();
      const from = deck.slides[position.id]?.slide;
      const to = deck.slides[id]?.slide;
      if (!to) return;
      const done = options.allDone ? buildSteps(to).length : 0;
      const animate = !options.cut && !prefersReducedMotion();
      const arrival = animate && from ? sceneArrival(currentRoot.current, from, to, deck.index) : undefined;
      const kind = animate && from && !arrival ? transitionBetween(from, to, direction) : null;
      setLeaving(kind && from ? { slide: from, done: position.done, direction, kind } : null);
      setStartedClips(new Set());
      setPosition({ id, done, animate: false, arrival });
    },
    [position],
  );

  const next = useCallback(() => {
    if (leaving) {
      finishTransition.current?.();
      return;
    }
    if (blank) {
      // Past the end the show ends; a black or white screen goes back to the slide.
      if (blank === 'end') exitRef.current();
      else setBlank(null);
      return;
    }
    // A step forward first starts a clip on screen that waits for a click.
    if (playWaitingClip(currentRoot.current)) return;
    if (only) {
      if (index < playable.length - 1) go(index + 1, 1, { allDone: true });
      return;
    }
    if (position.done < steps.length) {
      setPosition((p) => ({ ...p, done: p.done + 1, animate: true }));
      return;
    }
    if (index < playable.length - 1) go(index + 1, 1);
    else if (options.repeat) go(0, 1);
    else showBlank('end');
  }, [leaving, blank, only, position.done, steps.length, index, playable.length, go, options.repeat, showBlank]);

  const navigateObjectLink = useCallback(
    (href: string) => {
      const list = playableSlides();
      if (href === 'next') {
        if (index < list.length - 1) go(index + 1, 1);
        return;
      }
      if (href === 'previous') {
        if (index > 0) go(index - 1, -1, { allDone: only });
        return;
      }
      if (href === 'first') {
        if (list.length > 0) go(0, -1, { cut: true, allDone: only });
        return;
      }
      if (href === 'last') {
        if (list.length > 0) go(list.length - 1, 1, { cut: true, allDone: only });
        return;
      }
      if (href.startsWith('#')) {
        const dest = list.indexOf(href.slice(1));
        if (dest >= 0 && dest !== index) go(dest, dest > index ? 1 : -1, { cut: true, allDone: only });
        return;
      }
      openAddress(href);
    },
    [go, index, only],
  );

  const previous = useCallback(() => {
    if (leaving) finishTransition.current?.();
    if (blank) {
      setBlank(null);
      return;
    }
    if (only) {
      if (index > 0) go(index - 1, -1, { allDone: true });
      return;
    }
    if (position.done > 0) {
      setPosition((p) => ({ ...p, done: p.done - 1, animate: false }));
      return;
    }
    if (index > 0) go(index - 1, -1, { allDone: true });
  }, [leaving, blank, only, position.done, index, go]);

  const exit = useCallback(() => {
    setBlank(null);
    const id = position.id;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    useView.getState().present(null);
    useView.getState().showSlide(id);
    reportSlide(id);
  }, [position.id]);
  exitRef.current = exit;

  // Auto steps: the first plays as the slide settles, the rest right after the step before.
  useEffect(() => {
    if (leaving || autoPaused || blank) return;
    const step = steps[position.done];
    if (!step?.auto) return;
    const timer = setTimeout(() => setPosition((p) => (p.id === position.id ? { ...p, done: p.done + 1, animate: true } : p)), position.done === 0 ? 0 : steps[position.done - 1]?.ms ?? BUILD_MS);
    return () => clearTimeout(timer);
  }, [leaving, autoPaused, blank, steps, position.id, position.done]);

  // Timed auto-advance (`data-advance`) when all builds on the slide have played.
  useEffect(() => {
    if (only || leaving || blank || autoPaused || !slide?.advance) return;
    if (position.done < steps.length) return;
    const ms = slide.advance * 1000;
    const timer = setTimeout(() => next(), ms);
    return () => clearTimeout(timer);
  }, [only, leaving, blank, autoPaused, slide?.advance, position.done, steps.length, next]);

  /* ----- Transitions ----- */

  useLayoutEffect(() => {
    if (!leaving || !leavingRoot.current || !currentRoot.current || !slide) return;
    const run = runTransition(leaving.kind, { slide: leaving.slide, root: leavingRoot.current }, { slide, root: currentRoot.current }, leaving.direction, scale);
    let live = true;
    finishTransition.current = run.finish;
    void run.done.then(() => {
      if (!live) return;
      finishTransition.current = null;
      setLeaving(null);
    });
    return () => {
      live = false;
    };
    // The transition runs once per slide change; a resize mid-way does not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);

  /* ----- Controls and full screen ----- */

  // The control bar hides at `hideAt`: CONTROLS_IDLE_MS after the last move, never before a linger ends.
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideAt = useRef(0);
  const wake = useCallback((delay: number = CONTROLS_IDLE_MS) => {
    setControls(true);
    const now = performance.now();
    hideAt.current = controlsHideAt(hideAt.current, now, delay);
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => setControls(false), hideAt.current - now);
  }, []);

  /** Full screen was asked for and has not come yet. */
  const entering = useRef(false);
  const enterFullscreen = useCallback(() => {
    const el = root.current;
    if (!el?.requestFullscreen) return;
    entering.current = true;
    el.requestFullscreen().then(
      () => {
        entering.current = false;
      },
      () => {
        entering.current = false;
        setDenied(true);
      },
    );
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else enterFullscreen();
  }, [enterFullscreen]);

  /* ----- Input ----- */

  const readKey = useMemo(showKeyReader, []);
  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.defaultPrevented || isComposingKey(event) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Tab' && !only && event.currentTarget === window && root.current) {
        event.preventDefault();
        wake();
        cycleShow(root.current, currentRoot.current, event.shiftKey, !!blank);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('textarea, input, [contenteditable="true"]')) return;
      if (target?.closest?.('a,button,video') && (event.key === 'Enter' || event.key === ' ')) return;
      if (event.key !== 'Escape' && target?.closest?.('video,[data-open-artifacts-clip-controls]')) return;
      const key = event.key;
      const list = playableSlides();
      const order = useDeck.getState().index.order;
      const action = readKey(event, list.map((id) => order.indexOf(id) + 1), `${index} ${position.done}`, useSingleKeys.getState().on);
      if (action === 'digit') return;
      if (action) {
        event.preventDefault();
        if ('slide' in action) {
          setBlank(null);
          go(action.slide, action.slide >= index ? 1 : -1, { cut: true, allDone: only });
        } else if ('blank' in action) showBlank(blank === action.blank ? null : action.blank);
        else if (action.step === 1) next();
        else previous();
        return;
      }
      switch (key.length === 1 ? shortcutLetter(event) : key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
        case 'Enter':
        case 'n':
          event.preventDefault();
          next();
          return;
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
        case 'Backspace':
        case 'p':
          event.preventDefault();
          previous();
          return;
        case 'Home':
          event.preventDefault();
          go(0, -1, { cut: true, allDone: only });
          return;
        case 'End':
          event.preventDefault();
          go(playableSlides().length - 1, 1, { cut: true, allDone: true });
          return;
        case 'f':
          if (only || showWindow) return;
          event.preventDefault();
          toggleFullscreen();
          return;
        case 's':
          if (event.repeat || (!hasTimedAdvance && !hasLooping)) return;
          event.preventDefault();
          setAutoPaused((p) => !p);
          return;
        case 'Escape':
          event.preventDefault();
          exit();
          return;
      }
    },
    [next, previous, go, exit, index, only, showWindow, toggleFullscreen, readKey, position.done, blank, showBlank, wake, hasTimedAdvance, hasLooping],
  );

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    speakerWindow?.addEventListener('keydown', onKey);
    showWindow?.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      speakerWindow?.removeEventListener('keydown', onKey);
      showWindow?.removeEventListener('keydown', onKey);
    };
  }, [onKey, speakerWindow, showWindow]);

  // Size, full screen, and the control bar's first showing.
  useEffect(() => {
    const onResize = (): void => setSize({ w: host.innerWidth, h: host.innerHeight });
    const onFullscreen = (): void => {
      const on = Boolean(document.fullscreenElement);
      setFullscreen(on);
      // Back from full screen with the show still on: the controls stay up a while.
      if (!on) wake(CONTROLS_LINGER_MS);
    };
    host.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFullscreen);
    // Full screen right away (the Present click is still a user gesture); a show without it keeps its controls up longer.
    if (screenStarted && !only && root.current?.requestFullscreen && !document.fullscreenElement) {
      wake();
      enterFullscreen();
    } else wake(CONTROLS_LINGER_MS);
    return () => {
      host.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFullscreen);
      if (idle.current) clearTimeout(idle.current);
    };
  }, [only, host, screenStarted, wake, enterFullscreen]);

  useLayoutEffect(() => {
    if (only || showWindow) return;
    const owner = root.current;
    const prior = document.activeElement as HTMLElement | null;
    owner?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement !== document.body && !owner?.contains(document.activeElement)) return;
      const fallback = document.querySelector<HTMLElement>('[data-slides-present-entry] button');
      (prior?.isConnected && prior !== document.body ? prior : fallback)?.focus({ preventScroll: true });
    };
  }, [only, showWindow]);

  // When this window last gained focus: a press right after only focuses it.
  const focusedAt = useRef(-Infinity);
  const focusing = useRef(false);
  /** Opening the notes left full screen: the next click on the slide goes back to it. */
  const returnToFullscreen = useRef(false);
  useEffect(() => {
    const onFocus = (event: FocusEvent): void => {
      focusedAt.current = event.timeStamp;
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  /* ----- Speaker notes ----- */

  /** Opens the notes popup; when it can't open, docks the notes or says why. */
  const openNotesWindow = useCallback(
    (atStart: boolean) => {
      const wasFullscreen = Boolean(document.fullscreenElement);
      const popup = openSpeakerPopup();
      if (!popup) {
        const fallback = notesBlocked(screenStarted, atStart);
        returnToFullscreen.current = false;
        setBlockedBefore(true);
        setPanel(fallback.notes === 'panel');
        if (fallback.toast) toast.add({ title: fallback.toast });
        return;
      }
      returnToFullscreen.current = wasFullscreen;
      setPanel(false);
      setSpeakerWindow(popup);
    },
    [screenStarted],
  );

  const toggleNotes = useCallback(() => {
    wake();
    switch (notesToggle({ notes, screenStarted, fullscreen: Boolean(document.fullscreenElement), enteringFullscreen: entering.current, coarse })) {
      case 'close-window':
        speakerWindow?.close();
        setSpeakerWindow(null);
        return;
      case 'hide-panel':
        setPanel(false);
        return;
      case 'show-panel':
        setPanel(true);
        return;
      case 'open-window':
        openNotesWindow(false);
        return;
      case 'none':
        return;
    }
  }, [wake, notes, screenStarted, coarse, speakerWindow, openNotesWindow]);

  useEffect(() => {
    if (!speaker || showWindow) return;
    const step = notesAtStart(screenStarted, coarse);
    if (step === 'show-panel') setPanel(true);
    else if (step === 'open-window') openNotesWindow(true);
    // Only when the show starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The show's own window: the deck's typefaces and late styles follow it, and closing it ends the show.
  usePopupStyles(showWindow);
  usePopupClosed(showWindow, exit);

  // The show ends: the popup closes with it.
  useEffect(() => {
    const away = (): void => {
      speakerWindow?.close();
      showWindow?.close();
    };
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      speakerWindow?.close();
    };
  }, [speakerWindow, showWindow]);

  const onStartClip = useCallback((key: string) => setStartedClips((set) => new Set([...set, key])), []);

  if (!slide) return null;
  const nextId = playable[index + 1] ?? null;

  const stage = (
    <div className="absolute inset-x-0 top-0 isolate" style={{ height: stageH }}>
      {leaving ? <ShowSlide slide={leaving.slide} done={leaving.done} animate={false} scale={scale} room={room} rootRef={leavingRoot} className={leaving.kind.kind === 'uncover' ? 'z-[3]' : 'z-[1]'} showWindow={showWindow !== null} /> : null}
      <ShowSlide
        key={position.id}
        slide={slide}
        done={position.done}
        animate={position.animate}
        scale={scale}
        room={room}
        rootRef={currentRoot}
        arrival={position.arrival}
        paused={autoPaused}
        startedClips={startedClips}
        onStartClip={onStartClip}
        onNavigateLink={navigateObjectLink}
        className="z-[2]"
        motion
        showWindow={showWindow !== null}
      />
    </div>
  );

  if (showWindow) {
    const target = popupRoot(showWindow);
    return (
      <>
        {target ? createPortal(<div className="relative h-full select-none overflow-hidden bg-black">{stage}</div>, target) : null}
        <SpeakerPage
          position={position}
          index={index}
          count={playable.length}
          steps={steps.length}
          previousId={playable[index - 1] ?? null}
          nextId={nextId}
          notes={speaker}
          clock={clock}
          onClock={setClock}
          onNext={next}
          onPrevious={previous}
          onExit={exit}
        />
      </>
    );
  }

  return (
    <div
      ref={root}
      role={only ? 'group' : 'dialog'}
      aria-modal={only ? undefined : true}
      aria-label={only ? pagerText(index, playable.length, slideTitle(slide)).announcement : uiText('Presentation')}
      tabIndex={only ? 0 : -1}
      data-presenter-only={only ? '' : undefined}
      className={cn(
        'fixed inset-0 z-[2000] select-none overflow-hidden',
        only ? 'outline-none focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-accent' : 'bg-black',
        !controls && !only && 'cursor-none',
      )}
      style={only ? { background: backdrop(slide) ?? '#000' } : undefined}
      onPointerMove={only ? undefined : () => wake()}
      onPointerDown={(event) => {
        swiped.current = false;
        swipe.current = event.button === 0 && event.isPrimary && !(event.target as Element).closest(ownsPress)
          ? { x: event.clientX, y: event.clientY, pointer: event.pointerId } : null;
        focusing.current = isFocusingPress({
          pointerType: event.pointerType,
          fullscreen: Boolean(document.fullscreenElement),
          hasFocus: document.hasFocus(),
          sinceFocus: event.timeStamp - focusedAt.current,
        });
      }}
      onPointerCancel={() => { swipe.current = null; }}
      onPointerUp={(event) => {
        const startAt = swipe.current;
        swipe.current = null;
        if (!startAt || startAt.pointer !== event.pointerId) return;
        const dx = event.clientX - startAt.x;
        if (event.pointerType !== 'mouse' && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(event.clientY - startAt.y)) {
          swiped.current = true;
          if (dx < 0) next();
          else previous();
        }
      }}
      onClick={(event) => {
        if (swiped.current && event.detail > 0) {
          event.preventDefault();
          swiped.current = false;
          return;
        }
        const target = event.target as HTMLElement;
        const anchor = target.closest('a[href]');
        if (anchor && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
          const linked = localSlide(anchor.getAttribute('href')!);
          const destination = linked ? playable.indexOf(linked) : -1;
          if (destination >= 0) {
            event.preventDefault();
            setBlank(null);
            if (destination !== index) go(destination, destination > index ? 1 : -1, { cut: true, allDone: only });
            wake();
          }
          return;
        }
        if (target.closest(ownsPress)) return;
        if (event.detail > 1) return;
        if (focusing.current) {
          focusing.current = false;
          wake();
          return;
        }
        if (returnToFullscreen.current && !document.fullscreenElement) {
          returnToFullscreen.current = false;
          enterFullscreen();
          return;
        }
        next();
      }}
      onContextMenu={(event) => {
        if ((event.target as Element).closest(ownsPress)) return;
        event.preventDefault();
        previous();
      }}
    >
      {stage}

      {blank ? (
        <div data-presenter-blank={blank} className="absolute inset-0 z-10 flex items-center justify-center" style={{ background: blank === 'white' ? '#fff' : '#000', height: size.h - (notesUnder ? size.h - stageH : 0) }}>
          {blank === 'end' ? <p className="text-sm text-white/60">{END_OF_SHOW}</p> : null}
        </div>
      ) : null}

      {notesUnder ? (
        <div data-presenter-notes className="absolute inset-x-0 bottom-0 flex flex-col border-t border-white/15 bg-neutral-950 text-white" style={{ height: size.h - stageH }}>
          <div className="flex items-center gap-2 px-4 pt-2 text-[11px] uppercase tracking-wide text-white/50">
            <span className="flex-1">{uiFormat`Speaker notes \u00b7 Slide ${index + 1} of ${playable.length}`}</span>
            <NotesSizeControl size={notesSize} onSize={setNotesSize} />
          </div>
          <div className="min-h-0 flex-1" style={{ fontSize: 18 * notesSize }}>
            <NotesEditor key={position.id} slideId={position.id} label={uiText('Speaker notes')} className="h-full w-full resize-none bg-transparent px-4 py-2 leading-relaxed text-white outline-none placeholder:text-white/40 [font-size:inherit]" />
          </div>
        </div>
      ) : null}

      {only ? null : <div
        data-presenter-controls
        onFocus={() => wake()}
        className={cn(
          'absolute bottom-4 left-1/2 z-20 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-[1.75rem] bg-neutral-900/85 px-2 py-1 text-white shadow-lg backdrop-blur transition-opacity duration-300',
          controls ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        style={notesUnder ? { bottom: size.h - stageH + 16 } : undefined}
      >
        <IconButton label={uiText('Previous')} shortcut={'\u2190'} icon={<ChevronLeft className="size-4" />} className="text-white hover:bg-white/15 hover:text-white" disabled={index === 0 && position.done === 0} onClick={previous} />
        <span className="min-w-16 text-center text-xs tabular-nums text-white/80">
          {index + 1}
          <span className="text-white/50"> / {playable.length}</span>
        </span>
        <IconButton
          label={uiText('Next')}
          shortcut="→"
          icon={<ChevronRight className="size-4" />}
          className="text-white hover:bg-white/15 hover:text-white"
          disabled={!options.repeat && index === playable.length - 1 && position.done >= steps.length}
          onClick={next}
        />
        <span className="mx-1 h-4 w-px bg-white/20" />
        {hasTimedAdvance || hasLooping ? (
          <IconButton
            label={
              hasTimedAdvance && hasLooping
                ? autoPaused
                  ? uiText('Resume timed slides and looping animations (S)')
                  : uiText('Pause timed slides and looping animations (S)')
                : hasTimedAdvance
                  ? autoPaused
                    ? uiText('Resume timed slides (S)')
                    : uiText('Pause timed slides (S)')
                  : autoPaused
                    ? uiText('Resume looping animations (S)')
                    : uiText('Pause looping animations (S)')
            }
            icon={autoPaused ? <Play className="size-4" /> : <Pause className="size-4" />}
            className="text-white hover:bg-white/15 hover:text-white"
            onClick={() => setAutoPaused((p) => !p)}
          />
        ) : null}
        {hasNotes || notes !== 'off' ? (
          <IconButton
            label={notesToggleLabel({ notes, fullscreen, coarse, blockedBefore })}
            active={notes !== 'off'}
            icon={<StickyNote className="size-4" />}
            className={cn('text-white hover:bg-white/15 hover:text-white', notes !== 'off' && 'bg-white/20 text-white hover:bg-white/25')}
            onClick={toggleNotes}
          />
        ) : null}
        {document.fullscreenEnabled ? (
          <IconButton
            label={fullscreenLabel({ fullscreen, denied })}
            aria-keyshortcuts="F"
            aria-disabled={denied && !fullscreen ? true : undefined}
            icon={fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
            className="text-white hover:bg-white/15 hover:text-white aria-disabled:opacity-40"
            onClick={() => {
              if (!denied || fullscreen) toggleFullscreen();
            }}
          />
        ) : null}
        {coarse ? (
          <IconButton label={EXIT_LABEL} icon={<X className="size-4" />} className="text-white hover:bg-white/15 hover:text-white" onClick={exit} />
        ) : (
          <Button size="sm" variant="ghost" icon={<X className="size-4" />} className="gap-1 text-white hover:bg-white/15 hover:text-white" onClick={exit}>
            {EXIT_LABEL}
          </Button>
        )}
      </div>}

      {speakerWindow ? (
        <SpeakerWindow
          popup={speakerWindow}
          position={position}
          index={index}
          count={playable.length}
          steps={steps.length}
          nextId={nextId}
          clock={clock}
          onClock={setClock}
          onNext={next}
          onPrevious={previous}
          onClosed={() => setSpeakerWindow(null)}
        />
      ) : null}
    </div>
  );
}

/** Plays the first visible clip waiting for a click (the focused one first); false when none waits. */
function playWaitingClip(root: HTMLElement | null): boolean {
  const waiting = [...(root?.querySelectorAll<HTMLButtonElement>('[data-clip-waits]') ?? [])].filter(
    (button) => button.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true,
  );
  const pick = waiting.find((button) => button === document.activeElement) ?? waiting[0];
  pick?.click();
  return Boolean(pick);
}
