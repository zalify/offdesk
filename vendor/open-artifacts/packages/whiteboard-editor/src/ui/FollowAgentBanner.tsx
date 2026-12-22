/**
 * The banner while the agent works on the board (see
 * `services/follow-agent.ts`): a "Following the agent" tab with Stop at the
 * top edge and the board framed while the camera follows its new work, and
 * a pill on the side where new work lies out of view, with "{n} new" to go
 * there and Hide.
 */

import type { ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from 'lucide-react';
import type { Heading } from '@openartifactsai/editor-kit';
import { cn } from '@openartifactsai/ui';
import { FOLLOW_AGENT_CHANGED_LABELS as CHANGED, FOLLOW_AGENT_LABELS as WORDS } from '../lib/follow-agent.ts';
import { useTurn } from '../services/agent-turn.ts';
import { dismissAgentWork, FOLLOW_AGENT_ATTRIBUTE, showAgentWork, stopFollowingAgent, useFollowAgent } from '../services/follow-agent.ts';
import { useCamera } from '../state/camera.ts';
import { usePresence } from '../state/presence.ts';
import { ChromeButton, Tip } from './chrome.tsx';
import { FollowTab, useBarsShift } from './FollowTab.tsx';

const ARROWS = { n: ArrowUp, e: ArrowRight, s: ArrowDown, w: ArrowLeft } as const;

/** Where the pill sits for each side. */
const PILL_PLACE: Record<Exclude<Heading, 'n'>, string> = {
  s: 'absolute inset-x-0 mx-auto w-max',
  e: 'absolute right-4 top-1/2 -translate-y-1/2',
  w: 'absolute left-4 top-1/2 -translate-y-1/2',
};

const mark = { [FOLLOW_AGENT_ATTRIBUTE]: '' };

function NewWorkPill({ unseen, heading, edge, className, bottom }: { unseen: number; heading: Heading; edge: Heading; className?: string; bottom?: number }): ReactNode {
  const Arrow = ARROWS[heading];
  const tipSide = edge === 'n' ? 'bottom' : 'top';
  const changed = useTurn((state) => state.turn.times.size > 0);
  const words = changed ? CHANGED : { chip: WORDS.chip, count: WORDS.count, go: () => WORDS.go(unseen, heading) };
  return (
    <div
      {...mark}
      role="group"
      aria-label={words.chip}
      data-heading={edge}
      data-notices-below={edge === 'n' ? '' : undefined}
      data-wb-chrome=""
      className={cn('pointer-events-auto flex items-center gap-0.5 rounded-full bg-chrome-accent p-[3px] text-[13px] text-white shadow-chrome', className)}
      style={bottom === undefined ? undefined : { bottom }}
    >
      <Tip label={words.go()} side={tipSide}>
        <ChromeButton className="rounded-full text-inherit hover:bg-white/15" onClick={showAgentWork}>
          <Arrow aria-hidden="true" />
          {words.count(unseen)}
        </ChromeButton>
      </Tip>
      <Tip label={WORDS.hideTip} side={tipSide}>
        <ChromeButton square className="rounded-full text-inherit hover:bg-white/15" aria-label={WORDS.hide} onClick={dismissAgentWork}>
          <X aria-hidden="true" />
        </ChromeButton>
      </Tip>
    </div>
  );
}

export function FollowAgentBanner(): ReactNode {
  const { following, unseen, heading, edge } = useFollowAgent();
  const bottom = useCamera((state) => state.insets.bottom);
  const leading = usePresence((state) => state.leading);
  const withPerson = usePresence((state) => state.following !== null);
  useBarsShift('drop', following && !leading);
  if (!following && unseen === 0) return null;
  const pill = unseen > 0 ? <NewWorkPill unseen={unseen} heading={heading} edge={edge} /> : null;
  const tabs = Number(following) + Number(leading || withPerson);
  return (
    <div
      className="wb-follow wb-follow-agent"
      data-wb-follow-agent-banner=""
      data-framed={following && !leading ? '' : undefined}
      data-tabs={tabs}
      style={{ ['--wb-follow' as string]: 'var(--color-chrome-accent)' }}
    >
      {following && (
        <FollowTab {...mark} role="group" aria-label={WORDS.following} words={WORDS.following} fill="var(--color-chrome-accent)" ink="#ffffff" shaded second={leading} stop={{ word: WORDS.stop, onClick: () => void stopFollowingAgent() }} />
      )}
      <div className="wb-follow-agent-top">{edge === 'n' && pill}</div>
      {unseen > 0 && edge !== 'n' && <NewWorkPill unseen={unseen} heading={heading} edge={edge} className={PILL_PLACE[edge]} bottom={edge === 's' ? bottom : undefined} />}
    </div>
  );
}
