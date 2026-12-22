/**
 * A type's start form: the files a person adds on it (a `files` input, or a file dropped in a `source` box): they become part
 * of the new artifact, in its folder's `sources/`, whatever its base type, and the first request to the agent names
 * them there (`startRequestText`'s `files`).
 *
 * The home page makes the artifact first (`artifacts.create` with `start.files`, the names), then writes each file
 * (`artifacts.source`, the bytes): the names the daemon answers are the ones on disk, made by {@link startFileNames},
 * so both calls agree on them. Platform neutral: no Node or DOM APIs.
 */

/** The folder of the artifact the files go in, relative to its root. */
export const START_FILES_DIR = 'sources';

/** How many files one start may add, how large each may be (bytes), and how long a name is kept (characters). */
export const START_FILE_LIMITS = Object.freeze({
  files: 10,
  bytes: 25 * 1024 * 1024,
  name: 120,
});

/**
 * A file's name as it is kept in `sources/`: its last path part, without control characters or the characters a file
 * system refuses (`<>:"/\|?*`), without leading dots (no hidden file), spaces collapsed, at most
 * {@link START_FILE_LIMITS.name} characters with its extension kept. `file` when nothing is left.
 */
export function startFileName(name: unknown): string {
  const raw = typeof name === 'string' ? name : '';
  const last = raw.split(/[\\/]/).pop() ?? '';
  let clean = last
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');
  if (clean.length > START_FILE_LIMITS.name) {
    const dot = clean.lastIndexOf('.');
    const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : '';
    clean = `${clean.slice(0, START_FILE_LIMITS.name - ext.length).trimEnd()}${ext}`;
  }
  return clean || 'file';
}

/**
 * The names a start's files are kept under, in order: each {@link startFileName}, a repeated one numbered (`notes.md`,
 * `notes (2).md`) compared without case (a Mac's or Windows' disk would take them as one), at most
 * {@link START_FILE_LIMITS.files}.
 */
export function startFileNames(names: readonly unknown[]): string[] {
  const out: string[] = [];
  const taken = new Set<string>();
  for (const name of names.slice(0, START_FILE_LIMITS.files)) {
    const clean = startFileName(name);
    let kept = clean;
    for (let n = 2; taken.has(kept.toLowerCase()); n++) {
      const dot = clean.lastIndexOf('.');
      kept = dot > 0 ? `${clean.slice(0, dot)} (${n})${clean.slice(dot)}` : `${clean} (${n})`;
    }
    taken.add(kept.toLowerCase());
    out.push(kept);
  }
  return out;
}

/** Where a start file is, relative to the artifact's root (`sources/<name>`): what the first request names. */
export const startFilePath = (name: string): string => `${START_FILES_DIR}/${name}`;

/**
 * The id of a start form's first request among an artifact's requests (`start_<hex>`, `ArtifactRequest.id`): it waits
 * for the first session that takes the artifact, and its page follows it by this.
 */
export const START_REQUEST_PREFIX = 'start_';

/** `POST /api/open-artifacts.artifacts.source`'s answer: where the file is now, relative to the root, and its size. */
export interface StartFileResult {
  path: string;
  size: number;
}
