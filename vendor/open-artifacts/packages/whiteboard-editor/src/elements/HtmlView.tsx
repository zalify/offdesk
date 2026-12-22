/**
 * The view of an HTML embed: a small tab with the page's title above a
 * card that runs the HTML in a sandboxed frame (see `embed.ts`).
 *
 * The frame takes pointer events only while the embed is "live": selected
 * alone with the select tool. Otherwise presses fall through to the board,
 * so an embed moves and selects like any element. While its source is
 * being edited, a monospace editor replaces the frame.
 *
 * The frame and the board keep in touch over the bootstrap's private port
 *:
 * - the keyboard: the frame may hold it after a press inside it or Enter
 *   on it (`embed-control.ts`), and only then does its page get typing,
 *   paste and drops; Escape inside it comes back to the board
 *   (keeping it selected when Enter had entered it). Focus it takes
 *   otherwise is taken back, and the third time the embed is stopped, with
 *   a "Run it again" button;
 * - a heartbeat: a frame that stops answering is hidden behind a note that
 *   it isn't responding, and stopped when it stays silent; either way
 *   "Run it again" (or Enter on it) reloads it, after a moment of
 *   "Starting…". Beats are not counted while the page is hidden (the
 *   browser may pause the frame then);
 * - the board itself, for an embed with `board` (`services/embed-board.ts`):
 *   its copy of the page, its requests, and the presses and control keys
 *   that put it in use. Undo and redo pressed in an embed that can change
 *   the board undo on the board.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { MAX_HTML_CHARS, htmlDocumentTitle, type HtmlElement } from '@openartifactsai/whiteboard-core';
import { announce, announceIfIdle } from '../services/announce.ts';
import { undo, redo } from '../services/commands.ts';
import { joinEmbedBoard, type EmbedBoardReader } from '../services/embed-board.ts';
import { maybeSession } from '../services/session.ts';
import { enterKeyLabel } from '../selection/next-offer.ts';
import { updateElements } from '../state/board.ts';
import { embedCanChangeId, EMBED_CAN_CHANGE_WORDS, useEmbedReaders } from '../state/embed-readers.ts';
import { useSelection } from '../state/selection.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { editTextActionLabel } from './describe.ts';
import {
  buildEmbedSrcdoc,
  canRunEmbedAgain,
  createFloodGuard,
  createHeartbeat,
  createKeyboardGuard,
  createStateSaver,
  type EmbedShown,
  type EmbedStateWrite,
  embedKeyboardStopMessage,
  embedRefusal,
  EMBED_FOCUS_SETTLE_MS,
  EMBED_HEARTBEAT_MS,
  EMBED_PRESS_MAX_AGE_MS,
  EMBED_REFUSED_MESSAGE,
  EMBED_SHOT_SETTLE_MS,
  EMBED_SHOT_TIMEOUT_MS,
  EMBED_SILENCE_MESSAGES,
  EMBED_STARTING_MS,
  EMBED_STOP_MESSAGES,
  type Heartbeat,
  isEmbedPortOffer,
  isEmbedSaveMessage,
  readEmbedPortMessage,
  type EmbedBoardMessage,
  type EmbedStateMessage,
  type EmbedStopReason,
} from './embed.ts';
import {
  embedStopFor,
  focusBoardHome,
  noteEmbedSilentStop,
  onEmbedRunAgain,
  registerEmbedFrame,
  runEmbedAgain,
  setEmbedShown,
  stopEmbed,
  useEmbedStops,
} from './embed-control.ts';
import { useItemProps } from './item.tsx';
import { rotationStyle, type ViewStyle } from './style.ts';
import { TextEditor, useEditing, writeElementText } from './TextEditor.tsx';

/** How often a frame looks whether it holds the keyboard, ms. */
const FOCUS_POLL_MS = 100;

/** Whether an embed takes pointer events: selected alone, with the select tool. */
function useIsLive(id: HtmlElement['id']): boolean {
  const alone = useSelection((state) => state.ids.length === 1 && state.ids[0] === id);
  const selecting = useTool((state) => effectiveTool(state) === 'select' && !state.commentMode);
  return alone && selecting;
}

/** Whether an embed is live right now (read outside React). */
function isLiveNow(id: HtmlElement['id']): boolean {
  const ids = useSelection.getState().ids;
  const tool = useTool.getState();
  return ids.length === 1 && ids[0] === id && effectiveTool(tool) === 'select' && !tool.commentMode;
}

