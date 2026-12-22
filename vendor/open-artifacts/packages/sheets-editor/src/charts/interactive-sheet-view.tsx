import * as React from 'react';
import { flushSync } from 'react-dom';
import type { CellWrittenFromAnInteractive } from '@openartifactsai/sheets-core';
import { Skeleton } from '../kit/skeleton.tsx';
import { asThemeMode, VIEWER_FONT_ATTRIBUTE } from '../shell/root-theme.ts';
import { useDocumentElementAttribute } from '../dom/use-document-element-attribute.ts';
import { HAS_PERSON_ATTRIBUTE, holdFocusLeftChecksForATick } from '../grid/focus-left.tsx';
import { zoomedStyle } from '../grid/zoom.ts';
import { stripFrameTimestampParams } from '../shell/frame-token.ts';
import type { InteractiveSheet } from '../state/places.ts';
import { interactiveFixAsk, type InteractiveTroubleWhy } from '../messages/import.ts';
import { interactiveNotShownText, INTERACTIVE_SHEET_WORDS } from '../messages/line-groups.ts';
import { chartMessages } from '../messages/charts.ts';
import type { ChartInputs, ChartLook } from '../chart-frame/messages.ts';
import type { PageKeyFromInteractive, PageToInteractive } from '../interactive-frame/messages.ts';
import type { ChartCodeSource, WhyNoChartCode } from './chart-code.ts';
import type { ChartFrameDocumentSource } from './frame-document.ts';
import { CHART_FRAME_PORT_MESSAGE, type ChartFrameFault } from './frame-messages.ts';
import { createEmbedKeyboard, type EmbedKeyboard } from './embed-keyboard.ts';
import { createInteractiveWrites, parseInteractiveFrameReply, type InteractiveWrites, deferInteractiveTrouble, INTERACTIVE_PROBLEM_DELAY_MS, INTERACTIVE_ACTIVATION_WAIT_MS } from './interactive-frame-talk.ts';
import { PlacedViewFixContext, PlacedViewFixOffer, type PlacedViewFix, ChartCaretButton } from './fix-of-placed-view.tsx';
import { DateInputLocaleContext } from '../chips/date-input.tsx';
import { activeSheetLocaleNow } from '../i18n/messages.ts';
import type { InteractiveBeingStarted } from '../store/kept-place.ts';
import type { NoChartWhy } from './placed-views.ts';

/** What the page runs interactive sheets with: their code, the frame's page, and the note of the one being started. */
export interface InteractivesRunOn {
  code: ChartCodeSource;
  frameDocument: ChartFrameDocumentSource;
  beingStarted: InteractiveBeingStarted;
  /** Told when an interactive is shown, or a problem is shown in its place. */
  count?: (event: InteractiveCount) => void;
}

export type InteractiveCount =
  | 'interactive_shown'
  | 'interactive_not_shown'
  | 'not_shown_unpublished'
  | 'not_shown_not_compiled'
  | 'not_shown_code_unfetched'
  | 'not_shown_after_chart'
  | 'not_shown_too_slow'
  | 'not_shown_not_a_module'
  | 'not_shown_threw'
  | 'not_shown_misbehaved'
  | 'not_shown_input_missing'
  | 'not_shown_too_much_data'
  | 'not_shown_docs_only'
  | 'not_shown_took_keyboard'
  | 'not_shown_left_running'
  | 'not_shown_inputs_unread'
  | 'not_shown_unknown_view'
  | 'not_shown_frame_missing';

/** What is shown in place of an interactive that is not, and what it counts as. */
export interface InteractiveNotShown {
  why: InteractiveTroubleWhy;
  countedAs: InteractiveCount;
}

/** Why an interactive's frame stopped: what its frame told, that it broke the rules of the port, or that a page froze while starting it. */
export type InteractiveFault = ChartFrameFault | 'misbehaved' | 'leftRunning';

/** A key the frame handed back that the page acts on; leaving is the frame's own. */
export type InteractiveKeyForPage = Exclude<PageKeyFromInteractive, 'leave'>;

/** Writes cells from an interactive, made by the person's press numbered `press`; `whenWritten` once the sheet has taken them. */
export type InteractiveWrite = (cells: CellWrittenFromAnInteractive[], press: number, whenWritten: () => void) => void;

