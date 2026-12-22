/**
 * The chip over the canvas while the agent works: "Following the agent" with
 * Stop while the camera follows its new work, or "{n} new" with the side the
 * unseen work lies on, a button that goes there, and Hide. A polite live
 * region says the same for screen readers.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Eye, X } from 'lucide-react';
import { useAgent } from '../services/agent.ts';
import { dismissAgentWork, showAgentWork, stopFollowingAgent, useFollow } from '../services/follow.ts';
import { FOLLOW_WORDS, followPeer, stopFollowingPeer, usePeerFollow } from '../services/peer-follow.ts';
import type { DesignPeer } from '../services/presence.ts';
import type { FollowState, Heading } from '@openartifactsai/editor-kit';
import { Card, ChromeButton, ChromeDivider, Tip } from '@openartifactsai/editor-kit/react';

const ARROWS: Record<Heading, typeof ArrowUp> = { n: ArrowUp, e: ArrowRight, s: ArrowDown, w: ArrowLeft };
const WHERE: Record<Heading, string> = { n: uiText('above'), e: uiText('to the right'), s: uiText('below'), w: uiText('to the left') };

/** "artboard" / "artboards", "note" / "notes". */
const noun = (state: FollowState) => state.of === 'main'
  ? state.unseen === 1 ? uiText('artboard') : uiText('artboards')
  : state.unseen === 1 ? uiText('note') : uiText('notes');

/** What a screen reader hears for a state. */
export function followAnnouncement(state: FollowState, name = uiText('the agent')): string {
  const parts: string[] = [];
  if (state.following) parts.push(uiFormat`Following ${name}. Press Escape to stop.`);
  if (state.unseen > 0) parts.push(uiFormat`${state.unseen} new ${noun(state)} ${WHERE[state.heading]}, out of view.`);
  return parts.join(' ');
}

export function FollowChip() {
  const state = useFollow();
  const name = useAgent((s) => (s.status.available ? s.status.name : uiText('the agent')));
  const Arrow = ARROWS[state.heading];
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {followAnnouncement(state, name)}
      </div>
      {state.following || state.unseen > 0 ? (
        <Card data-follow-chip="" className="p-1 text-[13px]">
          {state.following ? (
            <>
              <span className="flex items-center gap-1.5 pl-2 pr-1">
                <Eye className="size-3.5 shrink-0" aria-hidden />
                {uiText("Following")} {name}
              </span>
              <Tip label={uiFormat`Stop following ${name}. Touching the canvas stops it too.`} shortcut="esc">
                <ChromeButton onClick={() => stopFollowingAgent()}>{uiText("Stop")}</ChromeButton>
              </Tip>
            </>
          ) : (
            <>
              <span className="pl-2 pr-1 text-chrome-muted">{uiFormat`New while ${name} works`}</span>
              <Tip label={uiFormat`Go to the ${state.unseen} new ${noun(state)} ${WHERE[state.heading]}, and follow ${name} for the rest of this request`}>
                <ChromeButton onClick={showAgentWork} aria-label={uiFormat`Show ${state.unseen} new ${noun(state)} ${WHERE[state.heading]}`}>
                  <Arrow className="size-3.5" aria-hidden />
                  {uiFormat`${state.unseen} new`}
                </ChromeButton>
              </Tip>
              <ChromeDivider />
              <Tip label={uiText("Hide this. The view stays where it is.")}>
                <ChromeButton square aria-label={uiText("Hide")} onClick={dismissAgentWork}>
                  <X className="size-3.5" aria-hidden />
                </ChromeButton>
              </Tip>
            </>
          )}
        </Card>
      ) : null}
    </>
  );
}

/** "Following {name}" with Stop, while the view follows another person. */
export function PeerFollowChip() {
  const name = usePeerFollow((s) => s.name);
  const id = usePeerFollow((s) => s.id);
  if (!id) return null;
  return (
    <Card data-follow-chip="" className="p-1 text-[13px]">
      <span className="flex items-center gap-1.5 pl-2 pr-1">
        <Eye className="size-3.5 shrink-0" aria-hidden />
        {FOLLOW_WORDS.chip(name)}
      </span>
      <Tip label={uiFormat`${FOLLOW_WORDS.stop(name)}. Touching the canvas stops it too.`} shortcut="esc">
        <ChromeButton onClick={() => stopFollowingPeer()}>{uiText("Stop")}</ChromeButton>
      </Tip>
    </Card>
  );
}

/** The faces of the people on a page, each a button that follows them. */
export function PageFaces({ peers, onFollow }: { peers: readonly DesignPeer[]; onFollow(): void }) {
  const following = usePeerFollow((s) => s.id);
  if (peers.length === 0) return null;
  const shown = peers.slice(0, 3);
  return (
    <span className="flex shrink-0 items-center -space-x-1 pr-1" role="group" aria-label={FOLLOW_WORDS.onPage(shown.map((peer) => peer.name), peers.length - shown.length)}>
      {shown.map((peer) => (
        <Tip key={peer.id} label={following === peer.id ? FOLLOW_WORDS.stop(peer.name) : FOLLOW_WORDS.follow(peer.name)}>
          <button
            type="button"
            aria-label={following === peer.id ? FOLLOW_WORDS.stop(peer.name) : FOLLOW_WORDS.follow(peer.name)}
            aria-pressed={following === peer.id}
            className="flex size-5 items-center justify-center rounded-full border-2 border-chrome text-[10px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent"
            style={{ background: peer.color }}
            onClick={() => {
              followPeer(peer);
              onFollow();
            }}
          >
            {(peer.name.trim()[0] ?? '?').toUpperCase()}
          </button>
        </Tip>
      ))}
      {peers.length > shown.length ? <span className="pl-1.5 text-[11px] text-chrome-muted">+{peers.length - shown.length}</span> : null}
    </span>
  );
}
