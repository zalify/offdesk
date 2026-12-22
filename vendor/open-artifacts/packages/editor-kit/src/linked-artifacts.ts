/**
 * What the artifacts that link cards open are called now, asked of the host (`artifact.info`), so a card shows the
 * current title and type instead of one written when it was made. The links are asked about together, each once;
 * again when they change, and when the page comes back to the front after a minute away. A host that does not tell
 * is asked once and then left alone.
 */

import type { ArtifactCapability, LinkedArtifact } from '@openartifactsai/runtime';

/** The most links asked about at once. */
export const LINKED_ARTIFACTS_BATCH = 200;
/** How long after a lookup coming back to the page asks again. */
export const LINKED_ARTIFACTS_REFRESH_MS = 60_000;
/** The longest title shown. */
export const LINKED_TITLE_MAX_CHARS = 120;

/** A character that is not a space, a control or format character, or a mark on another one. */
const VISIBLE = /[^\p{Z}\p{C}\p{M}]/u;

/** What is known of each link's artifact, by link. */
export type LinkedArtifacts = ReadonlyMap<string, LinkedArtifact>;

/** Nothing known. */
export const NO_LINKED_ARTIFACTS: LinkedArtifacts = new Map();

/** A title as a card shows it: whitespace collapsed, invisible characters dropped, capped; '' when nothing would show. */
export function cleanLinkedTitle(title: unknown): string {
  if (typeof title !== 'string') return '';
  const value = title
    .replace(/\s+/g, ' ')
    .replace(/(?![\u200c\u200d\u{E0020}-\u{E007F}])[\p{Cc}\p{Cf}]/gu, '')
    .replace(/ +/g, ' ')
    .trim();
  return VISIBLE.test(value) ? [...value].slice(0, LINKED_TITLE_MAX_CHARS).join('') : '';
}

/** The links to ask about: each once, in order, at most {@link LINKED_ARTIFACTS_BATCH}. */
export function linksToAsk(links: Iterable<string>): string[] {
  return [...new Set(links)].filter(Boolean).sort().slice(0, LINKED_ARTIFACTS_BATCH);
}

/** The host's answer for these links, keeping only the ones with a title that shows. */
export function readLinkedArtifacts(links: readonly string[], answer: Readonly<Record<string, Partial<LinkedArtifact> | undefined>> | null | undefined): Map<string, LinkedArtifact> {
  const out = new Map<string, LinkedArtifact>();
  for (const link of links) {
    const entry = answer?.[link];
    const title = cleanLinkedTitle(entry?.title);
    if (title) out.set(link, { title, type: typeof entry?.type === 'string' ? entry.type : '' });
  }
  return out;
}

/** Errors after which the host is not asked again: it does not look links up for this page. */
function notServed(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'not_granted' || code === 'not_found';
}

export interface LinkedArtifactsWatcher {
  /** The links on the page now. */
  links(links: Iterable<string>): void;
  /** The page came back to the front. */
  cameBack(): void;
}

export interface LinkedArtifactsOptions {
  /** The host's lookup, or null where there is none. */
  lookup: () => ArtifactCapability['info'] | null | undefined;
  /** Takes what is known now. */
  publish: (known: LinkedArtifacts) => void;
  now?: () => number;
}

/** Follows the links on a page and publishes what the host says they open. */
export function watchLinkedArtifacts({ lookup, publish, now = Date.now }: LinkedArtifactsOptions): LinkedArtifactsWatcher {
  let asked: string[] = [];
  let key = '';
  let run = 0;
  let askedAt = 0;
  let stopped = false;
  let known: LinkedArtifacts = NO_LINKED_ARTIFACTS;

  const ask = async (): Promise<void> => {
    const mine = ++run;
    const links = asked;
    askedAt = now();
    const info = lookup();
    if (!info) {
      stopped = true;
      return;
    }
    try {
      const found = readLinkedArtifacts(links, await info(links));
      if (mine !== run) return;
      // Nothing found: ask again the next time the page comes back, and keep what was known of these links.
      if (found.size === 0) askedAt = 0;
      known = found.size > 0 ? found : new Map([...known].filter(([link]) => links.includes(link)));
      publish(known);
    } catch (error) {
      if (notServed(error)) stopped = true;
    }
  };

  return {
    links(links) {
      const next = linksToAsk(links);
      const nextKey = next.join('\n');
      if (nextKey === key) return;
      key = nextKey;
      asked = next;
      run += 1;
      if (next.length === 0) {
        known = NO_LINKED_ARTIFACTS;
        publish(known);
        return;
      }
      if (!stopped) void ask();
    },
    cameBack() {
      if (!stopped && asked.length > 0 && now() - askedAt >= LINKED_ARTIFACTS_REFRESH_MS) void ask();
    },
  };
}
