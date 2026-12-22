import { stashFresh, storedJson } from '@openartifactsai/editor-kit';
import { ID_PATTERN } from '@openartifactsai/slides-core';

type Files = Record<string, string | null>;

export interface Recovery {
  at: number;
  slides: Files;
  bases?: Files;
  index?: string;
  outlineBase?: string | null;
}

export interface StoredCopy {
  key: string;
  value: Recovery;
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fields = (v: unknown): v is Files => record(v) && Object.entries(v).every(([id, text]) =>
  ID_PATTERN.test(id) && !Object.hasOwn(Object.prototype, id) && (text === null || typeof text === 'string'));

export function parseRecovery(value: unknown): Recovery | null {
  if (!record(value) || typeof value.at !== 'number' || !Number.isFinite(value.at) || !fields(value.slides)) return null;
  if (value.v !== undefined && value.v !== 1) return null;
  if (value.bases !== undefined && !fields(value.bases)) return null;
  if (value.index !== undefined && typeof value.index !== 'string') return null;
  if (value.outlineBase !== undefined && value.outlineBase !== null && typeof value.outlineBase !== 'string') return null;
  return value as unknown as Recovery;
}

/** Several closed tabs may have edited different slides. Take each file's most recent copy, including deletions. */
export function combineCopies(copies: readonly StoredCopy[]): Recovery | null {
  const ordered = [...copies].sort((a, b) => b.value.at - a.value.at);
  if (!ordered[0]) return null;
  const result: Recovery = { at: ordered[0].value.at, slides: {}, bases: {} };
  for (const { value } of ordered) {
    if (result.index === undefined && value.index !== undefined) {
      result.index = value.index;
      result.outlineBase = value.outlineBase;
    }
    for (const [id, text] of Object.entries(value.slides)) {
      if (Object.hasOwn(result.slides, id)) continue;
      result.slides[id] = text;
      if (value.bases && Object.hasOwn(value.bases, id)) result.bases![id] = value.bases[id]!;
    }
  }
  return result;
}

export function recoveryPrefix(artifact: string, viewer: string): string {
  return `open-artifacts-slides:drafts:${encodeURIComponent(artifact)}:${encodeURIComponent(viewer)}:`;
}

const store = (key: string) => storedJson<Recovery & { v?: 1 }>(key, parseRecovery);

/** Never discard a newer write that appeared after the restore prompt. */
export function forgetCopies(copies: readonly StoredCopy[]): void {
  for (const { key, value } of copies) {
    const slot = store(key);
    if (JSON.stringify(slot.read()) === JSON.stringify(value)) slot.clear();
  }
}

/** One recovery slot per open tab. A Web Lock ends automatically when that tab closes. */
export class RecoverySlots {
  private readonly prefix: string;
  private readonly legacy?: string;
  readonly own: string;
  private release?: () => void;

  constructor(artifact: string, viewer: string, tab: string, previous?: string) {
    this.prefix = recoveryPrefix(artifact, viewer);
    this.legacy = previous;
    this.own = this.prefix + tab;
  }

  claim(): void {
    if (this.release) return;
    try {
      if (!navigator.locks) return;
      const lifetime = new Promise<void>(end => { this.release = end; });
      void navigator.locks.request(this.own, () => lifetime).catch(() => {});
    } catch { /* Sandboxed frames may lack Web Locks. */ }
  }

  close(): void {
    this.release?.();
    this.release = undefined;
  }

  write(value: Recovery | null): boolean {
    const slot = store(this.own);
    if (!value) { slot.clear(); return true; }
    const copy = { ...value, v: 1 as const };
    slot.write(copy);
    // Quota and privacy settings may disable storage at any time.
    return JSON.stringify(slot.read()) === JSON.stringify(copy);
  }

  async abandoned(now = Date.now()): Promise<StoredCopy[]> {
    const live = new Set<string>([this.own]);
    try {
      const locks = await navigator.locks?.query();
      for (const held of locks?.held ?? []) if (held.name) live.add(held.name);
    } catch { /* The local copy is still usable when the lock query is unavailable. */ }
    const keys = new Set<string>();
    if (this.legacy) keys.add(this.legacy);
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(this.prefix) && !live.has(key)) keys.add(key);
      }
    } catch { return []; }
    const found: StoredCopy[] = [];
    for (const key of keys) {
      const slot = store(key);
      const value = slot.read();
      if (!value) continue;
      if (stashFresh(value.at, now)) found.push({ key, value });
      else if (value.at < now) slot.clear();
    }
    return found;
  }
}
