import type { ChatArtifactItem } from "./chatArtifacts";
import { chatArtifactKey } from "./chatArtifacts";

/** `odk://draft/<id>`, or a document's id on its own; not a longer hex string's first 8 characters. */
const DRAFT_ID_RE = /(?<![0-9a-z-])[0-9a-f]{8}(?:-[0-9a-f]{4}){0,3}(?:-[0-9a-f]{12})?(?![0-9a-z-])/gi;
const OPEN_ARTIFACT_ID_RE = /\boa_[a-z0-9_-]{4,64}/gi;
const CODE_BLOCK_RE = /```[\s\S]*?(?:```|$)/g;

/** At most this many cards under one message; the rest stay links in its text. */
const MAX_CARDS = 3;

function mentionedIn(text: string, artifacts: readonly ChatArtifactItem[]): ChatArtifactItem[] {
  const prose = text.replace(CODE_BLOCK_RE, " ");
  const drafts = new Set((prose.match(DRAFT_ID_RE) ?? []).map((id) => id.toLowerCase()));
  const openArtifacts = new Set(
    (prose.match(OPEN_ARTIFACT_ID_RE) ?? []).map((id) => id.toLowerCase()),
  );
  if (drafts.size === 0 && openArtifacts.size === 0) return [];
  return artifacts.filter((item) => {
    const id = item.id.toLowerCase();
    if (item.kind === "open-artifact") return openArtifacts.has(id);
    return item.kind === "draft" && (drafts.has(id) || drafts.has(id.slice(0, 8)));
  });
}

/**
 * The outputs to show as cards, by message: those an agent's message names, once
 * between two messages of the person, so a reply that comes back to the same
 * document doesn't repeat its card.
 */
export function mentionedArtifactsByMessage(
  messages: readonly { id: string; role: string; text?: string | null }[],
  artifacts: readonly ChatArtifactItem[],
): ReadonlyMap<string, readonly ChatArtifactItem[]> {
  const byMessage = new Map<string, readonly ChatArtifactItem[]>();
  if (artifacts.length === 0) return byMessage;
  let shown = new Set<string>();
  for (const msg of messages) {
    if (msg.role === "user") shown = new Set();
    if (msg.role !== "agent" || !msg.text) continue;
    const items = mentionedIn(msg.text, artifacts)
      .filter((item) => !shown.has(chatArtifactKey(item)))
      .slice(0, MAX_CARDS);
    if (items.length === 0) continue;
    for (const item of items) shown.add(chatArtifactKey(item));
    byMessage.set(msg.id, items);
  }
  return byMessage;
}
