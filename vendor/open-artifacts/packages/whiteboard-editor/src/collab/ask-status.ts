/**
 * Where a request to the agent stands, as this page tracks it.
 *
 * A request is sent (`sending`), then the host either hands it to the agent
 * (`delivered`) or keeps it for later (`queued`). From then on the host says
 * where it stands, by the id the send answered (`AgentStatus.requests`): it
 * waits, the agent took it, the turn that took it ended. Once the agent claims
 * ground on the board with the request's claim key, the request is
 * `working`; when the agent deletes that claim it is `done`. A claim that
 * expires because the agent never deleted it ends the request as `stopped`,
 * and a request the host could not take is `failed`.
 *
 * Pure: no stores, no DOM, so the transitions are unit-tested.
 */

import { uiText } from '../i18n/locale.ts';
import { draftedText } from '@openartifactsai/editor-kit';
import { isArtifactError, type AgentSendResult } from '@openartifactsai/runtime';

/** Where a request stands. */
export type AskStatus = 'sending' | 'queued' | 'delivered' | 'working' | 'done' | 'stopped' | 'failed';

/** Every status, in the order a request moves through them. */
export const ASK_STATUSES: readonly AskStatus[] = ['sending', 'queued', 'delivered', 'working', 'done', 'stopped', 'failed'];

/** Short labels shown on the board next to a request. */
export const ASK_STATUS_LABELS: Readonly<Record<AskStatus, string>> = {
  sending: uiText('Sent to the agent'),
  queued: uiText('Queued'),
  delivered: uiText('Sent to the agent'),
  working: uiText('Working\u2026'),
  done: uiText('The agent answered. Check the chat.'),
  stopped: uiText('The agent couldn\u2019t finish.'),
  failed: uiText('Not sent'),
};

interface AskLabelOptions {
  wakesIdle?: boolean;
  waitingForPerson?: boolean;
  drafted?: boolean;
  uncertain?: boolean;
  thread?: string;
}

export type AskNotice = 'question' | 'failed' | 'reply';

/** Only direct requests can change the badge. Comments have their own reply indicators. */
export function askNotice(asks: Iterable<AskAgentState>, busy: boolean, waiting: boolean): AskNotice | undefined {
  if (waiting) return 'question';
  if (busy) return;
  let last: AskAgentState | undefined;
  for (const ask of asks) {
    if (ask.thread || (last && ask.at < last.at)) continue;
    last = ask;
  }
  if (last?.status === 'failed' || last?.status === 'stopped') return 'failed';
  if (last?.status === 'done' && !last.drafted) return 'reply';
}

/** A lost connection can hide a successful send. A refusal from the host cannot. */
export function sendMayHaveArrived(error: unknown): boolean {
  return !isArtifactError(error) || error.code === 'unavailable';
}

/** An idle agent that is not woken will see the queued request on its next turn. */
export function askStatusLabel(status: AskStatus, options: AskLabelOptions = {}): string {
  const { wakesIdle, waitingForPerson, drafted, uncertain, thread } = options;
  if (status === 'queued' && wakesIdle === false) return uiText('Queued for its next turn');
  if (status === 'delivered' && drafted) return draftedText().label;
  if (waitingForPerson && (status === 'working' || status === 'delivered')) return uiText('The agent needs you in the chat.');
  if (status === 'failed' && uncertain) return thread ? uiText('May not have sent. Check the comments.') : uiText('May not have sent.');
  if (status === 'stopped' && thread) return uiText('The agent couldn\u2019t finish. Saved as a comment.');
  return ASK_STATUS_LABELS[status];
}

/** How long a finished request stays drawn before it fades (ms). */
export const ASK_LINGER_MS = 3000;

/** How long a request's area takes to fade in or out (ms). */
export const ASK_FADE_MS = 420;

/** Most characters of a request's words shared with other viewers. */
export const MAX_SHARED_ASK_TEXT = 120;

/** How often pending requests are published again to other viewers (ms). */
export const SHARED_ASK_REBROADCAST_MS = 25_000;

/** True once a request will not change any more. */
export function isAskSettled(status: AskStatus): boolean {
  return status === 'done' || status === 'stopped' || status === 'failed';
}

/** True while a request waits for, or is being worked on by, the agent. */
export function isAskPending(status: AskStatus): boolean {
  return !isAskSettled(status);
}

/** The status right after the host answered a send. */
export function askStatusAfterSend(result: Pick<AgentSendResult, 'status'>): AskStatus {
  switch (result.status) {
    case 'delivered':
      return 'delivered';
    case 'queued':
    case 'staged':
      return 'queued';
    default:
      return 'failed';
  }
}