/** A cell an interactive asks to show in the formula bar: the input's name, and its row and column within the input's range. */
export interface InteractiveCellShown {
  input: string;
  row: number;
  column: number;
}

type InteractiveStands = 'onItsWay' | 'drawn' | InteractiveFault;

interface InteractiveStand {
  of: string | null;
  stands: InteractiveStands;
  failedWith?: ChartInputs;
}

interface InteractiveTalk {
  send: (message: PageToInteractive) => void;
  writes: InteractiveWrites;
}

interface InteractiveFrameProps {
  frameDocument: string;
  artifact: string;
  inputs: ChartInputs;
  name: string;
  canWrite: boolean;
  keyboard: EmbedKeyboard;
  isDrawn: boolean;
  zoom: number;
  onWrite: InteractiveWrite;
  onCellShown: (cell: InteractiveCellShown) => void;
  /** Told, at most once a second, when the interactive shows a cell while the person is acting in it. */
  onCellShownAtAct: () => void;
  onCellsOffered: () => void;
  onKeyForPage: (key: PageKeyFromInteractive) => void;
  onDrawn: () => void;
  onFailed: (fault: InteractiveFault) => void;
  onGoneWithKeyboard: () => void;
}

export const INTERACTIVE_EMBED_ID = 'interactive';
export const INTERACTIVE_CHECK_EVERY_MS = 1000;
export const INTERACTIVE_CHECKS_UNANSWERED = 10;
export const INTERACTIVE_CHECKS_TO_DRAW = 40;
export const INTERACTIVE_LEFT_WAIT_MS = 100;
export const INTERACTIVE_TOUCH_LASTS_MS = 1500;
export const INTERACTIVE_MESSAGES_PER_CHECK = 500;
export const isUserActivationActive = (): boolean => canTellUserActivation() && navigator.userActivation.isActive;
export const canTellUserActivation = (): boolean => 'userActivation' in navigator;

