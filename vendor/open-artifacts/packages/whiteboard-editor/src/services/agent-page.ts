/**
 * Turns to the page the agent's work lands on (see `lib/agent-page.ts`).
 *
 * Someone using a pointer, or whose focus is not on the board, is taken to
 * the page. Someone working the board from the keyboard stays where they
 * are and hears where the changes are instead. The page does not turn while
 * the person is busy: pressing on the board, typing in an item, writing a
 * comment, in a dialog or menu.
 */

import { boardPages, type ClaimedArea } from '@openartifactsai/whiteboard-core';
import { useComments } from '../collab/comments.ts';
import { useAsks } from '../collab/asks.ts';
import { agentWorkPage, createPageTurner, noteRunChange, startRun, type RunStart } from '../lib/agent-page.ts';
import { onLocalChange, onRemoteChange, useBoard } from '../state/board.ts';
import { usePresence } from '../state/presence.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { canEditBoard } from './actions.ts';
import { useAgent } from './agent.ts';
import { announce, lastAnnouncedAt } from './announce.ts';
import { followingAgentWork } from './follow-agent.ts';
import { openPage, PAGE_MESSAGES } from './pages.ts';

/** A message waiting to be said is tried again this often while another is still being read, ms. */
const SAY_AGAIN_MS = 1500;

const hasOpenOverlay = (): boolean =>
  document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]') !== null;

/** The claims made for this person's requests. */
function ownClaims(): ClaimedArea[] {
  const { asks, tabKey } = useAsks.getState();
  return (useBoard.getState().whole.content.claimed ?? []).filter((claim) => claim.key === tabKey || asks.has(claim.key));
}

/** Says `message` once nothing else has just been said; returns a function that drops it. */
function sayWhenQuiet(message: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = (): void => {
    const last = lastAnnouncedAt();
    if (last !== undefined && Date.now() - last < SAY_AGAIN_MS) {
      timer = setTimeout(attempt, SAY_AGAIN_MS);
      return;
    }
    timer = undefined;
    announce(message);
  };
  attempt();
  return () => {
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** Starts turning to the agent's page; returns a function that stops. */
export function startAgentPageTurns(): () => void {
  let run: RunStart | undefined;
  let pressing = false;
  let pointerLed = false;
  let keyboardLed = false;
  let lastEditAt = -Infinity;
  let unsay: (() => void) | undefined;

  const busy = (): boolean =>
    pressing ||
    useSelection.getState().editing !== null ||
    useTool.getState().commentMode ||
    useComments.getState().draft !== null ||
    hasOpenOverlay() ||
    usePresence.getState().following !== null ||
    followingAgentWork();

  const turner = createPageTurner({
    now: () => performance.now(),
    after(ms, go) {
      const timer = setTimeout(go, ms);
      return () => clearTimeout(timer);
    },
    agentWorking: () => useAgent.getState().busy,
    inView: () => document.visibilityState !== 'hidden',
    openPage: () => useBoard.getState().page,
    occupied: busy,
    lastEditAt: () => lastEditAt,
    begin() {
      run = startRun(useBoard.getState().whole.content, ownClaims());
    },
    find(start) {
      if (run === undefined) return undefined;
      const page = agentWorkPage(run, useBoard.getState().whole.content, ownClaims(), start);
      return page !== undefined && useBoard.getState().page !== start ? null : page;
    },
    turn(page) {
      if (!canEditBoard()) return;
      const active = document.activeElement;
      const onBoard =
        active?.closest('.wb-layer, [data-wb-selection-bar]') != null || (keyboardLed && active !== null && active !== document.body);
      if (pointerLed || !onBoard) {
        if (!busy()) openPage(page);
        return;
      }
      const listed = boardPages(useBoard.getState().whole.content).find((each) => each.id === page);
      if (listed === undefined) return;
      unsay?.();
      unsay = sayWhenQuiet(PAGE_MESSAGES.agentOn(listed.name));
    },
  });

  const press = (event: PointerEvent): void => {
    if (!event.isTrusted) return;
    pressing = true;
    // A press with no pressure from a mouse is a screen reader's click: still keyboard-led.
    const assistive = event.pointerType === 'mouse' && event.pressure === 0;
    pointerLed = !assistive;
    keyboardLed = assistive;
  };
  const release = (): void => {
    pressing = false;
  };
  const key = (event: KeyboardEvent): void => {
    if (!event.isTrusted || ((event.ctrlKey || event.metaKey) && event.key !== 'F6') || /^(Shift|Alt|AltGraph|Control|Meta)$/.test(event.key)) return;
    pointerLed = false;
    keyboardLed = true;
  };
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('keydown', key, true);
  document.addEventListener('visibilitychange', turner.viewChanged);

  const offAgent = useAgent.subscribe((state, previous) => {
    if (state.busy !== previous.busy) turner.agentChanged();
  });
  const changed = (remote: boolean): void => {
    if (run !== undefined) noteRunChange(run, useBoard.getState().whole.content, remote);
    if (!remote) lastEditAt = performance.now();
    turner.boardChanged(remote);
  };
  const offLocal = onLocalChange(() => changed(false));
  const offRemote = onRemoteChange(() => queueMicrotask(() => changed(true)));
  turner.agentChanged();

  return () => {
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('keydown', key, true);
    document.removeEventListener('visibilitychange', turner.viewChanged);
    offAgent();
    offLocal();
    offRemote();
    unsay?.();
    turner.stop();
  };
}
