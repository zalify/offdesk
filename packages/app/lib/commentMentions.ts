/**
 * `@` mentions in task comments (OFF-198), as Offdesk Cloud's web had them
 * (offdesk-cloud web/src/lib/mentions.ts):
 *
 * - `@member` — a teammate of the task's Cloud team, by handle (username, or else the
 *   email's local part; the Cloud's `/teams/:id/members` sends it). The comment text
 *   carries `@handle`; Offdesk Cloud reads it when the comment is posted and notifies
 *   them (src/followers.ts `mentionedUsers`). A personal or local task has no one to
 *   mention.
 * - `@agent` — a local Bot. Sending the comment also hands the task to that Bot (the same
 *   hand-off as「交给 Bot」, with the comment as the request). On a Cloud task, Cloud has the
 *   hub the Bot is on do it (OFF-227); the app hands over only those Cloud didn't.
 */
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import type { CloudBot } from "@/lib/cloudClient";
import { filterMentionAgents, resolveAgentHandle } from "@/lib/composerAgentMention";

export interface MentionableMember {
  /** Cloud user id. */
  userId: string;
  name: string;
  handle: string;
  image?: string | null;
}

/** What a Cloud team member is mentioned by: the server's handle, else (older Clouds) the username. */
export function memberMentionHandle(member: {
  handle?: string | null;
  username?: string | null;
}): string | null {
  const handle = member.handle?.trim();
  if (handle) return handle.toLowerCase();
  if (member.handle === null) return null;
  const username = member.username?.trim();
  return username ? username.toLowerCase() : null;
}

/** Team members who can be mentioned (they have a handle), without the signed-in user. */
export function mentionableMembers(
  members: readonly {
    id: string;
    userId?: string;
    name: string;
    handle?: string | null;
    username?: string | null;
    image?: string | null;
  }[],
  meUserId?: string | null,
): MentionableMember[] {
  const out: MentionableMember[] = [];
  const seen = new Set<string>();
  for (const m of members) {
    const userId = m.userId || m.id;
    if (meUserId && userId === meUserId) continue;
    const handle = memberMentionHandle(m);
    if (!handle || seen.has(handle)) continue;
    seen.add(handle);
    out.push({ userId, name: m.name, handle, image: m.image ?? null });
  }
  return out;
}

/** Members matching what follows `@`: by handle, or any word of their name. */
export function filterMentionMembers(
  members: readonly MentionableMember[],
  query: string,
): MentionableMember[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...members];
  const ranked: { member: MentionableMember; rank: number }[] = [];
  for (const member of members) {
    const name = member.name.toLowerCase();
    let rank = -1;
    if (member.handle.startsWith(q)) rank = 0;
    else if (name.split(/\s+/).some((w) => w.startsWith(q))) rank = 1;
    // Inside a name (「小明」 for 明) only from two letters on: one matches nearly everyone
    else if (q.length >= 2 && (member.handle.includes(q) || name.includes(q))) rank = 2;
    if (rank >= 0) ranked.push({ member, rank });
  }
  ranked.sort(
    (a, b) => a.rank - b.rank || a.member.name.localeCompare(b.member.name),
  );
  return ranked.map((r) => r.member);
}

export type CommentMentionCandidate =
  | { kind: "agent"; key: string; handle: string; agent: PrecisionAgentMember }
  | { kind: "member"; key: string; handle: string; member: MentionableMember };

/** The suggestions for `@query`: Bots first, then teammates, at most `limit` of each. */
export function commentMentionCandidates(input: {
  query: string;
  agents: readonly PrecisionAgentMember[];
  members: readonly MentionableMember[];
  currentSpaceId?: string | null;
  limit?: number;
}): CommentMentionCandidate[] {
  const limit = input.limit ?? 6;
  const agents = filterMentionAgents(input.agents, input.query, input.currentSpaceId)
    .slice(0, limit)
    .map<CommentMentionCandidate>((agent) => ({
      kind: "agent",
      key: `agent:${agent.id}`,
      handle: resolveAgentHandle(agent),
      agent,
    }));
  const members = filterMentionMembers(input.members, input.query)
    .slice(0, limit)
    .map<CommentMentionCandidate>((member) => ({
      kind: "member",
      key: `member:${member.userId}`,
      handle: member.handle,
      member,
    }));
  return [...agents, ...members];
}