/**
 * The status after the board's claims changed.
 *
 * @param status - The request's current status.
 * @param claimed - The board holds a claim with the request's key.
 * @param expired - The claim with the request's key was just dropped by expiry
 *   (nobody rewrote it for too long) rather than deleted by the agent.
 */
export function askStatusAfterClaims(status: AskStatus, claimed: boolean, expired = false): AskStatus {
  if (isAskSettled(status)) return status;
  if (claimed) return 'working';
  if (status === 'working') return expired ? 'stopped' : 'done';
  return status;
}

/**
 * The status after the agent went idle. A request it had in hand but never
 * claimed ground for (it answered in the conversation instead) is done.
 */
export function askStatusAfterIdle(status: AskStatus, claimed: boolean): AskStatus {
  if (claimed || isAskSettled(status)) return status;
  return status === 'delivered' || status === 'working' ? 'done' : status;
}

/** What {@link asksAfterRequests} and {@link asksAfterIdle} read of a request. */
export interface AskAgentState {
  key: string;
  status: AskStatus;
  /** When it was sent (epoch ms). */
  at: number;
  /** Sent from a comment thread: its status follows the thread. */
  thread?: string;
  /** The id the host follows it by (the send's answer): what {@link AgentRequestView.id} names. */
  requestId?: string;
  /** Put in the agent's conversation for the person to send there. */
  drafted?: boolean;
}

/** One entry of the agent status's `requests`: where the host says a request stands. */
export interface AgentRequestView {
  id: string;
  state: 'waiting' | 'drafted' | 'taken' | 'done' | 'stopped' | 'failed';
}

/**
 * The status of a request the host follows, from where the host says it stands. The page reads the state; it works
 * nothing out from counts or from when the agent was busy.
 *
 * - `waiting` is `queued`, `taken` and `drafted` are `delivered`; `done`, `stopped` and `failed` are themselves.
 * - A claim with the request's key on the board says more than the host knows (the agent is at work on this request,
 *   here): while it is there the request is `working`, whatever the host says, and the claim going ends it
 *   ({@link askStatusAfterClaims}).
 * - A settled request stays settled.
 */
export function askStatusFromRequest(status: AskStatus, state: AgentRequestView['state'], claimed: boolean): AskStatus {
  if (isAskSettled(status) || status === 'sending') return status;
  if (claimed || status === 'working') return status;
  switch (state) {
    case 'waiting':
      return 'queued';
    case 'taken':
    case 'drafted':
      return 'delivered';
    default:
      return state;
  }
}

/**
 * What the host's list of requests does to this page's, as patches by claim key: each request the list names (by the
 * id its send answered) takes the status the host says. One the list does not name keeps its own: the host has not
 * heard of it yet, or said it was settled long enough ago. A comment's request follows its thread.
 *
 * @param claimed - The claim keys the board holds.
 */
export function asksAfterRequests(
  asks: Iterable<AskAgentState>,
  requests: readonly AgentRequestView[],
  claimed: ReadonlySet<string>,
): Map<string, Partial<Pick<AskAgentState, 'status' | 'drafted'>>> {
  const said = new Map(requests.map((request) => [request.id, request.state]));
  const patches = new Map<string, Partial<Pick<AskAgentState, 'status' | 'drafted'>>>();
  for (const ask of asks) {
    const state = ask.thread === undefined && ask.requestId !== undefined ? said.get(ask.requestId) : undefined;
    if (state === undefined) continue;
    const status = askStatusFromRequest(ask.status, state, claimed.has(ask.key));
    const drafted = state === 'drafted' && status === 'delivered' && !ask.drafted;
    if (status !== ask.status || drafted) patches.set(ask.key, { ...(status !== ask.status ? { status } : {}), ...(drafted ? { drafted: true } : {}) });
  }
  return patches;
}

/**
 * For a host that does not say where requests stand (no `requests` in the agent status): the agent going idle settles
 * what it had in hand before its turn started ({@link askStatusAfterIdle}). A host that follows requests says so
 * itself, and this is not used.
 *
 * @param busySince - When the agent's turn started (epoch ms).
 */
export function asksAfterIdle(asks: Iterable<AskAgentState>, busySince: number, claimed: ReadonlySet<string>): Map<string, Partial<Pick<AskAgentState, 'status'>>> {
  const patches = new Map<string, Partial<Pick<AskAgentState, 'status'>>>();
  for (const ask of asks) {
    if (ask.at > busySince) continue;
    const next = askStatusAfterIdle(ask.status, claimed.has(ask.key));
    if (next !== ask.status) patches.set(ask.key, { status: next });
  }
  return patches;
}
