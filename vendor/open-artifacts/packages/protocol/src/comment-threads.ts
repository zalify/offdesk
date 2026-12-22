import { OpenArtifactsError } from './errors.ts';

type LookupError = (code: 'not_found' | 'invalid_argument', message: string, status: number) => Error;
const toolError: LookupError = (code, message, status) =>
  new OpenArtifactsError(code, message, { status, fix: 'ArtifactComments {action: "read", url, all: true} lists every thread.' });

/** A thread's number as the person and the agent write it: `#12` (or `#12` with spaces around), else `null`. */
export function commentNumberOf(id: unknown): number | null {
  const match = typeof id === 'string' ? /^\s*#(\d{1,9})\s*$/.exec(id) : null;
  const n = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Resolves a thread the same way for agent tools and comment storage: a full ID, its stable number (`#12`, the thread's
 * `n`), or a unique prefix of at least three characters. Full IDs take precedence over prefixes.
 */
export function findCommentThread<T extends { id: string; n?: number }>(threads: readonly T[], id: string, error: LookupError = toolError): T {
  const exact = threads.find((thread) => thread?.id === id);
  if (exact) return exact;
  const n = commentNumberOf(id);
  if (n !== null) {
    const numbered = threads.find((thread) => thread?.n === n);
    if (numbered) return numbered;
    throw error('not_found', `No comment thread #${n}.`, 404);
  }
  if (typeof id === 'string' && id.length >= 3) {
    const matches = threads.filter((thread) => typeof thread?.id === 'string' && thread.id.startsWith(id));
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) throw error('invalid_argument', `${id} matches ${matches.length} threads.`, 400);
  }
  throw error('not_found', `No comment thread ${id}.`, 404);
}
