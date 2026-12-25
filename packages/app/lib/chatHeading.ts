import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  cleanConversationTitle,
  isRawCliOrPathTitle,
} from "@/components/PrecisionAgentIcon.web";
import { plainLiveSummary, threadPlaceLine } from "./imInboxModel";
import type { ThreadLiveActivity } from "./threadLiveActivity";

export interface ChatHeading {
  title: string;
  /** The agent's name, unless the title already is it. */
  agentName: string | null;
  /** What it is doing now; when idle, its role, or what runs there and in which folder. */
  detail: string | null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The two lines of an open conversation's title, the same on phone, foldable and desktop. */
export function chatHeading({
  thread,
  agent,
  live,
  displayRef,
  steps = [],
  isZh,
}: {
  thread: LocalAgentTaskRecord;
  agent: { name: string; role?: string } | null;
  live?: ThreadLiveActivity | null;
  /** The task's ref (`OFF-12`), put before a title that doesn't start with it. */
  displayRef?: string | null;
  /** The plan it is working through, shown while it works. */
  steps?: readonly { status: string }[];
  isZh: boolean;
}): ChatHeading {
  const cleaned = cleanConversationTitle(thread.title, "");
  const unusable = !cleaned || isRawCliOrPathTitle(cleaned);
  const own = unusable || (agent && same(cleaned, agent.name)) ? null : cleaned;
  const ref = displayRef?.trim();
  const withRef = (title: string) =>
    ref && !title.toUpperCase().startsWith(ref.toUpperCase()) ? `${ref} ${title}` : title;
  const title = own
    ? withRef(own)
    : (agent?.name ?? withRef(isZh ? "新对话" : "New chat"));
  const summary = plainLiveSummary(live?.summary?.replace(/\s+/g, " ").trim() ?? "", isZh);
  const done = steps.filter((s) => s.status === "completed").length;
  const progress =
    live?.state === "working" && steps.length > done ? `${done}/${steps.length} · ` : "";
  const role = agent?.role?.trim();
  return {
    title,
    agentName: agent && own ? agent.name : null,
    detail:
      (summary && progress + summary) ||
      (agent ? (role && !same(role, title) ? role : null) : threadPlaceLine(thread, isZh)),
  };
}
