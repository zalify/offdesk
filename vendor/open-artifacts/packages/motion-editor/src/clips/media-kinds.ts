/** What kind of file was picked, by its type or else its name; and the film's videos kept on another computer. Pure. */

import { ASSETS_COLLECTION, LOCAL_VIDEO_REF_PATTERN, isAssetDocument } from '@openartifactsai/motion-core';

const PHOTO_EXTENSIONS = /\.(png|jpe?g|webp|gif|avif|svg|heic|heif)$/i;

export const isPhotoFileLike = (file: { name: string; type: string }): boolean => file.type.startsWith('image/') || PHOTO_EXTENSIONS.test(file.name);

/** The names of the film's videos kept on another computer (`local:` refs), in order. */
export function localVideoNames(documents: ReadonlyMap<string, unknown>): string[] {
  const prefix = `${ASSETS_COLLECTION}/`;
  const names: string[] = [];
  for (const [path, value] of documents) {
    if (path.startsWith(prefix) && isAssetDocument(value) && LOCAL_VIDEO_REF_PATTERN.test(value.ref)) names.push(path.slice(prefix.length));
  }
  return names.sort();
}

/** A pasted line naming a file by its path or file link, as the file's name; any other line as it is, unquoted. */
export function pastedFileName(line: string): string {
  let path = line.trim();
  if (path.length > 1 && path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
  const isPath = /^file:\/\//i.test(path) || path.startsWith('/') || path.startsWith('\\\\') || /^[a-z]:[\\/]/i.test(path);
  if (!isPath) return path;
  if (/^file:/i.test(path)) {
    try {
      path = decodeURIComponent(path);
    } catch {
      // A link that does not decode keeps its own spelling.
    }
  }
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/** Markup that holds a picture and nothing else, as a copied image comes with. */
function pictureOnlyMarkup(html: string): boolean {
  const left = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:html|head|body|meta)\b[^>]*>/gi, '')
    .trim();
  return /^<img\b[^>]*>$/i.test(left);
}

/** A web address alone: http or https, then no spaces. */
function isBareLink(text: string): boolean {
  const scheme = ['http://', 'https://'].find((start) => text.startsWith(start));
  return scheme !== undefined && text.length > scheme.length && text.trim().split(/\s/u).length === 1;
}

/** Whether pasted text says nothing beyond the pasted files: none, a link, a lone picture's markup, or their names. */
export function onlyPastedFiles(files: readonly { name: string }[], text: string, html?: string): boolean {
  const said = text.trim();
  if (said === '' || isBareLink(said) || (html !== undefined && pictureOnlyMarkup(html))) return true;
  const names = new Set(files.map((file) => file.name));
  return said.split(/\r\n|\r|\n/).every((line) => names.has(pastedFileName(line)));
}
