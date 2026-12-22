/** Persisted settings and UI state for client-side spelling & quick fixes. */
import { create } from 'zustand';
import type { SpellingIssue } from './rules.ts';

const ENABLED_KEY = 'oa-docs.spelling.enabled';
const DICTIONARY_KEY = 'oa-docs.spelling.dictionary';

function readEnabled(): boolean {
  try {
    const raw = localStorage.getItem(ENABLED_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function readDictionary(): Set<string> {
  try {
    const raw = localStorage.getItem(DICTIONARY_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((s): s is string => typeof s === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function writeDictionary(words: ReadonlySet<string>): void {
  try {
    localStorage.setItem(DICTIONARY_KEY, JSON.stringify([...words]));
  } catch {
    // Storage is optional.
  }
}

export interface ActiveFix {
  issue: SpellingIssue;
  rect: { left: number; top: number; bottom: number };
}

export interface SpellingState {
  enabled: boolean;
  dictionary: Set<string>;
  ignored: Set<string>;
  active: ActiveFix | null;
  batchCount: number | null;
  version: number;
}

export const useSpelling = create<SpellingState>(() => ({
  enabled: readEnabled(),
  dictionary: readDictionary(),
  ignored: new Set(),
  active: null,
  batchCount: null,
  version: 0,
}));

export function setSpellingEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Optional.
  }
  useSpelling.setState(state => ({ enabled, active: enabled ? state.active : null, version: state.version + 1 }));
}

export function addToDictionary(word: string): void {
  const lower = word.toLowerCase();
  const next = new Set(useSpelling.getState().dictionary);
  next.add(lower);
  writeDictionary(next);
  useSpelling.setState(state => ({ dictionary: next, active: null, version: state.version + 1 }));
}

export function ignoreIssue(issue: SpellingIssue): void {
  const key = issue.canAddToDictionary ? issue.word.toLowerCase() : `${issue.rule}:${issue.word.toLowerCase()}`;
  const next = new Set(useSpelling.getState().ignored);
  next.add(key);
  useSpelling.setState(state => ({ ignored: next, active: null, version: state.version + 1 }));
}

export function clearIgnored(): void {
  useSpelling.setState(state => ({ ignored: new Set(), active: null, batchCount: null, version: state.version + 1 }));
}

export function openFixCard(issue: SpellingIssue, rect: { left: number; top: number; bottom: number }): void {
  useSpelling.setState({ active: { issue, rect } });
}

export function closeFixCard(): void {
  useSpelling.setState({ active: null });
}

export function setBatchCount(count: number | null): void {
  useSpelling.setState({ batchCount: count });
}
