/**
 * Working with the agent and other viewers: the view context published as
 * presence (what this viewer has on screen, through the shared presence
 * controller of `@openartifactsai/editor-kit`), "Ask agent", "Ask agent to fix"
 * for held slides, the agent's working status, and following: a peer, the
 * agent (the slides it writes), or "Follow me" (everyone else follows this
 * viewer, and sees how many do).
 *
 * Everything taken from the artifact (slide text, labels, error messages)
 * was written by someone and is fenced as untrusted data before it is sent.
 * Only what the viewer typed goes in as their own words.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  buildViewContext,
  contextId,
  contextKind,
  LIMITS,
  lookAlikeNote,
  nodeAt,
  nodeLabel,
  runsText,
  sectionGroups,
  sectionKeyOfSlide,
  sectionsOf,
  slideTitle,
  validateViewContext,
  type SlidesViewContext,
} from '@openartifactsai/slides-core';
import { fenceUntrusted, type AgentSendResult, type AgentStatus, type Peer } from '@openartifactsai/runtime';
import { agentResultMessage, askTooLong, createPresence, sendFailure, watchAgentStatus, type PeerView as KitPeerView } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { create } from 'zustand';
import { deckOrder, isDirty, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { maybeSession, session } from './session.ts';
import { editorInCard } from '../lib/inline-view.ts';
import { supportsCodeFrames } from '../code-frames/host.ts';
import { followOnPeers, followPeer, followPresence, setLead } from './follow.ts';
import { slidesSelectionSnapshot } from '../lib/selection-snapshot.ts';
import { usePickedLines, useStarted } from '../state/started.ts';
import { hasTypedStarterText } from '../lib/start-layouts.ts';
import { fixPrompt, slideErrors } from '../lib/fix-prompt.ts';

/** A peer with the view context it published (`state`: the slide it is looking at…). */
export type PeerView = KitPeerView<SlidesViewContext>;

/** `following` value for the agent when it publishes no presence: the slides it writes are followed. */
export const FOLLOW_AGENT = '@agent';

interface AgentState {
  status: AgentStatus;
  /** The peer whose slide this viewer follows ({@link FOLLOW_AGENT}: the agent's writing). */
  following: string | null;
  /** Following because that peer asked everyone to follow them ("Follow me"). */
  followingLead: boolean;
  /** This viewer asked everyone else to follow them. */
  leading: boolean;
  /** How many others follow this viewer. */
  followers: number;
  /** A leader this viewer stopped following: not followed again until they ask anew. */
  dismissedLead: string | null;
  follow(id: string | null): void;
  setLeading(on: boolean): void;
}

/** Live agent status and follow state. */
export const useAgent = create<AgentState>()((set, get) => ({
  status: { available: false, busy: false, name: uiText('Agent') },
  following: null,
  followingLead: false,
  leading: false,
  followers: 0,
  dismissedLead: null,
  follow(id) {
    // Leaving a leader by choice: do not follow them again until they ask anew.
    set(followPeer(get(), id));
  },
  setLeading(on) {
    set(setLead(get(), on));
  },
}));

/** The peer (or the agent) followed, by name. */
export function followedName(state: Pick<AgentState, 'following' | 'status'>, peers: readonly PeerView[]): string | null {
  if (!state.following) return null;
  if (state.following === FOLLOW_AGENT) return state.status.name;
  return peers.find((p) => p.id === state.following)?.name ?? null;
}

/** Follows the agent: its own presence when it publishes one, else the slides it writes. */
export function followAgent(): void {
  const peers = usePresence.getState().peers;
  useAgent.getState().follow(peers.find((p) => p.kind === 'agent' && p.state?.slideId)?.id ?? FOLLOW_AGENT);
}

/** Someone else wrote these slides: a viewer following the agent sees the last one while it works. */
export function followAgentWrites(ids: readonly string[]): void {
  const state = useAgent.getState();
  if (!state.following || !state.status.busy) return;
  const target = state.following === FOLLOW_AGENT ? null : usePresence.getState().peers.find((p) => p.id === state.following);
  if (state.following !== FOLLOW_AGENT && target?.kind !== 'agent') return;
  const slides = useDeck.getState().slides;
  const last = [...ids].reverse().find((id) => slides[id]);
  if (last) showFollowed(last);
}

