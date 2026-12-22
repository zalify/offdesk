/**
 * The empty board's guidance: for its owner while an agent takes requests,
 * the starters (`StartBoard.tsx`); otherwise one tip about asking the agent,
 * with a small scene acting it out, shown once for the scene's length (plus a moment)
 * or until the person starts; and, while the agent fills an empty board,
 * its cursor wandering there with the working line (or, while it waits on
 * the person, "Waiting for you in the chat").
 *
 * What the tips say and how long they show is in `empty-tips.ts`; the
 * scenes are drawn by `tip-scenes.ts`. Viewers and commenters see neither.
 */

import { uiText } from '../i18n/locale.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isApplePlatform } from '../lib/tools.ts';
import { useAgent } from '../services/agent.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { usePreferences } from '../state/preferences.ts';
import { useCoarsePointer, useMediaQuery } from '../ui/hooks.ts';
import { TURN_WORDS } from '../lib/agent-turn.ts';
import { useTurn } from '../services/agent-turn.ts';
import { TIP_ENDING_EVENTS, WAITING_LATE, dismissesTip, emptyBoardTips, pickTip, startedLine, waitingLineAt, workingLabel, type TipSceneKey } from './empty-tips.ts';
import { hasRoom } from './presence.ts';
import { playTipScene } from './tip-scenes.ts';
import { StartBoard } from './StartBoard.tsx';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** True once the person clicked or pressed a key (other than focus moves and modifiers) while `enabled`. */
function useFirstInput(enabled: boolean): boolean {
  const [acted, setActed] = useState(false);
  useEffect(() => {
    if (!enabled || acted) return;
    const markActed = (): void => setActed(true);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (dismissesTip(event.key)) markActed();
    };
    window.addEventListener('pointerdown', markActed, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', markActed, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [enabled, acted]);
  return acted;
}

/** True once the page has been visible (a tab opened in the background waits to show its tip). */
function useDocumentHasBeenVisible(): boolean {
  const [seen, setSeen] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    if (seen) return;
    const onChange = (): void => {
      if (document.visibilityState !== 'hidden') setSeen(true);
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [seen]);
  return seen;
}

/** A tip's scene, playing in its own box. */
function TipScene({ scene, name, mac, rest }: { scene: TipSceneKey; name: string; mac: boolean; rest: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => (host.current === null ? undefined : playTipScene(host.current, scene, { rest, mac, name })), [scene, name, mac, rest]);
  return <div ref={host} data-scene={scene} className="wb-empty-scene" />;
}

interface EmptyBoardTipProps {
  touch: boolean;
  name: string;
  slash: boolean;
  /** Picks the tip (0 ≤ chance < 1), fixed for the page. */
  chance: number;
  /** The tip is going (the person started, or its time is up). */
  gone: boolean;
  onUp: () => void;
  onShown: () => void;
}

/** One tip: shows, plays its scene, and fades once gone. */
function EmptyBoardTip({ touch, name, slash, chance, gone, onUp, onShown }: EmptyBoardTipProps) {
  const [up, setUp] = useState(false);
  useEffect(() => {
    setUp(true);
    onUp();
  }, [onUp]);
  const mac = isApplePlatform();
  const reduced = useMediaQuery(REDUCED_MOTION);
  const tips = emptyBoardTips({ touch, name, mac, slash, embeds: true });
  const [picked] = useState(() => pickTip(tips, chance));
  // The same tip while it still applies (its words may follow the agent's name).
  const current = tips.find((tip) => tip.scene === picked?.scene);
  const scene = (current ?? picked)?.scene;
  // A tip stays until the person scrolls or pinches (a click or key ends it too); one that no longer applies goes at once.
  const applies = current !== undefined;
  useEffect(() => {
    if (!applies) {
      const timer = setTimeout(onShown, 0);
      return () => clearTimeout(timer);
    }
    for (const type of TIP_ENDING_EVENTS) window.addEventListener(type, onShown, { capture: true, passive: true, once: true });
    return () => {
      for (const type of TIP_ENDING_EVENTS) window.removeEventListener(type, onShown, true);
    };
  }, [applies, onShown]);
  const [goneAtMount] = useState(gone);
  const { words, keys } = current ?? picked ?? { words: '' };
  const [before = '', after = ''] = words.split('{}');
  return (
    <>
      <div aria-hidden="true" className="wb-empty-tip" data-up={up && !gone ? '' : undefined}>
        {scene === undefined || goneAtMount ? null : <TipScene scene={scene} name={name} mac={mac} rest={reduced} />}
        <p className="wb-empty-line">
          <span className="wb-empty-label">{uiText("Tip")}</span> {before}
          {keys === undefined ? null : (
            <span className="wb-empty-keys">
              {keys.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </span>
          )}
          {after}
        </p>
      </div>
      <p className="sr-only">{startedLine({ touch, name, mac })}</p>
    </>
  );
}

/**
 * The working line on the empty board: it says the agent is working, then
 * how long it usually takes, then that it takes longer than usual. Its clock
 * stops while the agent waits on the person.
 */
function useWaitingLine(name: string, waits: boolean): string {
  const spent = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (waits) return;
    const from = Date.now() - spent.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = (): void => {
      const now = Date.now() - from;
      spent.current = now;
      setElapsed(now);
      const { forMs } = waitingLineAt(now, name);
      if (Number.isFinite(forMs)) timer = setTimeout(tick, Math.max(50, forMs));
    };
    tick();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      spent.current = Date.now() - from;
    };
  }, [waits, name]);
  return waitingLineAt(elapsed, name).text;
}