/** Writes embeds' states for everyone, in one change (not an undo step). */
function writeEmbedStates(writes: readonly EmbedStateWrite[]): void {
  const states = new Map(writes);
  updateElements(states.keys(), (element) => {
    const state = states.get(element.id);
    return element.type === 'html' && state !== undefined && element.state !== state ? { ...element, state } : element;
  }, { history: false });
}

/** The board's one saver of embed states. */
const embedStates = createStateSaver(writeEmbedStates);

/** An HTML embed (see the module comment). */
export const HtmlView = memo(function HtmlView({ element }: { element: HtmlElement }) {
  const props = useItemProps(element);
  const canChange = useEmbedReaders((state) => state.changing.has(element.id));
  const describedBy = [props['aria-describedby'], canChange ? embedCanChangeId(element.id) : undefined].filter((id) => id !== undefined).join(' ');
  const item = describedBy === '' ? props : { ...props, 'aria-describedby': describedBy };
  const editing = useEditing(element.id, 'element');
  const live = useIsLive(element.id);
  const title = htmlDocumentTitle(element.html) ?? uiText('Embed');
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element) };
  return (
    <div {...item} className="wb-el wb-html" style={style} {...(live ? { 'data-wb-live': '' } : {})}>
      <div className="wb-html-tab" title={title}>
        {title}
      </div>
      {canChange ? (
        <span hidden id={embedCanChangeId(element.id)}>
          {EMBED_CAN_CHANGE_WORDS}
        </span>
      ) : null}
      <div className="wb-html-card">
        {editing ? (
          <TextEditor
            target={editing}
            value={element.html}
            onChange={(text) => writeElementText(element.id, text)}
            cap={MAX_HTML_CHARS}
            label={editTextActionLabel(element)}
            hint="<!doctype html>…"
            className="wb-edit-mono"
          />
        ) : element.html.trim() === '' ? (
          <div className="wb-html-empty">{uiFormat`Double-click or press ${enterKeyLabel()} to paste HTML`}</div>
        ) : (
          <EmbedFrame element={element} title={title} />
        )}
      </div>
    </div>
  );
});

/** The button that runs a stopped or unresponsive embed again. */
function RunAgainButton({ id }: { id: HtmlElement['id'] }) {
  return (
    <button
      type="button"
      className="wb-html-again"
      data-no-pan=""
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={() => runEmbedAgain(id)}
    >
      <RotateCw size={14} aria-hidden="true" />
      {uiText("Run it again")}
    </button>
  );
}

/** What a stopped (or refused) embed shows instead of its frame. */
function StoppedEmbed({ id, reason, refused }: { id: HtmlElement['id']; reason: EmbedStopReason | undefined; refused: boolean }) {
  const again = !refused && reason !== undefined && canRunEmbedAgain(reason);
  return (
    <div className="wb-html-stopped" role="note">
      <div>{refused ? EMBED_REFUSED_MESSAGE : EMBED_STOP_MESSAGES[reason ?? 'navigated']}</div>
      {again ? <RunAgainButton id={id} /> : null}
    </div>
  );
}

/** Whether the board (not the frame) has the keyboard with embed `id` selected alone. */
function boardOnEmbed(id: HtmlElement['id']): boolean {
  if (typeof document === 'undefined' || !document.hasFocus()) return false;
  const active = document.activeElement;
  const ids = useSelection.getState().ids;
  return ids.length === 1 && ids[0] === id && active instanceof HTMLElement && active.tagName !== 'IFRAME' && active.closest('.wb-surface') !== null;
}

/** What an embed shows, for the keyboard and its spoken name. */
function embedShown(refused: boolean, stopped: EmbedStopReason | undefined, starting: boolean, silent: boolean): EmbedShown | undefined {
  if (refused) return undefined;
  if (stopped === 'keyboard') return 'off';
  if (stopped === 'silent') return 'stopped';
  if (stopped !== undefined) return undefined;
  if (starting) return 'starting';
  return silent ? 'hung' : 'runs';
}