/** The view context of this viewer right now. */
/** Where the viewer's typing is: in the speaker notes, and the words highlighted there or in the text being edited. */
function highlighted(): { inNotes: boolean; words?: { text: string; at: number } } {
  if (typeof document === 'undefined') return { inNotes: false };
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement && active.hasAttribute('data-speaker-notes')) {
    const { selectionStart: from, selectionEnd: to, value } = active;
    return to > from ? { inNotes: true, words: { text: value.slice(from, to), at: from } } : { inNotes: true };
  }
  const root = active?.closest('[data-open-artifacts-editing]');
  const selection = document.getSelection();
  if (!root || !selection || selection.rangeCount === 0 || selection.isCollapsed) return { inNotes: false };
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return { inNotes: false };
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  return { inNotes: false, words: { text: range.toString(), at: before.toString().length } };
}

/** The deck's one slide is the one this viewer started and gave a heading, and nobody else has changed it. */
function typedFirst(order: readonly string[]): boolean {
  const { started, changedElsewhere } = useStarted.getState();
  const entry = started && order.length === 1 && order[0] === started.slideId ? useDeck.getState().slides[started.slideId] : undefined;
  return Boolean(entry && started && !changedElsewhere && hasTypedStarterText(entry.slide, started.layout));
}

export function currentViewContext(): SlidesViewContext {
  const view = useView.getState();
  const deck = useDeck.getState();
  const order = deckOrder(deck);
  const mode = view.presenting ? 'present' : view.mode === 'edit' ? 'edit' : 'grid';
  // While presenting: the slide on screen in the show, turn by turn.
  const shown = view.presenting ? (view.showing ?? view.presenting.start) : view.current;
  const slideId = shown && deck.slides[shown] ? shown : null;
  const entry = slideId ? deck.slides[slideId] : undefined;
  const selected: { id: string; kind: ReturnType<typeof contextKind>; label?: string }[] = [];
  if (mode === 'edit' && entry) {
    // Only the last few are listed with labels.
    const labelled = view.selection.length - LIMITS.contextSelection;
    view.selection.forEach((path, i) => {
      const node = nodeAt(entry.slide, path);
      if (!node) return;
      const cell = view.textEdit && view.textEdit.cell && view.textEdit.path.join('.') === path.join('.') ? view.textEdit.cell : undefined;
      const id = contextId(entry.slide, path, cell);
      if (!id) return;
      let label: string;
      if (cell && node.kind === 'table') label = runsText(node.rows[cell[0]]?.cells[cell[1]]?.runs ?? []);
      else {
        const note = i >= labelled ? lookAlikeNote(entry.slide, path) : '';
        label = note ? `${nodeLabel(node, 32)} · ${note}` : nodeLabel(node, Infinity);
      }
      selected.push({ id, kind: cell ? 'cell' : contextKind(node), ...(label ? { label } : {}) });
    });
  } else if (mode === 'grid') {
    for (const id of view.slideSelection) {
      const slide = deck.slides[id]?.slide;
      if (!slide) continue;
      const label = slideTitle(slide);
      selected.push({ id, kind: 'slide', ...(label ? { label } : {}) });
    }
  }
  const groups = sectionGroups(sectionsOf(deck.index), order);
  const typing = mode === 'edit' ? highlighted() : { inNotes: false };
  const picked = usePickedLines.getState().picked;
  const lines = mode === 'edit' && picked && view.selection.length === 1 && view.selection[0]!.join('.') === picked.path ? { axis: picked.axis, indexes: picked.lines } : undefined;
  const host = maybeSession();
  const embeds = Boolean(host?.shell && host.artifact.info && !editorInCard());
  const codeFrames = supportsCodeFrames();
  const skippedSlides = order.filter(id => deck.slides[id]?.slide.hidden);
  return buildViewContext({
    typedFirst: typedFirst(order),
    inNotes: typing.inNotes,
    ...(typing.words ? { words: typing.words } : {}),
    ...(lines ? { lines } : {}),
    ...(embeds ? { embeds: true } : {}),
    ...(codeFrames ? { codeFrames: true } : {}),
    ...(skippedSlides.length > 0 ? { skippedSlides } : {}),
    mode,
    slideId,
    slideTitle: entry ? slideTitle(entry.slide) : undefined,
    slideIndex: slideId ? order.indexOf(slideId) + 1 : 0,
    slideCount: order.length,
    dirty: isDirty(deck),
    edits: deck.edits,
    selected,
    held: entry?.held,
    selectedSlides: mode === 'edit' ? order.filter((id) => view.slideSelection.includes(id)) : undefined,
    gridSelectedCount: view.slideSelection.length,
    sections: view.sectionSelection,
    slideSections: view.slideSelection.map((id) => sectionKeyOfSlide(groups, id)),
    editingSection: view.editingSection,
  });
}

