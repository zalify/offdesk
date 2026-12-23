/**
 * Pure helpers for shared Space sender attribution and Space invite links.
 */

export interface ParsedSenderMessage {
  sender: string | null;
  body: string;
}

const OWNER_LINE_PREFIX = /^\[Offdesk\]\s*用户[：:]\s*/;
const SENDER_TAG_RE = /^\[来自[：:]\s*([^\]]+?)\]\s*([\s\S]*)$/;

/**
 * Extract a server-stamped `[来自: <name>] ` sender prefix from a user bubble.
 * Solo Space messages (without prefix) pass through unchanged with `sender: null`.
 */
export function parseMessageSenderPrefix(rawText: string): ParsedSenderMessage {
  if (!rawText) return { sender: null, body: "" };
  const strippedOwnerWrapper = rawText.replace(OWNER_LINE_PREFIX, "");
  const match = strippedOwnerWrapper.match(SENDER_TAG_RE);
  if (!match) {
    return { sender: null, body: rawText };
  }
  const sender = match[1].trim();
  if (!sender) {
    return { sender: null, body: rawText };
  }
  return {
    sender,
    body: match[2],
  };
}

export interface ParsedSpaceInvite {
  /** Hub origin (`https://hub.example.com`) if the input carried a full URL, else null. */
  origin: string | null;
  /** Raw invite token (`sp_...`). */
  token: string;
}

/**
 * Parse a Space invite link or raw token pasted into Web, Desktop, or Mobile:
 * - `https://hub.example.com/?space_invite=sp_abc123`
 * - `/?space_invite=sp_abc123`
 * - `sp_abc123` (raw token)
 */
export function parseSpaceInviteLink(
  raw: string | null | undefined,
): ParsedSpaceInvite | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  if (/^sp_[A-Za-z0-9_-]{8,}$/.test(trimmed)) {
    return { origin: null, token: trimmed };
  }

  try {
    const url = new URL(
      trimmed,
      typeof window !== "undefined" ? window.location.origin : "http://localhost",
    );
    const token = url.searchParams.get("space_invite")?.trim();
    if (!token) return null;
    const hasExplicitOrigin = /^https?:\/\//i.test(trimmed);
    return {
      origin: hasExplicitOrigin ? url.origin : null,
      token,
    };
  } catch {
    return null;
  }
}

const PENDING_SPACE_KEY = "offdesk:pending_joined_space_id";

export function setPendingJoinedSpaceId(spaceId: string): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(PENDING_SPACE_KEY, spaceId);
  } catch {
    // ignore storage errors
  }
}

export function takePendingJoinedSpaceId(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const val = sessionStorage.getItem(PENDING_SPACE_KEY);
    if (val) sessionStorage.removeItem(PENDING_SPACE_KEY);
    return val;
  } catch {
    return null;
  }
}
