/**
 * How the page names the files and scenes a person adds (`photo-k3x9qa.png`, `rec-k3x9qa-2.mp4`, a scene
 * `video-k3x9qa`), and how code names a file it reads. Pure.
 */

const BASE36 = 'abcdefghijklmnopqrstuvwxyz0123456789';
const isTag = (text: string): boolean => text.length === 6 && [...text].every((char) => BASE36.includes(char));
const isDigits = (text: string): boolean => text.length > 0 && [...text].every((char) => char >= '0' && char <= '9');

/** Splits `<kind>-<tag><rest>` for one of `kinds`; null when the name does not start that way. */
function tagged(name: string, kinds: readonly string[]): { kind: string; tag: string; rest: string } | null {
  const dash = name.indexOf('-');
  if (dash < 0 || !kinds.includes(name.slice(0, dash))) return null;
  const tag = name.slice(dash + 1, dash + 7);
  return isTag(tag) ? { kind: name.slice(0, dash), tag, rest: name.slice(dash + 7) } : null;
}

/** A file the page wrote for something added by hand: a video, photo, recording piece or voiceover. */
export function isPageAddedFile(name: string): boolean {
  const found = tagged(name, ['video', 'photo', 'rec', 'voice']);
  return found !== null && (found.rest.startsWith('.') || found.rest.startsWith('-'));
}

/** A scene made from something added by hand (`photo-<tag>`, `video-<tag>`, `rec-<tag>`); `pieces`: also a copy's `-<n>`. */
export function isMediaSceneId(id: string, pieces = false): boolean {
  const found = tagged(id, ['photo', 'video', 'rec']);
  if (found === null) return false;
  return found.rest === '' || (pieces && found.rest.startsWith('-') && isDigits(found.rest.slice(1)));
}

/** A recording's piece (`rec-<tag>-<n>.mp4`) or its face (`rec-<tag>-face.mp4`): the recording and which piece. */
export function recordingPiece(name: string): { recording: string; piece: string } | null {
  const found = tagged(name, ['rec']);
  if (found === null || !found.rest.startsWith('-') || !found.rest.endsWith('.mp4')) return null;
  const piece = found.rest.slice(1, -'.mp4'.length);
  return piece === 'face' || isDigits(piece) ? { recording: `rec-${found.tag}`, piece } : null;
}

/** A clip's name without its extension, as code that plays a clip the page added may give it. */
const isClipStem = (stem: string): boolean => {
  const found = tagged(stem, ['video', 'photo']);
  return found !== null && found.rest === '';
};

const FILE_READERS: readonly string[] = ['url', 'image', 'bytes', 'text', 'mime', 'size', 'has'];
const isNameChar = (char: string | undefined): boolean => char !== undefined && /[A-Za-z0-9_]/.test(char);
const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);

/** Whether the string literal opening at `quote` is the first thing passed to `video(`, `animFile(` or `assets.<reader>(`. */
function passedToReader(text: string, quote: number): boolean {
  let at = quote - 1;
  const skipSpace = (): void => {
    while (isSpace(text[at])) at -= 1;
  };
  const word = (): string => {
    const end = at + 1;
    while (isNameChar(text[at])) at -= 1;
    return text.slice(at + 1, end);
  };
  skipSpace();
  if (text[at] !== '(') return false;
  at -= 1;
  skipSpace();
  const callee = word();
  if (callee === 'video' || callee === 'animFile') return true;
  if (!FILE_READERS.includes(callee)) return false;
  skipSpace();
  if (text[at] !== '.') return false;
  at -= 1;
  skipSpace();
  return word() === 'assets';
}

/**
 * Whether `text` names the file `name`: whole, or (in code, `loose`) by its name without the extension, in quotes,
 * where a clip the page added counts only when it is handed to a call that reads a file.
 */
export function namesFile(text: string, name: string, loose = true): boolean {
  if (text.includes(name)) return true;
  const dot = name.indexOf('.');
  if (!loose || dot <= 0 || name.includes('.', dot + 1)) return false;
  const stem = name.slice(0, dot);
  if (!text.includes(stem)) return false;
  const clip = isClipStem(stem);
  for (const quote of ['"', "'", '`']) {
    const quoted = quote + stem + quote;
    for (let at = text.indexOf(quoted); at >= 0; at = text.indexOf(quoted, at + 1)) if (!clip || passedToReader(text, at)) return true;
  }
  return false;
}

/** Code that builds an added file's name from parts (`'photo-' + id`, `` `rec-${id}` ``), so may read any of them. */
export function buildsAddedName(text: string): boolean {
  for (const kind of ['video-', 'photo-', 'voice-', 'rec-']) {
    for (let at = text.indexOf(kind); at >= 0; at = text.indexOf(kind, at + 1)) {
      const next = text.slice(at + kind.length, at + kind.length + 2);
      if (next[0] === '"' || next[0] === "'" || next[0] === '`' || next === '${') return true;
    }
  }
  return false;
}

const isExtension = (text: string): boolean => text.length > 0 && [...text].every((char) => BASE36.includes(char));

/** `<kind>-<tag>[-<piece>].<ext>` taken apart; null when the name is not built that way. */
function addedParts(name: string): { kind: string; tag: string; piece?: string; ext: string } | null {
  const found = tagged(name, ['video', 'photo', 'voice', 'rec']);
  if (found === null) return null;
  const dot = found.rest.lastIndexOf('.');
  if (dot < 0 || !isExtension(found.rest.slice(dot + 1))) return null;
  const before = found.rest.slice(0, dot);
  const ext = found.rest.slice(dot + 1);
  if (before === '') return { kind: found.kind, tag: found.tag, ext };
  if (!before.startsWith('-')) return null;
  const piece = before.slice(1);
  return piece === 'face' || isDigits(piece) ? { kind: found.kind, tag: found.tag, piece, ext } : null;
}

/**
 * The tag of a file added by hand: a video, photo or voiceover (`voice-<tag>.mp4`) whole, or a recording's numbered
 * piece or face. Null for any other file.
 */
export function addedFileTag(name: string): string | null {
  const parts = addedParts(name);
  if (parts === null) return null;
  if (parts.kind === 'rec') return parts.piece === undefined ? null : parts.tag;
  if (parts.piece !== undefined) return null;
  return parts.kind === 'voice' && parts.ext !== 'mp4' ? null : parts.tag;
}

/** A recording's face file (`rec-<tag>-face.<ext>`). */
export function isRecordingFace(name: string): boolean {
  const parts = addedParts(name);
  return parts !== null && parts.kind === 'rec' && parts.piece === 'face';
}

/** A scene module made from something added by hand (`scene-photo-<tag>.js`, `scene-rec-<tag>-2.js`). */
export function isMediaSceneModule(name: string): boolean {
  if (!name.endsWith('.js')) return false;
  const base = name.slice(0, -'.js'.length);
  if (isMediaSceneId(base, true)) return true;
  for (let dash = base.indexOf('-'); dash >= 0; dash = base.indexOf('-', dash + 1)) if (isMediaSceneId(base.slice(dash + 1), true)) return true;
  return false;
}