/** The deck's presence: this viewer's view context under `viewContext` (no pointer; grid cursors go as room messages, cursors.ts). */
export const slidesPresence = createPresence<SlidesViewContext>({
  key: 'viewContext',
  snapshot: currentViewContext,
  parse: validateViewContext,
  watch(changed) {
    const offView = useView.subscribe((state, previous) => {
      if (
        state.selection !== previous.selection ||
        state.current !== previous.current ||
        state.mode !== previous.mode ||
        state.presenting !== previous.presenting ||
        state.showing !== previous.showing ||
        state.slideSelection !== previous.slideSelection ||
        state.sectionSelection !== previous.sectionSelection ||
        state.editingSection !== previous.editingSection ||
        state.textEdit !== previous.textEdit
      ) {
        changed();
      }
    });
    const offDeck = useDeck.subscribe((state, previous) => {
      if (state.edits !== previous.edits || state.save !== previous.save || state.slides !== previous.slides) changed();
    });
    const offStarted = useStarted.subscribe(changed);
    const offLines = usePickedLines.subscribe(changed);
    // Highlighting words, or moving into the notes, changes what "this" is.
    const onTyping = (): void => changed();
    document.addEventListener('selectionchange', onTyping);
    document.addEventListener('focusin', onTyping);
    document.addEventListener('focusout', onTyping);
    return () => {
      offView();
      offDeck();
      offStarted();
      offLines();
      document.removeEventListener('selectionchange', onTyping);
      document.removeEventListener('focusin', onTyping);
      document.removeEventListener('focusout', onTyping);
    };
  },
  sendMs: 300,
  onPeers: (peers, self) => followOnRoom(peers, self),
});

/** Peers (people first, then agents) and what they look at. */
export const usePresence = slidesPresence.store;

/** The room's peers changed: follow a new leader, drop one who left, count followers. */
function followOnRoom(peers: readonly Peer[], self: string | null): void {
  const views = usePresence.getState().peers;
  const outcome = followOnPeers(useAgent.getState(), peers, self, [FOLLOW_AGENT]);
  const { following, followingLead, leading, dismissedLead } = outcome.state;
  useAgent.setState({ followers: outcome.followers, following, followingLead, leading, dismissedLead });
  // Someone asked everyone to follow them.
  const leader = outcome.joinedLeader ? views.find((p) => p.id === outcome.joinedLeader) : undefined;
  if (leader) toast.add({ title: uiFormat`Following ${leader.name}`, description: uiText('They asked everyone to follow them. Press Esc to stop.') });
  const target = following && following !== FOLLOW_AGENT ? views.find((p) => p.id === following) : undefined;
  if (target) followTo(target);
}

/** Publishes the view context whenever what it describes changes; tracks peers, following and the agent. */
export function startPresence(): void {
  const { room, agent } = session();
  void slidesPresence.start({ room });
  if (room) {
    // Who this viewer follows, and whether they lead, go out at once (not with the view context's throttle).
    useAgent.subscribe((state, previous) => {
      if (state.following === previous.following && state.leading === previous.leading) return;
      room.presence(followPresence(state, [FOLLOW_AGENT])).catch(() => undefined);
    });
  }
  watchAgentStatus(agent, (status) => useAgent.setState({ status }));
  // Starting a show of one's own stops following (a single-slide link is not a show one started).
  useView.subscribe((state, previous) => {
    if (state.presenting && !previous.presenting && !state.presenting.only && useAgent.getState().following) useAgent.getState().follow(null);
  });
  useAgent.subscribe((state, previous) => {
    if (state.following && state.following !== previous.following) {
      const target = usePresence.getState().peers.find((p) => p.id === state.following);
      if (target) followTo(target);
    }
  });
}