export function InteractiveFrame({
  frameDocument,
  artifact,
  inputs,
  name,
  canWrite,
  keyboard,
  isDrawn,
  zoom,
  onWrite,
  onCellShown,
  onCellShownAtAct,
  onCellsOffered,
  onKeyForPage,
  onDrawn,
  onFailed,
  onGoneWithKeyboard,
}: InteractiveFrameProps) {
  let [theme, viewerFont] = [asThemeMode(useDocumentElementAttribute('data-mode')), useDocumentElementAttribute(VIEWER_FONT_ATTRIBUTE)];
  let look = React.useMemo(
    (): ChartLook => ({
      theme,
      viewerFont,
    }),
    [theme, viewerFont],
  );
  let { locale } = React.use(DateInputLocaleContext);
  let holderRef = React.useRef<HTMLDivElement>(null);
  let frameRef = React.useRef<HTMLIFrameElement | null>(null);
  let talkRef = React.useRef<InteractiveTalk | null>(null);
  let drawMessage = React.useEffectEvent(
    (): Extract<PageToInteractive, { kind: 'draw' }> => ({
      kind: 'draw',
      artifact,
      inputs,
      look,
      canWrite,
      locale,
      language: activeSheetLocaleNow(),
    }),
  );
  let canWriteNow = React.useEffectEvent(() => canWrite);
  let write = React.useEffectEvent(onWrite);
  let cellShown = React.useEffectEvent(onCellShown);
  let cellShownAtAct = React.useEffectEvent(onCellShownAtAct);
  let cellsOffered = React.useEffectEvent(onCellsOffered);
  let keyForPage = React.useEffectEvent(onKeyForPage);
  let drawn = React.useEffectEvent(onDrawn);
  let failed = React.useEffectEvent(onFailed);
  let goneWithKeyboard = React.useEffectEvent(onGoneWithKeyboard);
  React.useLayoutEffect(() => {
    let frame = document.createElement('iframe');
    frame.className = 'sheet-interactive-frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.tabIndex = -1;
    frame.ariaHidden = 'true';
    frame.srcdoc = frameDocument;
    frameRef.current = frame;
    let { port1: port, port2: framePort } = new MessageChannel();
    let send = (message: PageToInteractive) =>
      port.postMessage(message, {
        transfer: [],
      });
    let isGone = false;
    let fail = (fault: InteractiveFault) => {
      if (!isGone) flushSync(() => failed(fault));
    };
    let pressed = () => {
      noteActivation();
      if (canWriteNow() && isActivationFresh()) talkRef.current?.writes.release();
    };
    let pressedAged = (ageMs: number) => {
      if (keyboard.reported(INTERACTIVE_EMBED_ID, performance.now() - ageMs, ageMs))
        keyboard.enter(INTERACTIVE_EMBED_ID);
      pressed();
    };
    let pressedAt = (at: number) => pressedAged(Math.max(0, Date.now() - at));
    let activatedAt = false;
    let touchedAt = Number.NEGATIVE_INFINITY;
    let isActivationAwaited = false;
    let isTouchFresh = () => performance.now() - touchedAt < INTERACTIVE_TOUCH_LASTS_MS;
    let noteActivation = () => {
      let hasKeyboard = keyboard.owner() === INTERACTIVE_EMBED_ID;
      if (!hasKeyboard && !isTouchFresh()) activatedAt = false;
      if (!hasKeyboard || !document.hasFocus()) return;
      touchedAt = performance.now();
      if (isUserActivationActive()) activatedAt = true;
    };
    let isActivationFresh = () => activatedAt && isTouchFresh();
    let cellShownAtActSoon = deferInteractiveTrouble(INTERACTIVE_PROBLEM_DELAY_MS, () => {
      if (!isGone && keyboard.owner() === INTERACTIVE_EMBED_ID && document.hasFocus() && isUserActivationActive())
        cellShownAtAct();
    });
    let keyForPageAfterWrites = (key: PageKeyFromInteractive): boolean => {
      noteActivation();
      if (isGone || !canWriteNow() || !isActivationFresh()) return false;
      talkRef.current?.writes.afterWrites(() => {
        if (keyboard.owner() === INTERACTIVE_EMBED_ID) keyForPage(key);
      });
      return true;
    };
    let [checksUnanswered, messagesThisCheck] = [0, 0];
    let checksToDraw = INTERACTIVE_CHECKS_TO_DRAW;
    let checkTimer = setInterval(() => {
      messagesThisCheck = 0;
      noteActivation();
      checksUnanswered = document.hidden ? 0 : checksUnanswered + 1;
      if (!document.hidden) checksToDraw -= 1;
      if (checksUnanswered > INTERACTIVE_CHECKS_UNANSWERED || checksToDraw < 0) fail('tookTooLong');
      else
        send({
          kind: 'areYouThere',
        });
    }, INTERACTIVE_CHECK_EVERY_MS);
    port.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      let reply = parseInteractiveFrameReply(data);
      messagesThisCheck += 1;
      if (reply === null || messagesThisCheck > INTERACTIVE_MESSAGES_PER_CHECK) return fail('misbehaved');
      switch (reply.kind) {
        case 'here':
          checksUnanswered = 0;
          return;
        case 'drawn':
          checksToDraw = Number.POSITIVE_INFINITY;
          return drawn();
        case 'failed':
          return fail(reply.fault);
        case 'pressed': {
          isActivationAwaited = !isUserActivationActive();
          if (!isActivationAwaited) pressedAt(reply.at);
          else setTimeout(() => !isGone && isUserActivationActive() && pressedAt(reply.at), INTERACTIVE_ACTIVATION_WAIT_MS);
          return;
        }
        case 'keyboardLost':
          setTimeout(
            () =>
              keyboard.owner() !== INTERACTIVE_EMBED_ID &&
              send({
                kind: 'left',
              }),
            INTERACTIVE_LEFT_WAIT_MS,
          );
          return keyboard.blurred(INTERACTIVE_EMBED_ID);
        case 'keyForPage':
          if (keyboard.owner() !== INTERACTIVE_EMBED_ID) return;
          if (reply.key !== 'undo' && reply.key !== 'redo') return keyForPage(reply.key);
          if (!keyForPageAfterWrites(reply.key)) setTimeout(() => keyForPageAfterWrites(reply.key), INTERACTIVE_ACTIVATION_WAIT_MS);
          return;
        case 'cellsOffered':
          return cellsOffered();
        case 'cellShown':
          cellShownAtActSoon();
          return cellShown({
            input: reply.input,
            row: reply.row,
            column: reply.column,
          });
        case 'write':
          noteActivation();
          if (canWriteNow() && isActivationFresh())
            return talkRef.current?.writes.write(reply.cells, reply.nth, reply.press);
          if (canWriteNow() && isActivationAwaited)
            return talkRef.current?.writes.hold(reply.cells, reply.nth, reply.press);
          return talkRef.current?.writes.write([], reply.nth);
      }
    });
    port.start();
    frame.addEventListener('load', () => {
      if (talkRef.current !== null) return fail('misbehaved');
      let draw = drawMessage();
      talkRef.current = {
        send,
        writes: createInteractiveWrites(draw.inputs, {
          tellFrame: send,
          write: (...args) => write(...args),
          later: (act, ms) => void setTimeout(act, ms),
        }),
      };
      frame.contentWindow?.postMessage(CHART_FRAME_PORT_MESSAGE, '*', [framePort]);
      return send(draw);
    });
    let onWindowMessage = (event: MessageEvent) => {
      if (event.source === null || event.source !== frame.contentWindow) return;
      fail('misbehaved');
    };
    window.addEventListener('message', onWindowMessage);
    window.addEventListener('messageerror', onWindowMessage);
    let unmount = keyboard.mount(INTERACTIVE_EMBED_ID, frame, () =>
      send({
        kind: 'enteredByKey',
      }),
    );
    holderRef.current?.append(frame);
    return () => {
      isGone = true;
      let hadKeyboard = keyboard.owner() === INTERACTIVE_EMBED_ID && document.hasFocus();
      clearInterval(checkTimer);
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('messageerror', onWindowMessage);
      talkRef.current?.writes.end();
      talkRef.current = null;
      port.close();
      unmount();
      frame.remove();
      frameRef.current = null;
      if (hadKeyboard)
        setTimeout(() => {
          holdFocusLeftChecksForATick();
          goneWithKeyboard();
        });
    };
  }, [frameDocument, keyboard]);
  React.useLayoutEffect(() => frameRef.current?.setAttribute('title', name), [name]);
  React.useLayoutEffect(() => talkRef.current?.writes.inputsAre(inputs), [inputs]);
  React.useEffect(
    () =>
      talkRef.current?.send({
        kind: 'lookChanged',
        look,
      }),
    [look],
  );
  React.useEffect(
    () =>
      talkRef.current?.send({
        kind: 'canWriteChanged',
        canWrite,
      }),
    [canWrite],
  );
  return <div ref={holderRef} className="size-full origin-top-left" style={zoomedStyle(zoom)} data-is-on-show={isDrawn} />;
}

