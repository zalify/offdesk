/** A thread's card: the words it is on, its messages, the agent's progress and the reply box; a reaction shows as a chip. */
import type { CommentThread } from '@openartifactsai/runtime';
import { agentSessionLine, draftedText, queuedNote } from '@openartifactsai/editor-kit';
import { Tip } from '@openartifactsai/editor-kit/react';
import { ConfirmDialog, cn } from '@openartifactsai/ui';
import { CircleCheck, CircleDashed, UserRound } from 'lucide-react';
import { Fragment, type ReactNode, type Ref, type RefCallback, useCallback, useEffect, useState } from 'react';
import { assignableIn, mentionsAgent, pressReactionThread, reply, replyGoesToAgent } from './actions.ts';
import { type AssignStep, assignNoteText, assignSteps, assignedLabel } from './assign.ts';
import { Composer, EDITORS_ONLY_SEND_BOX, Initial, type SendBoxSpec, useAssignBox } from './Composer.tsx';
import { Message } from './Message.tsx';
import { annotate } from './marks.ts';
import { MarksAttachment, MarksThumb } from './MarksPicture.tsx';
import { commentDate, commentTime } from './time.ts';
import { seen, useUnread } from './reads.ts';
import { type Hold, agentName, agentNeedsEditAccess, canAskAgent, canComment, docComments, myName, setActive, useCommentUi } from './store.ts';
import { isOwn, reactionCount, resolvedWords } from './threads.ts';
import { unreadIsReply } from './unread.ts';
import { workingThreadOf } from '../presence/places.ts';
import { useClosedTalkLine } from '../suggest/talks.ts';

export interface ThreadCardProps {
  thread: CommentThread;
  hold: Hold | undefined;
  open: boolean;
  /** In the list of every thread: the quoted words show, and the tab's name when it is another tab's. */
  inList?: boolean;
  /** On another tab than the one shown: Enter opens it there. */
  elsewhere?: boolean;
  tabName?: string | null;
  /** Clicked words of the thread with more than one live range: that place can be taken off. */
  removablePlace?: string | null;
  cardRef?: Ref<HTMLDivElement>;
  onOpen(): void;
}

/** Whether a thread hangs on table cells rather than words. */
const onCells = (thread: CommentThread): boolean => {
  const kind = docComments.anchorOf(thread).kind;
  return kind === 'cell' || kind === 'cells';
};

function Quote({ thread, hold }: { thread: CommentThread; hold: Hold | undefined }): ReactNode {
  if (!thread.label) return null;
  if (hold === 'detached')
    return (
      <div className="mb-2 truncate text-[12px] text-chrome-muted" title={onCells(thread) ? 'The cells this was on were deleted' : 'The words this was on were deleted'}>
        <span className="font-medium">was on:</span> <span className="line-through">{thread.label}</span>
      </div>
    );
  return <div className="mb-2 line-clamp-2 border-l-2 border-chrome-muted/50 pl-2 text-[12px] text-chrome-muted">{thread.label}</div>;
}

