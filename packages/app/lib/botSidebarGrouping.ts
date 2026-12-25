
export const BOT_GROUP_ORDER_PREF_KEY = "offdesk:bot-group-order";

export function normalizeBotGroupName(
  raw: string | null | undefined,
): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Reorder a named group one slot up or down within the current visible named groups.
 */
export function moveBotGroupInOrder(
  namedGroups: readonly string[],
  groupName: string,
  direction: "up" | "down",
): string[] {
  const idx = namedGroups.indexOf(groupName);
  if (idx === -1) return [...namedGroups];
  const targetIdx = direction === "up" ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= namedGroups.length) {
    return [...namedGroups];
  }
  const next = [...namedGroups];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export type BotGroupOrderMap = Record<string, string[]>;

export function parseBotGroupOrderMap(
  raw: string | null | undefined,
): BotGroupOrderMap {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: BotGroupOrderMap = {};
    for (const [scope, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!Array.isArray(value)) continue;
      const cleaned: string[] = [];
      const seen = new Set<string>();
      for (const item of value) {
        if (typeof item !== "string") continue;
        const g = normalizeBotGroupName(item);
        if (g && !seen.has(g)) {
          seen.add(g);
          cleaned.push(g);
        }
      }
      if (cleaned.length > 0) out[scope] = cleaned;
    }
    return out;
  } catch {
    return {};
  }
}