interface InteractiveTroubleProps {
  notShown: InteractiveNotShown;
  count?: (event: InteractiveCount) => void;
  onAgain?: () => void;
}

export function InteractiveTrouble({ notShown: { why, countedAs }, count, onAgain }: InteractiveTroubleProps) {
  let fixOffer = PlacedViewFixOffer(interactiveFixAsk(why));
  let shown = React.useEffectEvent((event: InteractiveCount) => count?.(event));
  React.useEffect(() => shown('interactive_not_shown'), []);
  React.useEffect(() => shown(countedAs), [countedAs]);
  return <div className="flex size-full flex-col items-center justify-center gap-sm p-md text-center"><output className="flex flex-col gap-xs"><span className="text-body font-medium text-primary">{interactiveNotShownText(why)}</span>{why === 'notLoaded' &&
            onAgain === undefined && <span className="text-footnote text-secondary">{INTERACTIVE_SHEET_WORDS.reloadPage()}</span>}</output>{fixOffer}{onAgain !== undefined && <ChartCaretButton onClick={onAgain}>{why === 'stopped' ? INTERACTIVE_SHEET_WORDS.runAgain() : chartMessages.retry()}</ChartCaretButton>}</div>;
}

/** What the section and the running interactive are given alike. */
interface InteractiveSheetShared {
  sectionRef: React.RefObject<HTMLDivElement | null>;
  runsOn: InteractivesRunOn | null;
  interactive: InteractiveSheet;
  isViewOnly: boolean;
  zoom: number;
  onWrite: InteractiveWrite;
  onCellShown: (cell: InteractiveCellShown) => void;
  onCellShownAtAct: () => void;
  onCellsOffered: () => void;
  /** Told whether the interactive is drawn now, and that it is not once it goes. */
  onDrawnOrNot: (isDrawn: boolean) => void;
  onKeyForPage: (key: InteractiveKeyForPage) => void;
  onGoneWithKeyboard: () => void;
}

