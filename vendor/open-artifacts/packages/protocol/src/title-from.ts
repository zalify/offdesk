/**
 * A type's `titleFrom` (`<file>#<JSON pointer>`, as `artifact-type.json` declares it): where an artifact's title lives
 * in its own files (an `.html` file with no pointer: its `<title>`). Shared by the type server (and so the hosts) and the daemon, which read the file themselves.
 */

/** A `titleFrom` split into its file (relative to the artifact root) and JSON pointer, or null when it is not one. */
export function parseTitleFrom(spec: string): { file: string; pointer: string } | null {
  const hash = spec.indexOf('#');
  const file = hash === -1 ? spec : spec.slice(0, hash);
  const pointer = hash === -1 ? '' : spec.slice(hash + 1);
  if (!file || file.startsWith('/') || file.split('/').some((part) => part === '..' || part === '')) return null;
  if (pointer !== '' && !pointer.startsWith('/')) return null;
  return { file, pointer };
}

/** The value at a JSON pointer (RFC 6901) inside a parsed JSON value, or undefined. */
export function valueAtPointer(value: unknown, pointer: string): unknown {
  if (pointer === '') return value;
  let at: unknown = value;
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(at)) {
      if (!/^(0|[1-9]\d*)$/.test(key)) return undefined;
      at = at[Number(key)];
    } else if (at && typeof at === 'object' && Object.hasOwn(at, key)) {
      at = (at as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return at;
}

/** The title at `pointer` in a JSON file's text: a non-empty string, trimmed, or undefined (also for bad JSON). */
export function titleInJson(text: string, pointer: string): string | undefined {
  try {
    const value = valueAtPointer(JSON.parse(text), pointer);
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Text with its character references decoded (the named ones a title or an attribute commonly has, and numeric). */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

/**
 * The text of an HTML document's first `<title>`: entities decoded, white space folded, trimmed; undefined when there
 * is none or it is empty. A `titleFrom` naming an `.html` file (no pointer) reads it this way.
 */
export function titleInHtml(text: string): string | undefined {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(text);
  if (!m) return undefined;
  const clean = decodeEntities(m[1]!).replace(/\s+/g, ' ').trim();
  return clean || undefined;
}

/** The attributes of each `<tag …>` start tag in `text`, names lowercased, values decoded. */
function startTags(text: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const tags = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
  for (const m of text.matchAll(tags)) {
    const attrs: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/([^\s"'=/<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const name = a[1]!.toLowerCase();
      if (!(name in attrs)) attrs[name] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    }
    out.push(attrs);
  }
  return out;
}

/** The part of a document a page's own description and thumbnail are read from: its head, or its first 64 KB. */
function headOf(html: string): string {
  const end = html.search(/<\/head\s*>|<body\b/i);
  return html.slice(0, end === -1 ? 65_536 : Math.min(end, 65_536));
}

/**
 * What a page says it is, for search: the `content` of its first `<meta name="description">`, white space folded, at
 * most 600 characters; undefined when it has none or it is empty.
 */
export function descriptionInHtml(html: string): string | undefined {
  const meta = startTags(headOf(html), 'meta').find((attrs) => (attrs.name ?? '').trim().toLowerCase() === 'description');
  const clean = (meta?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  return clean || undefined;
}

/** The picture a page names for its card and link previews, for the light and the dark scheme (paths as written). */
export interface PageThumbnailLinks {
  light?: string;
  dark?: string;
}

/**
 * The thumbnails a page names in its first 8 KB, `<link rel="artifact-thumbnail" href="thumb.png">`, and one with
 * `media="(prefers-color-scheme: dark)"` for the dark scheme. Only a relative path inside the artifact counts.
 */
export function thumbnailLinksInHtml(html: string): PageThumbnailLinks {
  const out: PageThumbnailLinks = {};
  for (const attrs of startTags(headOf(html.slice(0, 8192)), 'link')) {
    if (!(attrs.rel ?? '').toLowerCase().split(/\s+/).includes('artifact-thumbnail')) continue;
    const href = (attrs.href ?? '').trim();
    if (!href || /^[a-z][a-z0-9+.-]*:|^[/\\]|^#|\?/i.test(href) || href.split('/').includes('..')) continue;
    const media = (attrs.media ?? '').replace(/\s+/g, '').toLowerCase();
    const scheme = media === '' ? 'light' : media === '(prefers-color-scheme:dark)' ? 'dark' : media === '(prefers-color-scheme:light)' ? 'light' : null;
    if (scheme && !out[scheme]) out[scheme] = href.replace(/^\.\//, '');
  }
  return out;
}

/** The title in an artifact file's text, read the way its `titleFrom` says: JSON at a pointer, or an HTML `<title>`. */
export function titleInFile(file: string, text: string, pointer: string): string | undefined {
  return /\.html?$/i.test(file) && pointer === '' ? titleInHtml(text) : titleInJson(text, pointer);
}