/**
 * The `@query` being typed before the caret. Unlike the chat composer's helper it also
 * starts after CJK punctuation (「，@ryan」), but never inside an email address or a word.
 */
export function commentMentionBeingTyped(
  value: string,
  caret: number = value.length,
): { query: string; start: number; end: number } | null {
  const end = Math.max(0, Math.min(caret, value.length));
  const match = /(?:^|[^\p{L}\p{N}_@.])@([^\s@]*)$/u.exec(value.slice(0, end));
  if (!match) return null;
  const query = match[1];
  return { query, start: end - query.length - 1, end };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A regex matching `@handle` for the given handles, not inside an email address or a
 * longer word. Longest first, so `@odk-pm` wins over `@odk`.
 */
function mentionRegex(handles: Iterable<string>): RegExp | null {
  const list = [...new Set([...handles].map((h) => h.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  if (list.length === 0) return null;
  return new RegExp(
    `(^|[^\\p{L}\\p{N}_@.])@(${list.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_-])`,
    "giu",
  );
}

/** Strip fenced and inline code: a mention there is only text. */
function withoutCode(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
}

/** The Bots a comment mentions (each once, in the order they appear). */
export function mentionedAgents(
  text: string,
  agents: readonly PrecisionAgentMember[],
): PrecisionAgentMember[] {
  const byHandle = new Map<string, PrecisionAgentMember>();
  for (const agent of agents) {
    const handle = resolveAgentHandle(agent).toLowerCase();
    if (!byHandle.has(handle)) byHandle.set(handle, agent);
  }
  const re = mentionRegex(byHandle.keys());
  if (!re) return [];
  const found: PrecisionAgentMember[] = [];
  for (const match of withoutCode(text).matchAll(re)) {
    const agent = byHandle.get(match[2].toLowerCase());
    if (agent && !found.includes(agent)) found.push(agent);
  }
  return found;
}

/**
 * Wrap `@handle` of known members and Bots in rendered comment HTML with
 * `<span class="odk-mention">`, outside tags, links and code.
 */
export function highlightMentionsInHtml(
  html: string,
  handles: Iterable<string>,
): string {
  if (!html || !html.includes("@")) return html;
  const re = mentionRegex(handles);
  if (!re) return html;
  const parts = html.split(
    /(<a\b[\s\S]*?<\/a>|<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>|<[^>]+>)/gi,
  );
  return parts
    .map((part, idx) =>
      idx % 2 === 1 || !part.includes("@")
        ? part
        : part.replace(
            re,
            (_m, lead: string, handle: string) =>
              `${lead}<span class="odk-mention">@${handle}</span>`,
          ),
    )
    .join("");
}

/** The Bots a comment can mention: those of this Hub, then the ones only Cloud knows of. */
export function withCloudBots(
  agents: readonly PrecisionAgentMember[],
  cloudBots: readonly CloudBot[],
): PrecisionAgentMember[] {
  const known = new Set(agents.map((a) => resolveAgentHandle(a).toLowerCase()));
  return [
    ...agents,
    ...cloudBots
      .filter((bot) => !known.has(bot.handle.toLowerCase()))
      .map((bot): PrecisionAgentMember => ({
        id: `cloud:${bot.id}`,
        terminalId: "",
        machineId: "",
        name: bot.name,
        handle: bot.handle,
        machineOnline: bot.online,
        status: bot.online ? "idle" : "offline",
      })),
  ];
}

/** The mentioned Bots the app hands the task to itself: Cloud didn't (`handedTo`). */
export function agentsToHandTo(
  text: string,
  agents: readonly PrecisionAgentMember[],
  handedTo: readonly CloudBot[] = [],
): PrecisionAgentMember[] {
  const handed = new Set(handedTo.map((bot) => bot.handle.toLowerCase()));
  return mentionedAgents(text, agents).filter(
    (agent) => !handed.has(resolveAgentHandle(agent).toLowerCase()),
  );
}

/** What to say after a comment about the Bots whose computer is off; null when none is. */
export function waitingBotsNotice(handedTo: readonly CloudBot[], isZh: boolean): string | null {
  const names = handedTo.filter((bot) => !bot.online).map((bot) => bot.name);
  if (names.length === 0) return null;
  return isZh
    ? `${names.join("、")} 所在的电脑离线，上线后会自动开始处理`
    : `${names.join(", ")} will start once the computer is back online.`;
}