interface InteractiveRunningProps extends InteractiveSheetShared {
  runsOn: InteractivesRunOn;
  nodeId: string;
  inputs: ChartInputs;
  sectionId: string;
  enterRef: React.RefObject<((keyAt?: number) => void) | null>;
}

export function InteractiveRunning({
  sectionRef,
  runsOn: { code, frameDocument: frameDocumentSource, beingStarted, count },
  interactive: { name },
  nodeId,
  inputs,
  isViewOnly,
  zoom,
  sectionId,
  enterRef,
  onWrite,
  onCellShown,
  onCellShownAtAct,
  onCellsOffered,
  onDrawnOrNot,
  onKeyForPage,
  onGoneWithKeyboard,
}: InteractiveRunningProps) {
  let followCode = React.useCallback((listener: () => void) => code.follow(nodeId, listener), [code, nodeId]);
  let compiled = React.useSyncExternalStore(followCode, () => code.of(nodeId));
  let frameDocument = React.useSyncExternalStore(frameDocumentSource.follow, frameDocumentSource.now);
  let artifact = compiled.kind === 'compiled' ? compiled.artifact : null;
  let wasLeftStarting = React.useSyncExternalStore(beingStarted.follow, () => beingStarted.wasLeftStarting(nodeId));
  let [stand, setStand] = React.useState(
    (): InteractiveStand => ({
      of: null,
      stands: wasLeftStarting ? 'leftRunning' : 'onItsWay',
    }),
  );
  let stands = stand.of === null || stand.of === artifact ? stand.stands : 'onItsWay';
  let trouble = stands === 'onItsWay' || stands === 'drawn' ? null : stands;
  let focusSection = () =>
    sectionRef.current?.focus({
      preventScroll: true,
    });
  let stopForTakingCaret = React.useEffectEvent(() => {
    holdFocusLeftChecksForATick();
    flushSync(() =>
      setStand({
        of: artifact,
        stands: 'tookCaret',
      }),
    );
  });
  let [keyboard] = React.useState(() =>
    createEmbedKeyboard({
      home: () => document.getElementById(sectionId),
      giveBack: (element) =>
        element.focus({
          preventScroll: true,
        }),
      onStop: () => stopForTakingCaret(),
      onAdrift() {},
      onPressOutside() {},
      onLeft() {},
      onOwner(owner) {
        let section = document.getElementById(sectionId);
        section?.toggleAttribute(HAS_PERSON_ATTRIBUTE, owner !== null);
        let frame = section?.querySelector('iframe') ?? null;
        if (frame !== null) frame.ariaHidden = owner === null ? 'true' : null;
      },
    }),
  );
  let isDrawn = stands === 'drawn';
  React.useEffect(() => {
    let enter = (keyAt?: number) => {
      keyboard.enter(INTERACTIVE_EMBED_ID, keyAt);
      let frame = sectionRef.current?.querySelector('iframe');
      if (document.activeElement !== frame)
        frame?.focus({
          preventScroll: true,
        });
    };
    enterRef.current = isDrawn ? enter : null;
    return () => void (enterRef.current = null);
  }, [enterRef, isDrawn, keyboard, sectionRef]);
  let artifactToRun =
    artifact !== null && trouble === null && typeof frameDocument === 'object' && frameDocument !== null ? artifact : null;
  React.useLayoutEffect(() => {
    if (artifactToRun === null) return;
    beingStarted.starts(nodeId);
    let onVisibilityChange = () => (document.hidden ? beingStarted.hasNotFrozen() : beingStarted.starts(nodeId));
    window.addEventListener('pagehide', beingStarted.hasNotFrozen);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', beingStarted.hasNotFrozen);
      beingStarted.hasNotFrozen();
    };
  }, [artifactToRun, nodeId, beingStarted]);
  React.useEffect(() => {
    if (isDrawn) count?.('interactive_shown');
  }, [isDrawn, count]);
  React.useEffect(() => (onDrawnOrNot(isDrawn), () => onDrawnOrNot(false)), [isDrawn, onDrawnOrNot]);
  let askAgain = () => {
    focusSection();
    code.askAgainIfItDidNotCome();
    frameDocumentSource.askAgainIfItDidNotCome();
  };
  if (compiled.kind === 'none') return <InteractiveTrouble notShown={INTERACTIVE_CODE_TROUBLES[compiled.why]} count={count} onAgain={compiled.why === 'notFetched' ? askAgain : undefined} />;
  if (trouble !== null) {
    let runAgainSoon = () =>
      setStand({
        of: artifact,
        stands: 'onItsWay',
      });
    if (INTERACTIVE_TROUBLES_FROM_DATA.has(trouble) && stand.failedWith !== inputs) runAgainSoon();
    if (trouble === 'leftRunning' && !wasLeftStarting) runAgainSoon();
    let canRunAgain = trouble === 'tookCaret' || trouble === 'tookTooLong' || trouble === 'leftRunning';
    let runAgain = () => {
      focusSection();
      runAgainSoon();
    };
    return <InteractiveTrouble notShown={INTERACTIVE_FRAME_TROUBLES[trouble]} count={count} onAgain={canRunAgain ? runAgain : undefined} />;
  }
  if (frameDocument === 'notFetched')
    return <InteractiveTrouble notShown={INTERACTIVE_MISSING_FRAME} count={count} onAgain={askAgain} />;
  if (!stripFrameTimestampParams())
    return <InteractiveTrouble notShown={INTERACTIVE_MISSING_FRAME} count={count} />;
  return <>{artifact !== null &&
      frameDocument !== null &&
      <InteractiveFrame key={artifact} frameDocument={frameDocument.text} artifact={artifact} inputs={inputs} name={name} canWrite={!isViewOnly && canTellUserActivation()} keyboard={keyboard} isDrawn={isDrawn} zoom={zoom} onWrite={onWrite} onCellShown={onCellShown} onCellShownAtAct={onCellShownAtAct} onCellsOffered={onCellsOffered} onKeyForPage={(key) => {
          if (key === 'undo' || key === 'redo') return onKeyForPage(key);
          keyboard.release();
          focusSection();
          return key === 'leave' ? undefined : onKeyForPage(key);
        }} onDrawn={() =>
          setStand({
            of: artifact,
            stands: 'drawn',
          })} onFailed={(fault) =>
          setStand({
            of: artifact,
            stands: fault,
            failedWith: inputs,
          })} onGoneWithKeyboard={onGoneWithKeyboard} />}{!isDrawn && <InteractiveOnItsWay comesAtOnce={artifact === null || frameDocument === null} />}</>;
}