/** Where the agent is with the thread, under its messages, and the session it works in (its title, model and effort). */
function AgentProgress({ thread }: { thread: CommentThread }): ReactNode {
  const agent = useCommentUi(state => state.agent);
  // Sent while the agent was away and taken since: it works on it now, though the thread still says sent.
  const taken = docComments.store(state => !!agent?.busy && workingThreadOf(state.threads, agent.requests) === thread.id);
  const status = thread.status === 'open' ? thread.agent?.status : undefined;
  if (status !== 'pending' && status !== 'delivered') return null;
  const name = agentName();
  const session = agentSessionLine(agent?.session);
  return (
    <div className="flex items-start gap-1.5 text-[12px] text-chrome-muted" role="status">
      <Initial name={name} agent size="md" />
      <div className="min-w-0 flex-1">
        <span className="block truncate">{status === 'pending' && !taken ? (agent?.busy ? `Queued while ${name} is busy` : queuedNote({ name, ...(agent?.wakesIdle !== undefined ? { wakesIdle: agent.wakesIdle } : {}), ...(agent?.unowned ? { unowned: true } : {}) })) : thread.agent?.drafted ? draftedText(name).label : 'Working…'}</span>
        {session ? (
          <span data-agent-session="" title={session.tip} className="block truncate text-[11px] opacity-80">
            {session.text}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function ReplyBox({ thread }: { thread: CommentThread }): ReactNode {
  const draft = docComments.store(state => state.replies[thread.id]?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  // The person's own "Send to agent" for this reply; until they set it, the box says where the reply would go.
  const [choice, setChoice] = useState<boolean | null>(null);
  useCommentUi(state => state.agent);
  // The draft keeps where it would go, for Resolve's choices on the card.
  const goesToAgent = (text: string, own: boolean | null) => canAskAgent() && (mentionsAgent(text) || (own ?? replyGoesToAgent(thread, text)));
  const setDraft = (text: string) => docComments.store.getState().setReply(thread.id, { text, send: goesToAgent(text, choice) });
  const choose = (send: boolean) => {
    setChoice(send);
    docComments.store.getState().setReply(thread.id, { text: draft, send: goesToAgent(draft, send) });
  };
  const locked = mentionsAgent(draft);
  const sendBox: SendBoxSpec | undefined = canAskAgent() ? { checked: goesToAgent(draft, choice), locked, onChange: choose } : agentNeedsEditAccess() ? EDITORS_ONLY_SEND_BOX : undefined;
  const assignBox = useAssignBox(sendBox?.checked ? null : assignableIn(draft));
  return (
    <div className="mt-3" onClick={event => event.stopPropagation()}>
      <Composer
        compact
        label="Reply"
        placeholder={thread.status === 'resolved' ? 'Reply to reopen…' : 'Reply'}
        submitLabel="Reply"
        value={draft}
        onChange={setDraft}
        busy={busy}
        sendBox={sendBox}
        assignBox={assignBox?.spec}
        onSubmit={text => {
          setBusy(true);
          void reply(thread.id, text, sendBox?.checked, assignBox?.spec.checked ? assignBox.spec.who : null)
            .then(sent => sent && (setChoice(null), assignBox?.reset()))
            .finally(() => setBusy(false));
        }}
        onCancel={() => (draft.trim() ? setDiscard(true) : setActive(null))}
      />
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        title="Discard reply?"
        description="Your unsent reply will be lost."
        confirmLabel="Discard"
        danger
        onConfirm={() => {
          setDraft('');
          setActive(null);
        }}
      />
    </div>
  );
}

/** A reaction made on words: its emoji and how many reacted; a press joins in, or takes the viewer's own back. */
export function ReactionChip({ thread, open, cardRef, onOpen }: Pick<ThreadCardProps, 'thread' | 'open' | 'cardRef' | 'onOpen'>): ReactNode {
  const root = thread.messages[0]!;
  const me = myName();
  const emoji = root.text.trim();
  const joined = root.reactions?.find(reaction => reaction.emoji === emoji)?.authors ?? [];
  const names = [root.author, ...joined.filter(author => author.name !== root.author.name || author.kind !== root.author.kind)].map(author => (isOwn(author, me) ? 'You' : author.name));
  const mine = isOwn(root.author, me) || joined.some(author => isOwn(author, me));
  return (
    <div ref={cardRef} className="flex" data-comment-card={thread.id}>
      <Tip label={`${names.join(', ')} reacted`} side="left">
        <button
          type="button"
          aria-pressed={mine}
          aria-label={`${emoji} ${reactionCount(thread)}: ${names.join(', ')}`}
          disabled={!canComment()}
          onFocus={onOpen}
          onClick={() => {
            onOpen();
            void pressReactionThread(thread);
          }}
          className={cn(
            'flex h-6 items-center gap-1 rounded-full border px-2 leading-none transition-colors disabled:opacity-100',
            mine ? 'border-chrome-accent/35 bg-chrome-accent/10 text-chrome-accent hover:bg-chrome-accent/15' : 'border-chrome-line bg-chrome text-chrome-muted hover:bg-chrome-hover',
            open && 'ring-1 ring-chrome-accent/60',
          )}
        >
          <span className="text-[15px] leading-none">{emoji}</span>
          <span className="text-[12px] tabular-nums">{reactionCount(thread)}</span>
        </button>
      </Tip>
    </div>
  );
}

/** A reply that changed who the thread is assigned to, as one line: "Ana assigned Bo · 10:42". */
function AssignNote({ step }: { step: AssignStep }): ReactNode {
  return (
    <div className="pl-[30px] text-[12px] text-chrome-muted" data-assign-note={step.message.id}>
      {assignNoteText(step, myName())}
      {step.message.at ? (
        <Tip label={commentDate(step.message.at)} side="top">
          <span> · {commentTime(step.message.at)}</span>
        </Tip>
      ) : null}
    </div>
  );
}

/** Focuses the card drawn after (`1`) or before (`-1`) `card` on the page. */
function focusNextCard(card: HTMLElement, step: 1 | -1): void {
  const cards = [...card.ownerDocument.querySelectorAll<HTMLElement>('[data-comment-card]')].sort(
    (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
  );
  cards[cards.indexOf(card) + step]?.focus();
}

/** The share of a card in sight, while the page is shown, that counts as the viewer having seen it. */
const SEEN_SHARE = 0.6;

/** Notes a card with news as seen once enough of it has been in sight; hands its element on to `cardRef`. */
function useSeenCard(id: string, news: boolean, cardRef: Ref<HTMLDivElement> | undefined): RefCallback<HTMLDivElement> {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!news || !element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (document.visibilityState === 'visible' && entries.some(entry => entry.intersectionRatio >= SEEN_SHARE)) {
          seen(id);
          observer.disconnect();
        }
      },
      { threshold: SEEN_SHARE },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, news, element]);
  return useCallback(
    (node: HTMLDivElement | null) => {
      setElement(node);
      if (typeof cardRef === 'function') cardRef(node);
      else if (cardRef) cardRef.current = node;
    },
    [cardRef],
  );
}

/** On a talk about a suggestion that is no longer pending: how it went, and by whom. */
function ClosedTalk({ thread }: { thread: CommentThread }): ReactNode {
  const line = useClosedTalkLine(docComments.anchorOf(thread));
  if (!line) return null;
  return (
    <div className="mb-2 flex items-center gap-1 text-[12px] text-chrome-muted" data-testid="closed-talk">
      <CircleDashed aria-hidden="true" className="size-3.5" />
      {line}
    </div>
  );
}

export function ThreadCard({ thread, hold, open, inList = false, elsewhere = false, tabName, removablePlace, cardRef, onOpen }: ThreadCardProps): ReactNode {
  const news = useUnread(thread) > 0;
  const ref = useSeenCard(thread.id, news, cardRef);
  const unsaved = useCommentUi(state => state.editing?.thread === thread.id);
  const [rootStep, ...steps] = assignSteps(thread);
  if (!rootStep) return null;
  const root = rootStep.message;
  const me = myName();
  const resolved = thread.status === 'resolved';
  const shown = open ? steps : [];
  const replies = steps.filter(step => !step.note).length;
  const assignee = (steps.at(-1) ?? rootStep).after;
  const assigned = assignee === null ? null : assignedLabel(assignee, me);
  const unread = news ? (unreadIsReply(thread) ? '. Has an unread reply.' : '. Unread.') : '';
  return (
    <div
      ref={ref}
      role="article"
      aria-label={`${typeof thread.n === 'number' ? `Comment ${thread.n} by` : 'Comment by'} ${root.author.name}${thread.label ? ` on “${thread.label}”` : ''}${resolved ? '. Resolved.' : ''}${assigned ? `. ${assigned}.` : ''}${unsaved ? '. Unsaved edit.' : ''}${unread}`}
      aria-description={elsewhere && !open ? 'Enter opens this comment in its tab. The Up and Down arrows move between comments.' : undefined}
      data-comment-card={thread.id}
      data-unread={news ? '' : undefined}
      data-open={open ? '' : undefined}
      tabIndex={open ? -1 : 0}
      onClick={() => !open && onOpen()}
      // Its marks are drawn where they are while the card is hovered.
      onPointerEnter={() => annotate.setShown(thread.id)}
      onPointerLeave={() => annotate.store.getState().shown === thread.id && annotate.setShown(null)}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if ((event.key === 'Enter' || event.key === ' ') && !open) {
          event.preventDefault();
          onOpen();
        } else if (event.key === 'Enter' && open) {
          const reply = event.currentTarget.querySelector<HTMLTextAreaElement>('[data-comment-composer] textarea');
          if (!reply) return;
          event.preventDefault();
          reply.focus();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          focusNextCard(event.currentTarget, event.key === 'ArrowDown' ? 1 : -1);
        } else if (event.key === 'Escape' && open) {
          event.preventDefault();
          setActive(null);
        }
      }}
      className={
        inList
          ? cn(
              'relative px-4 py-3 text-chrome-fg outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chrome-focus',
              open ? 'bg-chrome-pressed' : 'cursor-pointer hover:bg-chrome-hover',
              resolved && 'opacity-70',
            )
          : cn(
              'pointer-events-auto relative rounded-[12px] bg-chrome p-3 text-chrome-fg shadow-chrome outline-none transition-[transform,box-shadow] duration-150',
              open ? 'ring-1 ring-chrome-accent/50 shadow-chrome-popup' : 'cursor-pointer hover:shadow-chrome-popup',
              resolved && !open && 'opacity-70',
            )
      }
    >
      {news ? <span aria-hidden="true" data-unread-dot="" className="absolute top-2 left-2 size-1.5 rounded-full bg-chrome-accent" /> : null}
      {inList && tabName ? <div className="mb-1 truncate text-[11px] font-medium uppercase tracking-wide text-chrome-muted">{tabName}</div> : null}
      {inList || hold === 'detached' ? <Quote thread={thread} hold={hold} /> : null}
      {resolved ? (
        <div className="mb-2 flex items-center gap-1 text-[12px] text-chrome-muted">
          <CircleCheck className="size-3.5 text-chrome-accent" />
          {resolvedWords(thread, me, agentName())}
        </div>
      ) : null}
      <ClosedTalk thread={thread} />
      {assigned ? (
        <div className="mb-2 flex" data-assigned={assignee ?? ''}>
          <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-chrome-hover px-2 py-0.5 text-[12px] text-chrome-fg">
            <UserRound aria-hidden="true" className="size-3.5 shrink-0 text-chrome-muted" />
            <span className="truncate">{assigned}</span>
          </span>
        </div>
      ) : null}
      <Message thread={thread} message={root} root open={open} removablePlace={removablePlace} />
      {/* Open, its marks are drawn on the page and its picture shows below as an attachment; closed, a thumbnail. */}
      {inList && !open ? <MarksThumb thread={thread} /> : null}
      {open ? <MarksAttachment thread={thread} message={root} /> : null}
      {shown.length ? (
        <div className="mt-3 flex flex-col gap-3">
          {shown.map(step =>
            step.note ? (
              <AssignNote key={step.message.id} step={step} />
            ) : (
              <Fragment key={step.message.id}>
                <Message thread={thread} message={step.message} root={false} open={open} removablePlace={undefined} />
                {open ? <MarksAttachment thread={thread} message={step.message} /> : null}
              </Fragment>
            ),
          )}
        </div>
      ) : null}
      {!open && replies ? (
        <div className="mt-2 pl-[30px] text-[12px] font-medium text-chrome-muted">
          {replies === 1 ? '1 reply' : `${replies} replies`}
        </div>
      ) : null}
      {!open && unsaved ? (
        <div className="mt-2 pl-[30px] text-[12px] text-chrome-muted" data-unsaved-edit="">
          Unsaved edit
        </div>
      ) : null}
      {open ? (
        <div className="mt-3 empty:hidden">
          <AgentProgress thread={thread} />
        </div>
      ) : null}
      {open && canComment() ? <ReplyBox thread={thread} /> : null}
    </div>
  );
}
