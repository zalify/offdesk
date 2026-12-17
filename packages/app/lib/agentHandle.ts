/**
 * Compact Agent `@handle` rules (<= 6 lowercase ASCII letters/digits) so
 * sidebar rows stay concise and leave maximum horizontal room for live AI
 * activity tickers.
 */

export const MAX_AGENT_HANDLE_LENGTH = 6;

const AUTO_GENERATED_BOT_HANDLE_RE = /^bot-[a-f0-9]{4,}$/i;

/**
 * Strip leading `@`, lowercase, keep only ASCII letters/digits, and clamp to 6 chars.
 */
export function normalizeCompactAgentHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, MAX_AGENT_HANDLE_LENGTH);
}

/**
 * True when `raw` (with or without leading `@`) is a valid 1-6 char ASCII handle.
 */
export function isValidCompactAgentHandle(raw: string): boolean {
  const cleaned = raw.trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9]{1,6}$/.test(cleaned);
}

/**
 * Suggest a compact <=6-char ASCII handle from an agent name or existing handle.
 * Returns `""` if no ASCII letters/digits are available (e.g. pure CJK name).
 */
export function suggestCompactAgentHandle(
  name: string,
  existingHandle?: string | null,
): string {
  const rawHandle = (existingHandle ?? "").trim().replace(/^@+/, "");
  if (rawHandle && !AUTO_GENERATED_BOT_HANDLE_RE.test(rawHandle)) {
    const firstToken = rawHandle.split(/[-_\s]+/).filter(Boolean)[0] ?? rawHandle;
    const normalized = normalizeCompactAgentHandle(firstToken);
    if (normalized) return normalized;
  }

  const asciiMatches = name.match(/[a-zA-Z0-9]+/g);
  if (asciiMatches && asciiMatches.length > 0) {
    const normalized = normalizeCompactAgentHandle(asciiMatches.join(""));
    if (normalized) return normalized;
  }

  return "";
}

/**
 * Format an Agent's compact `@handle` for tight UI slots like sidebar rows.
 * Prefers explicit <=6-char handle overrides, then Hub handles, then ASCII name
 * prefixes, and gracefully falls back to <=3 CJK chars for legacy Chinese bots.
 */
export function formatCompactAgentHandle(
  agent: { id?: string; name: string; handle?: string | null },
  overrideHandle?: string | null,
): string {
  const override = normalizeCompactAgentHandle(overrideHandle ?? "");
  if (override) return `@${override}`;

  const suggested = suggestCompactAgentHandle(agent.name, agent.handle);
  if (suggested) return `@${suggested}`;

  const cleanName = agent.name.trim().replace(/\s+/g, "");
  if (cleanName) {
    return `@${Array.from(cleanName).slice(0, 3).join("")}`;
  }

  const fallback =
    normalizeCompactAgentHandle(agent.handle ?? "") ||
    normalizeCompactAgentHandle(agent.id ?? "") ||
    "bot";
  return `@${fallback}`;
}
