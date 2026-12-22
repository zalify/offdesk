/**
 * The agent's side of every editor: following its status, and telling the
 * person how the host took a request ("Send to agent", "Ask agent to fix").
 * Pure; the editor shows the message (a toast).
 */

import { uiFormat, uiText } from './language.ts';
import { plainLabels, type MessageLabels } from './messages.ts';
import type { AgentCapability, AgentSendResult, AgentSessionInfo, AgentStatus, SelectionSnapshot } from '@openartifactsai/runtime';

/** What {@link selectionSnapshotOf} takes: the selection as the request's `text` names it, taken when Send is pressed. */
export interface SelectionSnapshotInput {
  /** What is selected, e.g. `elements`, `slides`, `area` ({@link SelectionSnapshot}`.kind`). */
  kind: string;
  /** How many are selected; at least `items.length`. */
  count?: number;
  /** The selected things, first ones first; more than the limit are left out (`count` still says how many). */
  items?: ReadonlyArray<{ id: string; kind?: string; label?: string }>;
  /** The noun for `label` (`element` → `3 selected elements`); ignored when `label` is given. */
  noun?: string;
  /** The one-line chip text, when the noun form does not fit (a cell range, a data pick). */
  label?: string;
  where?: string;
  text?: string;
}

/** Most items a snapshot lists (as `SELECTION_SNAPSHOT_LIMITS.items` of `@openartifactsai/protocol`). */
const SNAPSHOT_ITEMS = 20;

/**
 * A request's `selectionSnapshot`: what was selected when the person pressed Send, for the app that shows the request
 * to put beside their words (`3 selected elements`, opened to list them). `null` when nothing is selected. The type
 * server and the daemon check it again; this only shapes it.
 */
export function selectionSnapshotOf(input: SelectionSnapshotInput): SelectionSnapshot | null {
  const items = (input.items ?? [])
    .filter((item) => typeof item.id === 'string' && item.id !== '')
    .slice(0, SNAPSHOT_ITEMS)
    .map((item) => ({ id: item.id, ...(item.kind ? { kind: item.kind } : {}), ...(item.label ? { label: item.label } : {}) }));
  const count = Math.max(Math.floor(input.count ?? 0), items.length);
  if (count < 1) return null;
  const noun = input.noun ?? 'item';
  const label = input.label?.trim() || `${count} selected ${count === 1 ? noun : `${noun}s`}`;
  return {
    kind: input.kind,
    label,
    count,
    ...(items.length ? { items } : {}),
    ...(input.where ? { where: input.where } : {}),
    ...(input.text ? { text: input.text } : {}),
  };
}

/** A message for the person. */
export interface AgentResultMessage {
  title: string;
  description?: string;
}

/** An editor with its own language pack can supply its delivery notices. */
export interface AgentNotices {
  delivered: string;
  drafted: (name?: string) => string;
  queued: AgentResultMessage;
  waiting: (name: string) => AgentResultMessage;
  staged: AgentResultMessage;
  failed: Required<AgentResultMessage>;
}

/**
 * How the host took a request, for a toast. `subject` names what the agent
 * checks next ("this design", "this deck", "this board"). `agent` is its
 * status: one that is not woken while it idles (`wakesIdle: false`) gets a
 * queued request on its next turn, which the person starts.
 */
export function agentResultMessage(
  result: Pick<AgentSendResult, 'status' | 'reason' | 'drafted'>,
  subject: string,
  agent?: Pick<AgentStatus, 'name' | 'wakesIdle'>,
  notices?: AgentNotices,
): AgentResultMessage {
  switch (result.status) {
    case 'delivered':
      return result.drafted
        ? { title: notices?.drafted(agent?.name) ?? draftedText(agent?.name).sent }
        : { title: notices?.delivered ?? uiText('Sent to the agent') };
    case 'queued':
      if (agent?.wakesIdle === false) {
        if (notices) return notices.waiting(agent.name);
        const name = agent.name || uiText('The agent');
        return { title: uiFormat`Queued for ${name}`, description: uiFormat`${name} gets it on its next turn. If it is idle, send it a message there to start one.` };
      }
      return notices?.queued ?? { title: uiText('Queued for the agent'), description: uiFormat`It will see the request the next time it checks ${subject}.` };
    case 'staged':
      return notices?.staged ?? { title: uiText('Request prepared'), description: uiText('Your agent will ask before acting on it.') };
    default:
      return {
        title: notices?.failed.title ?? uiText('Could not reach the agent'),
        description: result.reason ?? notices?.failed.description ?? uiText('Try again, or copy your request into the conversation.'),
      };
  }
}