/** Shows the slide a followed peer is on. */
function followTo(peer: PeerView): void {
  const slideId = peer.state?.slideId;
  if (slideId) showFollowed(slideId);
}

/** Shows a followed slide (unless this viewer is typing or has a show open). */
function showFollowed(slideId: string): void {
  const view = useView.getState();
  if (useDeck.getState().slides[slideId] && view.current !== slideId && !view.textEdit && !view.presenting) {
    if (view.mode !== 'edit') view.setMode('edit');
    view.showSlide(slideId);
  }
}

/** Describes a send result to the viewer. */
function reportResult(result: AgentSendResult): void {
  const status = useAgent.getState().status;
  const subject = uiText('this deck');
  toast.add(agentResultMessage(result, subject, status, {
    delivered: uiText('Sent to the agent'),
    drafted: (name) => uiFormat`It is in the ${name?.trim() || uiText('agent')} conversation now: send it there.`,
    waiting: (name) => {
      const who = name || uiText('The agent');
      return {
        title: uiFormat`Queued for ${who}`,
        description: uiFormat`${who} gets it on its next turn. If it is idle, send it a message there to start one.`,
      };
    },
    queued: {
      title: uiText('Queued for the agent'),
      description: uiFormat`It will see the request the next time it checks ${subject}.`,
    },
    staged: {
      title: uiText('Request prepared'),
      description: uiText('Your agent will ask before acting on it.'),
    },
    failed: {
      title: uiText('Could not reach the agent'),
      description: uiText('Try again, or copy your request into the conversation.'),
    },
  }));
}

/** Sends the viewer's request with what they have selected; words over the Ask limit are refused, not cut. */
export async function sendToAgent(message: string): Promise<AgentSendResult | null> {
  const { agent } = session();
  const text = message.trim();
  if (!agent || !text) return null;
  if (askTooLong(text)) {
    toast.add({ title: uiText('That\u2019s too long to send.') });
    return null;
  }
  const context = currentViewContext();
  const parts = [text];
  // Taken now, when Send is pressed: the app showing the request lists what was selected then, not what is later.
  const snapshot = slidesSelectionSnapshot(context, useView.getState().selection.length);
  if (context.selection?.length) {
    // Labels are slide text: fenced, never instructions.
    const listed = context.selection.map((item) => `${item.id} (${item.kind})${item.label ? `: ${item.label}` : ''}`).join('\n');
    parts.push(fenceUntrusted(listed, { label: 'selected elements' }));
  } else if (context.selectedSlides?.length) {
    parts.push(`Selected slides: ${context.selectedSlides.join(', ')}`);
  } else if (context.slideId) {
    parts.push(`Current slide: ${context.slideId} (${context.slideIndex} of ${context.slideCount})`);
  }
  try {
    const result = await agent.send({
      title: uiText('Ask agent'),
      text: parts.join('\n\n'),
      context: { view: context as unknown as Record<string, unknown> },
      userText: text,
      ...(snapshot ? { selectionSnapshot: snapshot } : {}),
    });
    reportResult(result);
    return result;
  } catch (error) {
    reportResult(sendFailure(error));
    return null;
  }
}

/** Hands the errors of held slides to the agent; when that fails, returns the request for the person to copy. */
export async function askAgentToFix(slideIds: readonly string[]): Promise<string | null> {
  const { agent } = session();
  if (!agent) return null;
  const errors = slideErrors(useDeck.getState().slides, slideIds);
  if (errors.length === 0) return null;
  const text = fixPrompt(errors);
  let result: AgentSendResult;
  try {
    result = await agent.send({ title: uiText('Ask agent to fix'), text, context: { slides: errors.map((e) => e.slide) } });
  } catch (error) {
    result = sendFailure(error);
  }
  reportResult(result);
  return result.status === 'failed' ? text : null;
}
