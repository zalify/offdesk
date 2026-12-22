/**
 * Collaboration panels over the board: the Ask panel, the status of
 * requests sent from this page, the comment list, the follow banner and
 * the empty board's guidance.
 *
 * Thread labels, comment text and names are untrusted: rendered as text.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@openartifactsai/ui';
import { useAgent } from '../services/agent.ts';
import { avatarInk } from '../lib/avatar.ts';
import { maybeSession } from '../services/session.ts';
import { usePresence } from '../state/presence.ts';
import { Card, ChromeButton, Tip } from '../ui/chrome.tsx';
import { FollowTab, useBarsShift } from '../ui/FollowTab.tsx';
import { AskPanel } from './AskPanel.tsx';
import { askStatusLabel, isAskPending } from './ask-status.ts';
import { useAsks, type LocalAsk } from './asks.ts';
import { AllComments, Notice, NoticeBanner } from '@openartifactsai/editor-kit/react';
import { useAgentBadge } from './CommentPins.tsx';
import { boardComments } from './comments.ts';
import { EmptyBoard } from './EmptyBoard.tsx';
import { askingPeer, followerCount } from './follow-rules.ts';
import { useMyColor } from './hooks.ts';
import { useCollabPeers } from './peers.ts';

/** Most characters of a request shown in its status row. */
const ASK_ROW_CHARS = 60;

function clip(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

/** One request's status row. */
function AskRow({ ask }: { ask: LocalAsk }) {
  const pending = isAskPending(ask.status);
  const wakesIdle = useAgent((state) => state.wakesIdle);
  const waitingForPerson = useAgent((state) => state.waitingForPerson);
  const label = askStatusLabel(ask.status, { wakesIdle, waitingForPerson, drafted: ask.drafted, thread: ask.thread, uncertain: ask.uncertain });
  return (
    <li className={cn('wb-ask-row', ask.fading && 'wb-ask-row-leaving')} data-status={ask.status}>
      {pending ? <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" /> : <span className="wb-ask-dot" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">{clip(ask.text, ASK_ROW_CHARS)}</span>
      <span className="max-w-[70%] text-right text-chrome-muted">{label}</span>
    </li>
  );
}

/** The status of requests sent from this page. */
function AskStatusList() {
  const asks = useAsks((state) => state.asks);
  const list = [...asks.values()].sort((a, b) => a.at - b.at).slice(-4);
  if (list.length === 0) return null;
  return (
    <Card className="wb-ask-status" data-wb-region="ask-status" tabIndex={-1}>
      <ul aria-label={uiText("Requests to the agent")} aria-live="polite" className="flex w-full flex-col gap-0.5">
        {list.map((ask) => (
          <AskRow key={ask.key} ask={ask} />
        ))}
      </ul>
    </Card>
  );
}

/** The "All comments" panel: the shared one (`@openartifactsai/editor-kit`), under the board's top bar. */
function CommentsPanel() {
  const agent = useAgentBadge();
  return <AllComments comments={boardComments} agent={agent} top={60} hint={uiText("Turn on Comments, then click the board or drag across an area.")} />;
}

/** The words of the follow tab. */
export const FOLLOW_TAB_WORDS = {
  following: (name: string): string => uiFormat`Following ${name.split(/\s+/u)[0] || name}`,
  asked: uiText('You asked everyone to follow'),
  followers: (count: number): string => (count === 1 ? uiText('1 person is following you') : uiFormat`${count} people are following you`),
  followingLabel: uiText('Following'),
  leadingLabel: uiText('Follow me is on'),
  stop: uiText('Stop'),
  askedBy: (name: string): string => uiFormat`${name} asked everyone to follow`,
  askedLabel: uiText('Asked to follow'),
  follow: uiText('Follow'),
  followTip: (name: string): string => uiFormat`See what ${name} sees`,
} as const;

/**
 * While following someone or asking everyone to follow: the board framed in
 * their color, a tab at the top with Stop. When someone else asks everyone
 * to follow and this page does not: a notice with Follow.
 */
function FollowBanner() {
  const following = usePresence((state) => state.following);
  const leading = usePresence((state) => state.leading);
  const peer = useCollabPeers((state) => (following ? state.peers.get(following) : undefined));
  const followers = useCollabPeers((state) => followerCount(state.peers.values(), maybeSession()?.peerId ?? ''));
  const asker = useCollabPeers((state) => (leading || following !== null ? undefined : askingPeer(state.peers.values(), maybeSession()?.peerId ?? '')));
  const mine = useMyColor();
  const shown = leading || (following !== null && peer !== undefined);
  useBarsShift(following !== null ? 'hide' : 'drop', shown);
  if (!shown) {
    if (asker === undefined) return null;
    return (
      <div className="wb-follow" style={{ ['--wb-follow' as string]: asker.color }}>
        <Notice role="group" aria-label={FOLLOW_TAB_WORDS.askedLabel} className="wb-follow-asked" data-wb-follow-asked="" data-wb-chrome="">
          <NoticeBanner
            icon={<span aria-hidden="true" className="wb-follow-dot" />}
            action={
              <Tip label={FOLLOW_TAB_WORDS.followTip(asker.name)} side="bottom">
                <ChromeButton className="shrink-0" onClick={() => usePresence.getState().follow(asker.id)}>
                  {FOLLOW_TAB_WORDS.follow}
                </ChromeButton>
              </Tip>
            }
          >
            {FOLLOW_TAB_WORDS.askedBy(asker.name)}
          </NoticeBanner>
        </Notice>
      </div>
    );
  }
  const fill = leading || !peer ? mine : peer.color;
  const ink = avatarInk(fill);
  const words = leading ? (followers === 0 ? FOLLOW_TAB_WORDS.asked : FOLLOW_TAB_WORDS.followers(followers)) : FOLLOW_TAB_WORDS.following(peer?.name ?? '');
  return (
    <div className="wb-follow" data-framed="" data-leading={leading ? '' : undefined} style={{ ['--wb-follow' as string]: fill }}>
      <FollowTab
        role="group"
        aria-label={leading ? FOLLOW_TAB_WORDS.leadingLabel : FOLLOW_TAB_WORDS.followingLabel}
        words={words}
        fill={fill}
        ink={ink}
        shaded={ink === '#ffffff'}
        stop={{ word: FOLLOW_TAB_WORDS.stop, onClick: () => (leading ? usePresence.getState().setLeading(false) : usePresence.getState().follow(null)) }}
      />
    </div>
  );
}

/** Collaboration panels (place above the board, inside the editor root). */
export function CollabChrome() {
  return (
    <>
      <FollowBanner />
      <CommentsPanel />
      <EmptyBoard />
      <div className="wb-collab-foot">
        <AskStatusList />
        <AskPanel />
      </div>
    </>
  );
}