interface InteractiveSheetSectionProps extends InteractiveSheetShared {
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  fix: PlacedViewFix;
  wasKeyPressedLast: () => boolean;
}

export function InteractiveSheetSection({ onKeyDown, fix, wasKeyPressedLast, ...rest }: InteractiveSheetSectionProps) {
  let { sectionRef, runsOn, interactive } = rest;
  let { code } = interactive;
  let [sectionId, wayInId] = [React.useId(), React.useId()];
  let [isFocusByKey, setIsFocusByKey] = React.useState(false);
  let enterRef = React.useRef<((keyAt?: number) => void) | null>(null);
  let enterSoon = (at: number) => void setTimeout(() => enterRef.current?.(at));
  return <div role="presentation" className="absolute inset-0" onKeyDown={(event) => {
      if (!((event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) && event.target === sectionRef.current) || enterRef.current === null)
        return onKeyDown(event);
      event.preventDefault();
      return enterSoon(event.timeStamp);
    }} onFocus={() => setIsFocusByKey(wasKeyPressedLast())} onKeyUp={({ key }) => (key === 'Tab' || key === 'Escape') && setIsFocusByKey(true)} onClick={(event) => event.target === sectionRef.current && enterSoon(event.timeStamp)}><div id={sectionId} role="tabpanel" ref={sectionRef} className="sheet-interactive" tabIndex={0} aria-label={interactive.name} aria-roledescription={INTERACTIVE_SHEET_WORDS.interactive()} aria-describedby={wayInId} data-is-focus-by-key={isFocusByKey}><span id={wayInId} hidden>{INTERACTIVE_SHEET_WORDS.wayIn()}</span><PlacedViewFixContext value={fix}>{code.kind === 'none'
          ? <InteractiveTrouble notShown={INTERACTIVE_NOT_SHOWN_REASONS[code.why]} count={runsOn?.count} />
          : runsOn === null
            ? <InteractiveOnItsWay comesAtOnce />
            : <InteractiveRunning key={code.nodeId} {...rest} runsOn={runsOn} nodeId={code.nodeId} inputs={code.inputs} sectionId={sectionId} enterRef={enterRef} />}</PlacedViewFixContext></div></div>;
}

