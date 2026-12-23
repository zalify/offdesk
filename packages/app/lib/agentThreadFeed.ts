import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { isTaskEnded } from "./taskStatus";
import type {
  SessionViewActivity,
  TerminalSessionViewResponse,
  TerminalTranscriptMessage,
} from "./terminalTranscriptApi";

/**
 * An Agent's page is a thread-only chat: each of its conversations is a thread,
 * listed oldest-first so the newest sits next to the composer at the bottom, and
 * finished threads fold away at the top.
 */
export type ThreadFeedLiveStatus = "working" | "waiting" | "idle";

export interface ThreadFeedSplit {
  /** Finished threads (done or canceled), newest last; folded by default. */
  finished: LocalAgentTaskRecord[];
  /** Every other thread, oldest-first by last activity, so the newest is at the bottom. */
  open: LocalAgentTaskRecord[];
}

export function splitThreadFeed(
  threads: readonly LocalAgentTaskRecord[],
): ThreadFeedSplit {
  const byActivity = [...threads].sort((a, b) => a.updatedAt - b.updatedAt);
  return {
    finished: byActivity.filter((t) => isTaskEnded(t.status)),
    open: byActivity.filter((t) => !isTaskEnded(t.status)),
  };
}

/** What a thread card shows under its title. */
export interface ThreadFeedPreview {
  /** The agent's latest reply, on one paragraph. */
  reply: string | null;
  /** What the agent is doing right now (a tool it runs), while it works. */
  doing: string | null;
  activity: SessionViewActivity;
  /** The open question the agent asked in the transcript, if it waits on one. */
  question: string | null;
}

const PREVIEW_MAX = 220;

function oneParagraph(text: string, max = PREVIEW_MAX): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_>#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function lastOf(
  messages: readonly TerminalTranscriptMessage[],
  pick: (m: TerminalTranscriptMessage) => boolean,
): TerminalTranscriptMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (pick(messages[i])) return messages[i];
  }
  return null;
}

export function previewFromSessionView(
  view: Pick<TerminalSessionViewResponse, "messages" | "activity" | "active_run"> | null,
): ThreadFeedPreview | null {
  if (!view) return null;
  const messages = view.messages ?? [];
  const reply = lastOf(messages, (m) => m.role === "agent" && m.text.trim() !== "");
  const last = messages[messages.length - 1] ?? null;
  let doing: string | null = null;
  if (view.activity === "tooling" && last?.role === "tool") {
    const label = (last.tool_name || last.text || "").trim();
    const line = label.replace(/\s+/g, " ");
    doing = line ? (line.length > 80 ? `${line.slice(0, 79)}…` : line) : null;
  }
  const request = view.active_run?.request;
  const openRequest = request && !request.answer_sent_at_ms ? request : null;
  const transcriptQuestion =
    last?.role === "tool" ? last.questions?.[0]?.question ?? null : null;
  const question =
    view.activity === "waiting_user"
      ? openRequest?.prompt?.trim() || transcriptQuestion || null
      : null;
  return {
    reply: reply ? oneParagraph(reply.text) : null,
    doing,
    activity: view.activity,
    question: question ? oneParagraph(question, 160) : null,
  };
}

/** Threads worth a preview fetch: the open ones, newest first, at most `max`. */
export function threadsToPreview(
  split: ThreadFeedSplit,
  max = 12,
): LocalAgentTaskRecord[] {
  return [...split.open].reverse().slice(0, max);
}