/** The agent's cursor wandering the empty board with its working line, or "Waiting for you in the chat". */
function EmptyBoardWaiting({ name, waits }: { name: string; waits: boolean }) {
  const line = useWaitingLine(name, waits);
  const text = waits ? TURN_WORDS.waiting : line;
  return (
    <div className="wb-empty-busy">
      <div aria-hidden="true" className="wb-empty-stage">
        <div className="wb-empty-agent" data-waits={waits ? '' : undefined}>
          <svg className="wb-cursor-arrow" width="18" height="18" viewBox="0 0 18 18">
            <path d="M2 1.5 L15.5 8.2 L9.3 9.6 L6.4 15.8 Z" fill="var(--wb-agent)" stroke="white" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
          <span className="wb-cursor-name">
            <span className={waits ? undefined : 'wb-shimmer'}>{text}</span>
          </span>
        </div>
      </div>
      <span className="sr-only" role="status">
        {waits ? TURN_WORDS.waiting : line === WAITING_LATE ? WAITING_LATE : workingLabel(name)}
      </span>
    </div>
  );
}

interface EmptyBoardStateProps {
  /** No tip has shown yet. */
  fresh: boolean;
  /** The tip is up. */
  begun: boolean;
  gone: boolean;
  chance: number;
  onUp: () => void;
  onShown: () => void;
  /** The starters are up: they take the tip's place. */
  starters: boolean;
}

/** The tip while the agent can be asked, or the working line while it works. */
function EmptyBoardState({ fresh, begun, gone, chance, onUp, onShown, starters }: EmptyBoardStateProps) {
  const available = useAgent((state) => state.available);
  const phase = useTurn((state) => state.turn.phase);
  const name = useAgent((state) => state.name);
  // The agent claiming ground (a request in hand) ends the tip.
  const claiming = useBoard((state) => (state.board.content.claimed?.length ?? 0) > 0);
  const touch = useCoarsePointer();
  const letterKeys = usePreferences((state) => state.letterKeys);
  const visible = useDocumentHasBeenVisible();
  const working = phase === 'working' || phase === 'waits';
  useEffect(() => {
    if ((claiming || working) && begun) onShown();
  }, [claiming, working, begun, onShown]);
  if (working) {
    return (
      <div className="wb-empty">
        <EmptyBoardWaiting name={name} waits={phase === 'waits'} />
      </div>
    );
  }
  if (!available || starters) return null;
  return (
    <div className="wb-empty">
      {!(fresh && claiming) && visible ? (
        <EmptyBoardTip touch={touch} name={name} slash={letterKeys && hasRoom()} chance={chance} gone={gone || claiming} onUp={onUp} onShown={onShown} />
      ) : null}
    </div>
  );
}

/** The empty board's starters or tip, or the agent's working line (nothing once the board has content). */
export function EmptyBoard() {
  const empty = useBoard((state) => state.status === 'ready' && state.board.content.elements.length === 0);
  const filled = useBoard((state) => state.status === 'ready' && state.board.content.elements.length > 0);
  const canEdit = maybeSession()?.canEdit ?? false;
  const acted = useFirstInput(canEdit);
  const [chance] = useState(Math.random);
  const [phase, setPhase] = useState<'new' | 'up' | 'over'>('new');
  const markUp = useCallback(() => setPhase((current) => (current === 'new' ? 'up' : current)), []);
  const markOver = useCallback(() => setPhase('over'), []);
  // Once the board has had content, the tip is over for good.
  useEffect(() => {
    if (filled) setPhase('over');
  }, [filled]);
  const [starters, setStarters] = useState(false);
  if (!canEdit) return null;
  return (
    <>
      <StartBoard onUp={setStarters} />
      {empty ? <EmptyBoardState fresh={phase === 'new'} begun={phase === 'up'} gone={acted || phase === 'over'} chance={chance} onUp={markUp} onShown={markOver} starters={starters} /> : null}
    </>
  );
}
