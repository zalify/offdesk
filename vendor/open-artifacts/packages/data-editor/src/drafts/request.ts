/**
 * Requests the page sends the agent (Remix, make the page editable, change
 * the design system). The agent acts only on the message's `request`; the
 * `selection` tells it where the person was, as data.
 */

import { uiText } from '../i18n/locale.ts';
import { agentResultMessage, sendFailure } from '@openartifactsai/editor-kit';
import type { AgentSendResult } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { maybeSession } from '../services/session.ts';

/** Where the request came from, for the agent to read as data. */
export interface RequestSelection {
  label: string;
  chip: Record<string, unknown>;
  text: string;
  /** The draft the agent writes this request's changes to (`drafts/<id>`). */
  writeTo?: string | null;
}

export interface PageRequest {
  /** Short label for cards and logs. */
  title: string;
  /** The request itself. */
  request: string;
  selection: RequestSelection;
}

/** An agent can be asked from this page. */
export function canAskAgent(): boolean {
  const current = maybeSession();
  return current !== null && current.canAsk && current.agent !== null && useAgentActivity.getState().available;
}

/** A React hook form of {@link canAskAgent}. */
export function useCanAskAgent(): boolean {
  const available = useAgentActivity((state) => state.available);
  const current = maybeSession();
  return available && current !== null && current.canAsk && current.agent !== null;
}

/**
 * Sends a request and answers how the host took it, saying nothing. Call it in the click that asks: the host stages a
 * request with no click behind it in the agent's chat instead of sending it.
 */
export async function askAgent({ title, request, selection }: PageRequest): Promise<AgentSendResult> {
  const agent = maybeSession()?.agent ?? null;
  if (agent === null) return { status: 'failed', reason: uiText('No agent is connected to this dashboard.') };
  try {
    return await agent.send({ title, text: request, context: { request, selection: { ...selection } } }, { deliver: 'send' });
  } catch (error) {
    return sendFailure(error);
  }
}

/** Says how the host took a request, as a toast. */
export function sayAgentResult(result: AgentSendResult): void {
  const { name, wakesIdle } = useAgentActivity.getState();
  toast.add(agentResultMessage(result, 'this dashboard', { name, wakesIdle }));
}

/** Sends a request; says how the host took it unless it reached the agent. True when it was handed off. */
export async function sendPageRequest(request: PageRequest): Promise<boolean> {
  const result = await askAgent(request);
  // A plain delivery shows itself on the page; one put in the conversation for the person to send is said.
  if (result.status !== 'delivered' || result.drafted) sayAgentResult(result);
  return result.status !== 'failed';
}