/** The sandboxed frame of an embed, bridged to the board's copy of its state and guarded (see the module comment). */
function EmbedFrame({ element, title }: { element: HtmlElement; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { id, html } = element;
  const stopped = useEmbedStops((state) => embedStopFor(state.stops, id, html));
  const [silent, setSilent] = useState(false);
  const [starting, setStarting] = useState(false);
  const refused = embedRefusal(html) !== undefined;
  // The running frame's heartbeat and stop, for embeds run again elsewhere on the board.
  const heartRef = useRef<Heartbeat | null>(null);
  const stopRef = useRef<((reason: EmbedStopReason) => void) | null>(null);
  const shown = embedShown(refused, stopped, starting, silent);

  useLayoutEffect(() => {
    setEmbedShown(id, shown);
  }, [id, shown]);
  useLayoutEffect(() => () => setEmbedShown(id, undefined), [id]);

  // Run again after not responding: this one shows "Starting…" a moment, then loads again; others that are
  // holding up the page stop.
  useEffect(
    () =>
      onEmbedRunAgain((target) => {
        if (target === id) setStarting(true);
        else if (heartRef.current?.late === true) stopRef.current?.('silent');
      }),
    [id],
  );
  useEffect(() => {
    if (!starting) return undefined;
    const timer = setTimeout(() => setStarting(false), EMBED_STARTING_MS);
    return () => clearTimeout(timer);
  }, [starting]);
  // The state at the time the HTML (re)loads; later changes are posted to the frame.
  const stateRef = useRef(element.state);
  // A stop ending (run again) reloads the frame with the state as it is then.
  const srcdoc = useMemo(() => buildEmbedSrcdoc(html, stateRef.current), [html, stopped]);

  // A layout effect, so the listeners are in place before the frame's bootstrap can post its port.
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || refused || stopped !== undefined || starting) return undefined;
    setSilent(false);
    const flood = createFloodGuard();
    const guard = createKeyboardGuard();
    const heartbeat = createHeartbeat();
    heartRef.current = heartbeat;
    let port: MessagePort | null = null;
    let reader: EmbedBoardReader | null = null;
    let loads = 0;
    let ended = false;
    /** Whether Enter (not a press) handed the frame the keyboard. */
    let enteredByKey = false;
    let looking: ReturnType<typeof setTimeout> | undefined;
    /** Whether this page had focus the last time the frame did not hold it. */
    let inPage = document.hasFocus();
    /** Pictures asked of the frame and not yet answered, by request number. */
    const shots = new Map<number, { width: number; height: number; resolve(pixels: ImageData | null): void }>();
    let lastShot = 0;
    /** What last lost focus on this page (not a frame), since the last look. */
    let lastFocusOut: HTMLElement | SVGElement | null = null;

    const holds = (): boolean => document.activeElement === node;

    /** Tells the frame it was entered or left: typing, paste and drops reach its page only while entered. */
    const tellEntered = (enter: boolean): void => {
      if (ended || port === null) return;
      const message: EmbedBoardMessage = { enter };
      port.postMessage(message);
    };

    /** Takes the keyboard back: to what had it, else the board, or the host page when this page did not have it. */
    const takeBack = (previous: HTMLElement | SVGElement | null, wasInPage: boolean): void => {
      if (!holds()) return;
      if (!wasInPage && window.top !== window) {
        try {
          window.top?.focus();
        } catch {
          /* The host page may refuse. */
        }
        if (holds()) node.blur();
        return;
      }
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      if (holds()) focusBoardHome();
      if (holds()) node.blur();
    };

    const stop = (reason: EmbedStopReason): void => {
      if (ended) return;
      ended = true;
      const hadKeyboard = holds();
      stopEmbed(id, html, reason);
      if (hadKeyboard) focusBoardHome();
      if (reason === 'keyboard') announce(embedKeyboardStopMessage(htmlDocumentTitle(html), enterKeyLabel()));
      else if (reason === 'silent') noteEmbedSilentStop();
    };
    stopRef.current = stop;

    /** The keyboard came back from the frame: say how to use it again, when Enter on it would. */
    const tellTakenBack = (): void => {
      node.setAttribute('aria-hidden', 'true');
      const tool = useTool.getState();
      if (effectiveTool(tool) !== 'select' || tool.commentMode) return;
      announce(EMBED_SILENCE_MESSAGES.takenBack(boardOnEmbed(id), enterKeyLabel()));
    };

    /** The frame took the keyboard without leave: judge it in a moment (a press may still be on its way). */
    const look = (): void => {
      if (looking !== undefined) return;
      const previous = lastFocusOut;
      const wasInPage = inPage;
      looking = setTimeout(() => {
        looking = undefined;
        if (ended) return;
        const verdict = guard.settle(performance.now());
        if (verdict === 'keep') return;
        takeBack(previous, wasInPage);
        if (verdict === 'stop') stop('keyboard');
        else tellTakenBack();
      }, EMBED_FOCUS_SETTLE_MS);
    };

    const check = (): void => {
      if (ended) return;
      if (holds()) {
        if (!guard.owner) look();
      } else {
        if (document.hasFocus()) guard.left(performance.now());
        inPage = document.hasFocus();
      }
      lastFocusOut = null;
    };

    /** Escape inside the frame: back to the board (still selected when Enter had entered it). */
    const leave = (): void => {
      reader?.left();
      guard.release();
      tellEntered(false);
      const selection = useSelection.getState();
      if (!enteredByKey && selection.ids.length === 1 && selection.ids[0] === id) selection.clear();
      enteredByKey = false;
      focusBoardHome();
    };

    const onPortMessage = (event: MessageEvent): void => {
      if (ended) return;
      if (flood.hit()) {
        stop('flooded');
        return;
      }
      const message = readEmbedPortMessage(event.data);
      if (message === undefined) return;
      const fresh = (age: number): boolean => guard.owner && age <= EMBED_PRESS_MAX_AGE_MS;
      if (message.kind === 'press') {
        if (guard.pressed(message.age, isLiveNow(id), performance.now())) {
          enteredByKey = false;
          reader?.pressed();
        }
      } else if (message.kind === 'keypress') {
        if (fresh(message.age)) reader?.pressed();
      } else if (message.kind === 'key') {
        if (message.key === 'Escape') leave();
        else if (reader?.canChange() === true && fresh(message.age) && useSelection.getState().editing === null) {
          if (message.key === 'Undo') undo();
          else redo();
        }
      } else if (message.kind === 'change' || message.kind === 'show') reader?.ask(message);
      else if (message.kind === 'shot') {
        const pending = shots.get(message.shot);
        if (pending === undefined) return;
        const fits = message.width === pending.width && message.height === pending.height && message.pixels !== null;
        pending.resolve(fits && message.pixels !== null ? new ImageData(new Uint8ClampedArray(message.pixels), message.width, message.height) : null);
      } else if (heartbeat.echo(message.n)) {
        setSilent(false);
        if (boardOnEmbed(id)) announceIfIdle(EMBED_SILENCE_MESSAGES.responding);
      }
    };

    const onMessage = (event: MessageEvent): void => {
      if (ended || event.source !== node.contentWindow) return;
      if (flood.hit()) {
        stop('flooded');
        return;
      }
      if (isEmbedPortOffer(event.data)) {
        // Only the first offer of a load is the bootstrap's (it runs before the embed's code).
        const offered = event.ports[0];
        if (port === null && offered !== undefined) {
          const joined = offered;
          port = joined;
          port.onmessage = onPortMessage;
          reader = joinEmbedBoard(id, {
            send: (message) => joined.postMessage(message),
            owns: () => guard.owner,
            holds,
          });
        }
        return;
      }
      if (!isEmbedSaveMessage(event.data) || !(maybeSession()?.canEdit ?? false)) return;
      stateRef.current = event.data.state;
      embedStates.save(id, event.data.state);
    };

    const onLoad = (): void => {
      loads += 1;
      if (loads > 1) stop('navigated');
    };
    const onWindowBlur = (): void => {
      setTimeout(check, 0);
    };
    // A press on the board ends the frame's hold on the keyboard.
    const onPressBoard = (): void => {
      guard.release();
      tellEntered(false);
      enteredByKey = false;
      if (holds()) focusBoardHome();
    };
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if ((target instanceof HTMLElement || target instanceof SVGElement) && target.tagName !== 'IFRAME') {
        guard.release();
        tellEntered(false);
        enteredByKey = false;
      }
    };
    const onFocusOut = (event: FocusEvent): void => {
      const target = event.target;
      lastFocusOut = (target instanceof HTMLElement || target instanceof SVGElement) && target.tagName !== 'IFRAME' ? target : null;
    };

    const poll = setInterval(check, FOCUS_POLL_MS);
    const beats = setInterval(() => {
      if (ended || port === null) return;
      if (document.visibilityState === 'hidden') {
        heartbeat.rest();
        return;
      }
      reader?.heard();
      const { verdict, ping } = heartbeat.beat(enteredByKey && holds());
      if (verdict === 'stop') {
        stop('silent');
        return;
      }
      if (verdict === 'silent') {
        const hadKeyboard = holds();
        setSilent(true);
        guard.release();
        tellEntered(false);
        enteredByKey = false;
        if (hadKeyboard) {
          // Out of the frame, and off the embed: the keyboard is back on the board.
          useSelection.getState().clear();
          focusBoardHome();
          if (document.hasFocus()) announce(EMBED_SILENCE_MESSAGES.hungLeft);
        } else if (boardOnEmbed(id)) announceIfIdle(EMBED_SILENCE_MESSAGES.hung);
      }
      const message: EmbedBoardMessage = { ping };
      port.postMessage(message);
    }, EMBED_HEARTBEAT_MS);

    const unregister = registerEmbedFrame(id, {
      drawable: () => !ended && port !== null,
      shoot(width, height) {
        const joined = port;
        if (ended || joined === null) return Promise.resolve(null);
        const shot = ++lastShot;
        return new Promise((resolve) => {
          const timer = setTimeout(() => finish(null), EMBED_SHOT_SETTLE_MS + EMBED_SHOT_TIMEOUT_MS);
          function finish(pixels: ImageData | null): void {
            clearTimeout(timer);
            shots.delete(shot);
            resolve(pixels);
          }
          shots.set(shot, { width, height, resolve: finish });
          const message: EmbedBoardMessage = { shot, width, height, settle: EMBED_SHOT_SETTLE_MS };
          joined.postMessage(message);
        });
      },
      use() {
        if (ended) return;
        node.removeAttribute('aria-hidden');
        guard.allow(performance.now());
        tellEntered(true);
        enteredByKey = true;
        const active = document.activeElement;
        if ((active instanceof HTMLElement || active instanceof SVGElement) && active.tagName !== 'IFRAME') active.blur();
        node.contentWindow?.focus();
        if (!holds()) node.focus();
      },
    });

    node.addEventListener('load', onLoad);
    window.addEventListener('message', onMessage);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('pointerdown', onPressBoard, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    return () => {
      ended = true;
      if (heartRef.current === heartbeat) heartRef.current = null;
      if (stopRef.current === stop) stopRef.current = null;
      unregister();
      for (const pending of [...shots.values()]) pending.resolve(null);
      reader?.leave();
      clearInterval(poll);
      clearInterval(beats);
      if (looking !== undefined) clearTimeout(looking);
      if (port !== null) {
        port.onmessage = null;
        port.close();
      }
      node.removeEventListener('load', onLoad);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pointerdown', onPressBoard, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      embedStates.flush(id);
    };
  }, [srcdoc, refused, stopped, starting, id, html]);

  useEffect(() => {
    const flushAll = (): void => embedStates.flush();
    window.addEventListener('pagehide', flushAll);
    return () => window.removeEventListener('pagehide', flushAll);
  }, []);

  useEffect(() => {
    if (element.state === stateRef.current || embedStates.isOwnWrite(id, element.state)) return;
    stateRef.current = element.state;
    const message: EmbedStateMessage = { boardEmbed: 'state', state: element.state ?? null };
    frame.current?.contentWindow?.postMessage(message, '*');
  }, [element.state, id]);

  if (refused || stopped !== undefined) return <StoppedEmbed id={id} reason={stopped} refused={refused} />;
  if (starting) return <div className="wb-html-stopped">{EMBED_SILENCE_MESSAGES.starting}</div>;
  return (
    <>
      <iframe
        ref={frame}
        className="wb-html-frame"
        title={title}
        sandbox="allow-scripts"
        srcDoc={srcdoc}
        referrerPolicy="no-referrer"
        inert={silent}
        {...(silent ? { 'data-wb-silent': '' } : {})}
      />
      {silent ? (
        <div className="wb-html-stopped" data-wb-over="" role="note">
          <div>{EMBED_SILENCE_MESSAGES.hung}</div>
          <RunAgainButton id={id} />
        </div>
      ) : null}
    </>
  );
}
