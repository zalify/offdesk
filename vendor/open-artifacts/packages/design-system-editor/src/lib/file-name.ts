/** Names for files the person renames. */

/** Extensions the editor knows the kind of (lowercase, no dot). */
const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  'png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'avif', 'svg', 'ico', 'bmp',
  'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'oga', 'opus',
  'woff2', 'woff', 'ttf', 'otf',
  'pdf', 'zip', 'json', 'lottie', 'docx', 'pptx', 'xlsx', 'fig', 'msg',
  'md', 'mdx', 'txt', 'css', 'js', 'html',
]);

/** Extensions of one picture format, by the format. */
const PICTURE_FORMATS: Readonly<Record<string, string>> = { jpg: 'jpeg', jpeg: 'jpeg', jfif: 'jpeg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif', svg: 'svg', ico: 'ico', bmp: 'bmp' };

/** The longest file name a rename gives. */
const MAX_NAME_LENGTH = 120;

/** A name's extension with its dot: what follows the last dot, when it is 1 to 8 letters and digits with a letter. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  const tail = name.slice(dot + 1);
  return tail.length <= 8 && /^[a-z0-9]+$/i.test(tail) && /[a-z]/i.test(tail) ? name.slice(dot) : '';
}

function known(extension: string): boolean {
  return KNOWN_EXTENSIONS.has(extension.slice(1).toLowerCase());
}

function pictureFormat(extension: string): string | undefined {
  return PICTURE_FORMATS[extension.slice(1).toLowerCase()];
}

/**
 * A name fit for a file on any system: control and invisible formatting characters, path separators and the
 * characters Windows reserves become dashes; leading dots, dashes and spaces go.
 */
function safeName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, '-')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .trim()
    .replace(/^[.\s-]+/, '');
}

/**
 * The name a file gets when the person renames `previous` to `typed`. The file keeps its own extension, unless they
 * typed that same one, another extension for the same kind of picture, or a known one for a file whose own kind the
 * editor does not know. Typing nothing but an extension keeps the old name.
 */
export function renamedFileName(previous: string, typed: string): string {
  if (typed === previous) return previous;
  const own = extensionOf(previous);
  const given = extensionOf(typed);
  // A typed extension counts as one only when it is the file's own or one the editor knows; otherwise it is part of the name.
  const typedOne = given !== '' && (given.toLowerCase() === own.toLowerCase() || known(given));
  const name = safeName((typedOne ? typed.slice(0, -given.length) : typed).replace(/\.+$/, ''));
  if (name === '') return previous;
  return fitted(name, typedOne && takesTyped(own, given) ? given : own);
}

/** Whether a file whose extension is `own` takes the typed `given` one instead of keeping its own. */
function takesTyped(own: string, given: string): boolean {
  if (given.toLowerCase() === own.toLowerCase()) return true;
  const picture = pictureFormat(own);
  if (picture !== undefined && picture === pictureFormat(given)) return true;
  return !known(own);
}

/** `name` + `extension`, the name cut so the whole stays within the longest name. */
function fitted(name: string, extension: string): string {
  return name.slice(0, MAX_NAME_LENGTH - extension.length) + extension;
}
