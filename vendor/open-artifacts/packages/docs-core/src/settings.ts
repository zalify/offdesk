/**
 * A setting suggestion: a block or a picture whose settings the person (or the agent) proposes to change. The block or
 * picture keeps its attrs while it is open and carries the new values as its proposal's op, `set:` and the changed
 * attrs as JSON (`set:{"heading":2}`, `set:{"align":"center"}`; `null` takes a value off). Accepting it gives them those
 * values; rejecting it leaves them as they are.
 */
import type { Proposal } from './model.ts';

/** The attrs a setting suggestion may change, in the order the op spells them: a block's, then a picture's. */
export const SETTING_KEYS = ['type', 'heading', 'numbered', 'kind', 'start', 'numbering', 'checked', 'toggle', 'language', 'header', 'align', 'background', 'colwidth', 'crop', 'dims', 'width'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** The settings a picture's suggestion may change. */
export const MEDIA_SETTING_KEYS: readonly SettingKey[] = ['align', 'crop', 'dims', 'width'];

/** The settings a block's suggestion may change, by the block that holds them. */
export const BLOCK_SETTING_KEYS: Readonly<Record<string, readonly SettingKey[]>> = {
  paragraph: ['type', 'heading', 'numbered'],
  codeBlock: ['type', 'language'],
  list: ['kind', 'start', 'numbering'],
  listItem: ['checked', 'toggle'],
  cell: ['header', 'align', 'background', 'colwidth'],
};

const PREFIX = 'set:';
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSettingKey = (key: string): key is SettingKey => (SETTING_KEYS as readonly string[]).includes(key);

/** The op of a setting suggestion with these new values; null when there are none. */
export function settingOp(changes: Partial<Record<SettingKey, unknown>>): `set:${string}` | null {
  const ordered: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) if (key in changes) ordered[key] = changes[key] ?? null;
  return Object.keys(ordered).length ? `${PREFIX}${JSON.stringify(ordered)}` : null;
}

/** The new values a setting suggestion's op names, or null when it is not one (or is not spelled as settingOp spells it). */
export function readSettingChanges(op: unknown): Partial<Record<SettingKey, unknown>> | null {
  if (typeof op !== 'string' || !op.startsWith(PREFIX)) return null;
  let value: unknown;
  try {
    value = JSON.parse(op.slice(PREFIX.length));
  } catch {
    return null;
  }
  if (!isRecord(value) || !Object.keys(value).length || !Object.keys(value).every(isSettingKey)) return null;
  return settingOp(value) === op ? value : null;
}

export function isSettingProposal(proposal?: Proposal): boolean {
  return proposal?.op.startsWith(PREFIX) === true;
}

/** Whether a value stands for no value: a setting taken off (a heading level of 0 is a paragraph's). */
const unset = (value: unknown) => value === null || value === undefined;

/**
 * The changes between a block's or picture's attrs and the ones it would have, over the keys a setting suggestion may change:
 * only those that differ. Answers null when one of `next`'s keys is not such a setting.
 */
export function settingChanges(current: Record<string, unknown> | undefined, next: Record<string, unknown>): Partial<Record<SettingKey, unknown>> | null {
  const changes: Partial<Record<SettingKey, unknown>> = {};
  for (const [key, value] of Object.entries(next)) {
    if (!isSettingKey(key)) return null;
    const was = current?.[key];
    if (unset(was) && unset(value)) continue;
    if (JSON.stringify(was) !== JSON.stringify(value)) changes[key] = unset(value) ? null : value;
  }
  return changes;
}

/** A picture's (or block's) attrs with a setting suggestion's values put on. */
export function attrsWithSettings(attrs: Record<string, unknown> | undefined, changes: Partial<Record<SettingKey, unknown>>): Record<string, unknown> {
  const out = { ...(attrs ?? {}) };
  for (const [key, value] of Object.entries(changes)) {
    if (unset(value)) delete out[key];
    else out[key] = value;
  }
  return out;
}
