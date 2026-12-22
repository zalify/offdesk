import type { SystemIndex } from '@openartifactsai/design-system-core';

/** A title can give even a plain HTML brand book a namespace. Look for actual component use. */
function usesComponents(markup: string, globalName: string): boolean {
  if (/<[a-z][\da-z]*-[a-z][\w.-]*(?=\s|\/?>)/i.test(markup)) return true;
  for (const [, attributes, body] of markup.matchAll(/<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi)) {
    const source = /\ssrc\s*=\s*["']?([^\s"'>]+)/i.exec(attributes!)?.[1];
    if (source && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(source)) return true;
    for (const word of (attributes + ' ' + body).matchAll(/[\w$]+/g)) {
      if (word[0] === globalName) return true;
    }
  }
  return false;
}

/** Check the same files for all cards. A later file change automatically lifts the notice. */
export function missingPreviewFiles(
  files: ReadonlyMap<string, string>,
  { libraries, namespace }: Pick<SystemIndex, 'libraries' | 'namespace'>,
): string[] {
  const missing = libraries.flatMap(({ file }) => file && !files.has(file) ? [file] : []);
  if (missing.length) return missing;
  const bundle = 'components/bundle.js';
  if (files.has(bundle)) return [];
  for (const [path, contents] of files) {
    if (!/^components\/[^/]+\/preview\.html$/.test(path)) continue;
    if (libraries.length || (namespace && usesComponents(contents, namespace))) return [bundle];
  }
  return [];
}
