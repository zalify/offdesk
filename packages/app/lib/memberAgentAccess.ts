/**
 * Whether a member of a project may use the person's AI employees there, and which. It is
 * kept as one share per AI employee (lib/botSharesApi.ts): off is no share, on is a share
 * for each one picked, all with the same monthly limit.
 */
import type { BotShare } from "./botSharesApi";

/** Only Claude's can be shared for now. */
export function canShareAgent(agent: { engine?: string | null }): boolean {
  return !agent.engine || agent.engine === "claude";
}

/** The member's shares among the AI employees of one project. */
export function memberSharesIn(
  shares: readonly BotShare[],
  memberId: string,
  agentIds: readonly string[],
): BotShare[] {
  return shares.filter((share) => share.member_id === memberId && agentIds.includes(share.bot_id));
}

/** "" is no limit; anything else has to be a number from 0 up. */
export function parseMonthlyLimit(text: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? { ok: true, value } : { ok: false };
}

export interface MemberAccessPlan {
  /** AI employees to share with the member. */
  create: string[];
  /** Shares whose monthly limit changes. */
  update: { id: string; monthly_usd: number | null }[];
  /** Shares to stop. */
  remove: string[];
}

/** What to change so that the member has exactly `pickedAgentIds`, each with `monthly`. */
export function planMemberAccess(
  current: readonly BotShare[],
  pickedAgentIds: readonly string[],
  monthly: number | null,
): MemberAccessPlan {
  const picked = new Set(pickedAgentIds);
  const shared = new Set(current.map((share) => share.bot_id));
  return {
    create: [...picked].filter((id) => !shared.has(id)),
    update: current
      .filter((share) => picked.has(share.bot_id) && (share.monthly_usd ?? null) !== monthly)
      .map((share) => ({ id: share.id, monthly_usd: monthly })),
    remove: current.filter((share) => !picked.has(share.bot_id)).map((share) => share.id),
  };
}

export function isEmptyPlan(plan: MemberAccessPlan): boolean {
  return plan.create.length + plan.update.length + plan.remove.length === 0;
}