/**
 * Where the agent works, for the line under "Working…" in a comment thread: the session's title in its app (else the
 * app), then the model with its effort (`“Fix the header” · Gemini 4 Carbon (High)`); `tip` says each part on a line of
 * its own. `null` when the status names no session (a guest's page, a host that does not say).
 */
export function agentSessionLine(session: AgentSessionInfo | null | undefined, labels?: MessageLabels): { text: string; tip: string } | null {
  if (!session) return null;
  const { uiText, uiFormat } = labels ?? plainLabels;
  const { app, title, model, effort } = session;
  const where = title ? `“${title}”` : app;
  const what = model ? (effort ? `${model} (${effort})` : model) : effort ? uiFormat`Effort: ${effort}` : undefined;
  const text = [where, what].filter(Boolean).join(' · ');
  if (!text || (!title && !model && !effort)) return null;
  const tip = [title ? `${app ? uiFormat`${app} session` : uiText('Session')}: ${title}` : app, model ? uiFormat`Model: ${model}` : undefined, effort ? uiFormat`Effort: ${effort}` : undefined].filter(Boolean).join('\n');
  return { text, tip };
}

/** Whether the page's language is Chinese (the Shell's rule: `zh*` → Simplified Chinese). */
function chinese(): boolean {
  try {
    return /^zh\b/i.test(globalThis.navigator?.language ?? '');
  } catch {
    return false;
  }
}

/**
 * The words for a request put in the agent's conversation for the person to send there (`drafted`), as the Shell
 * says them: `sent` after sending, `via` for a thread or request that went that way (`label`: the same, as a label
 * of its own). English, or Simplified Chinese when the page's language is Chinese.
 */
export function draftedText(agentName?: string | null, zh = chinese()): { sent: string; via: string; label: string } {
  const name = String(agentName ?? '').trim();
  return zh
    ? { sent: `已放进 ${name || '智能体'} 的对话：到那里发出去。`, via: '在对话里，等你发出', label: '在对话里，等你发出' }
    : { sent: uiFormat`It is in the ${name || 'agent'} conversation now: send it there.`, via: uiText('in the conversation, for you to send'), label: uiText('In the conversation, for you to send') };
}

/**
 * The words for a comment sent on an artifact that no agent session owns yet (`AgentStatus.unowned`): nothing is woken
 * until the person picks or starts a session in Ask Agent. English, or Simplified Chinese when the page's language is
 * Chinese (matching {@link draftedText}).
 */
export function unownedText(zh = chinese()): { title: string; description: string; note: string } {
  return zh
    ? {
        title: '已暂存给智能体',
        description: '当前文档还没有关联任何智能体会话。请打开右上角 Ask Agent 选择或新建一个会话来接手。',
        note: '尚未关联智能体会话：请打开 Ask Agent 选择或新建会话',
      }
    : {
        title: 'Saved for an agent',
        description: 'No session owns this artifact yet. Open Ask Agent to pick a session or start one.',
        note: 'No session owns this yet: open Ask Agent to hand it over',
      };
}

/**
 * Longest Ask a person can send from an editor, in UTF-8 bytes of the trimmed words: what the Shell's Ask and
 * claude.ai's take (`MAX_ASK_BYTES` of `@openartifactsai/protocol`). Longer words are refused when sent, with
 * {@link ASK_TOO_LONG} and the draft kept, never cut. What the editor adds after them (the selection, the slide) does
 * not count: the type server keeps room for it.
 */
export const ASK_TEXT_BYTES = 8000;

/** What an editor says when an Ask is over {@link ASK_TEXT_BYTES} (as the Shell's Ask says it). */
export const ASK_TOO_LONG = uiText('That\u2019s too long to send.');

const utf8 = new TextEncoder();

/** Whether the person's words are over {@link ASK_TEXT_BYTES} once trimmed. */
export function askTooLong(words: string): boolean {
  return utf8.encode(words.trim()).length > ASK_TEXT_BYTES;
}

/** A failed send result for an error thrown while sending. */
export function sendFailure(error: unknown): AgentSendResult {
  return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
}

/** Follows the agent's status (none without an agent); returns a function that stops. */
export function watchAgentStatus(agent: AgentCapability | null | undefined, onStatus: (status: AgentStatus) => void, onUnavailable?: () => void): () => void {
  if (!agent) return () => {};
  let stopped = false;
  let received = false;
  agent.status().then(
    (status) => {
      if (!stopped && !received) onStatus(status);
    },
    () => { if (!stopped && !received) onUnavailable?.(); },
  );
  const off = agent.onStatus(status => {
    if (!stopped) { received = true; onStatus(status); }
  });
  return () => {
    stopped = true;
    off();
  };
}