export function InteractiveOnItsWay({ comesAtOnce }: { comesAtOnce: boolean }) {
  let [comesAtOnceFirst] = React.useState(comesAtOnce);
  return <div aria-hidden className="sheet-interactive-on-its-way" data-comes-at-once={comesAtOnceFirst}><Skeleton decorative width="45%" height={16} className="col-span-full my-xs" /><Skeleton decorative height={128} className="col-span-full rounded-card" />{[1, 2, 3, 4].map((placeholder) =>
        <div key={placeholder} className="flex flex-col gap-sm"><Skeleton decorative width="50%" height={14} /><Skeleton decorative height={20} /></div>,
      )}</div>;
}

export const INTERACTIVE_CODE_TROUBLES: Record<WhyNoChartCode, InteractiveNotShown> = {
  notPublished: {
    why: 'cantBeShown',
    countedAs: 'not_shown_unpublished',
  },
  notCompiled: {
    why: 'cantBeShown',
    countedAs: 'not_shown_not_compiled',
  },
  notFetched: {
    why: 'notLoaded',
    countedAs: 'not_shown_code_unfetched',
  },
  tookCaret: {
    why: 'notLoaded',
    countedAs: 'not_shown_after_chart',
  },
  anotherTookCaret: {
    why: 'notLoaded',
    countedAs: 'not_shown_after_chart',
  },
  tookTooLong: {
    why: 'cantBeShown',
    countedAs: 'not_shown_too_slow',
  },
};
export const INTERACTIVE_FRAME_TROUBLES: Record<InteractiveFault, InteractiveNotShown> = {
  notAModule: {
    why: 'cantBeShown',
    countedAs: 'not_shown_not_a_module',
  },
  threw: {
    why: 'cantBeShown',
    countedAs: 'not_shown_threw',
  },
  misbehaved: {
    why: 'cantBeShown',
    countedAs: 'not_shown_misbehaved',
  },
  inputMissing: {
    why: 'cantBeShown',
    countedAs: 'not_shown_input_missing',
  },
  tooManyRows: {
    why: 'tooMuchData',
    countedAs: 'not_shown_too_much_data',
  },
  notDrawnInSheets: {
    why: 'cantBeShown',
    countedAs: 'not_shown_docs_only',
  },
  tookTooLong: {
    why: 'stopped',
    countedAs: 'not_shown_too_slow',
  },
  tookCaret: {
    why: 'stopped',
    countedAs: 'not_shown_took_keyboard',
  },
  leftRunning: {
    why: 'stopped',
    countedAs: 'not_shown_left_running',
  },
};
export const INTERACTIVE_TROUBLES_FROM_DATA: ReadonlySet<InteractiveFault> = new Set<InteractiveFault>(['threw', 'inputMissing', 'tooManyRows']);
export const INTERACTIVE_MISSING_FRAME: InteractiveNotShown = {
  why: 'notLoaded',
  countedAs: 'not_shown_frame_missing',
};
export const INTERACTIVE_NOT_SHOWN_REASONS: Record<NoChartWhy, InteractiveNotShown> = {
  tooMuchToRead: {
    why: 'tooMuchData',
    countedAs: 'not_shown_too_much_data',
  },
  inputsNotRead: {
    why: 'cantBeShown',
    countedAs: 'not_shown_inputs_unread',
  },
  notAChart: {
    why: 'cantBeShown',
    countedAs: 'not_shown_unknown_view',
  },
};

