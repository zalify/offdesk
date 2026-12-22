/** Pure aggregator and preferences for the Overview / What's new panel. */
import type { CommentThread } from '@openartifactsai/runtime';
import type { DocVersion } from '@openartifactsai/runtime/doc-api';
import { turnOf } from './activity.ts';

const AUTO_OPEN_KEY = 'oa-docs.overview.auto-open';
const SUMMARIZE_OPEN_KEY = 'oa-docs.overview.summarize-on-open';

export function readOverviewPrefs(): { autoOpen: boolean; summarizeOnOpen: boolean } {
  try {
    return {
      autoOpen: localStorage.getItem(AUTO_OPEN_KEY) === '1',
      summarizeOnOpen: localStorage.getItem(SUMMARIZE_OPEN_KEY) === '1',
    };
  } catch {
    return { autoOpen: false, summarizeOnOpen: false };
  }
}

export function writeOverviewAutoOpen(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_OPEN_KEY, enabled ? '1' : '0');
  } catch {
    // Optional.
  }
}

export function writeOverviewSummarizeOnOpen(enabled: boolean): void {
  try {
    localStorage.setItem(SUMMARIZE_OPEN_KEY, enabled ? '1' : '0');
  } catch {
    // Optional.
  }
}

export interface OverviewThreadItem {
  thread: CommentThread;
  kind: 'mention' | 'reply' | 'assigned';
  label: string;
  tab: string | null;
}

export interface ContributorSummary {
  name: string;
  edits: number;
  latestAt: string;
}

export interface OverviewSummary {
  waitingInTab: OverviewThreadItem[];
  otherTabsCount: number;
  assignedCount: number;
  contributors: ContributorSummary[];
  caughtUp: boolean;
}

function mentionsName(text: string, meLower: string): boolean {
  if (!meLower) return false;
  const haystack = text.toLowerCase();
  const needle = `@${meLower}`;
  let idx = haystack.indexOf(needle);
  while (idx >= 0) {
    const after = haystack[idx + needle.length];
    if (!after || !/[a-z0-9_]/i.test(after)) return true;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return false;
}

export function summarizeOverview(
  threads: readonly CommentThread[],
  versions: readonly DocVersion[],
  me: string,
  activeTab: string,
  tabOf: (thread: CommentThread) => string | null,
  sinceAt?: number | null,
): OverviewSummary {
  const meLower = me.trim().toLowerCase();

  const waitingInTab: OverviewThreadItem[] = [];
  let otherTabsCount = 0;
  let assignedCount = 0;

  for (const thread of threads) {
    if (thread.status !== 'open') continue;
    const tab = tabOf(thread);
    const inActiveTab = tab === activeTab || tab === null;
    const last = thread.messages.at(-1);
    if (!last) continue;

    const turn = turnOf(thread, me);
    const assignment = thread.messages.findLast(message => message.assignee !== undefined)?.assignee;
    const assignedToMe = turn === 'you' && assignment?.toLowerCase() === meLower;
    const mentionedMe =
      !!meLower &&
      thread.messages.some(m => m.author.name.toLowerCase() !== meLower && mentionsName(m.text, meLower));
    const repliedToMe =
      thread.messages.length > 1 &&
      last.author.name.toLowerCase() !== meLower &&
      thread.messages.slice(0, -1).some(m => m.author.name.toLowerCase() === meLower);

    let item: OverviewThreadItem | null = null;
    if (assignedToMe) {
      assignedCount++;
      item = { thread, kind: 'assigned', label: 'Assigned to you', tab };
    } else if (mentionedMe) {
      item = { thread, kind: 'mention', label: 'Mentioned you', tab };
    } else if (repliedToMe) {
      item = { thread, kind: 'reply', label: 'Replied to you', tab };
    }

    if (item) {
      if (inActiveTab) waitingInTab.push(item);
      else otherTabsCount++;
    }
  }

  const byAuthor = new Map<string, ContributorSummary>();
  for (const ver of versions) {
    if (sinceAt && Date.parse(ver.at) <= sinceAt) continue;
    const name = ver.name || (ver.by === 'agent' ? 'Agent' : 'Unknown');
    const existing = byAuthor.get(name);
    if (existing) {
      existing.edits++;
      if (Date.parse(ver.at) > Date.parse(existing.latestAt)) existing.latestAt = ver.at;
    } else {
      byAuthor.set(name, { name, edits: 1, latestAt: ver.at });
    }
  }
  const contributors = [...byAuthor.values()].sort((a, b) => Date.parse(b.latestAt) - Date.parse(a.latestAt));

  return {
    waitingInTab,
    otherTabsCount,
    assignedCount,
    contributors,
    caughtUp: waitingInTab.length === 0 && otherTabsCount === 0 && contributors.length === 0,
  };
}
