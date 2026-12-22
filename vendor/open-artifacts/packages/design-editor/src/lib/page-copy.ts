/**
 * Duplicate page: the copy's name, and the references between copied
 * artboards pointed at the copies.
 */

/** Longest page name the copy's name starts from, leaving room for ` copy 999…`. */
const NAME_ROOM = 70;

/** `Flows copy 3` and `Flows copy` → `Flows`; any other name as it is. */
function copyBase(name: string): string {
  const at = name.lastIndexOf(' copy');
  if (at < 0) return name;
  const rest = name.slice(at + ' copy'.length);
  if (rest === '') return name.slice(0, at);
  const digits = rest.slice(1);
  return rest[0] === ' ' && digits.length > 0 && digits.length <= 9 && [...digits].every((d) => d >= '0' && d <= '9') ? name.slice(0, at) : name;
}

/** `Flows` → `Flows copy`, then `Flows copy 2`… (a name that already ends in ` copy N` starts over from its base). */
export function pageCopyName(name: string, taken: Iterable<string>): string {
  const base = copyBase(name).slice(0, NAME_ROOM);
  const names = new Set(taken);
  if (!names.has(`${base} copy`)) return `${base} copy`;
  let n = 2;
  while (names.has(`${base} copy ${n}`)) n++;
  return `${base} copy ${n}`;
}

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

/** The artboard path an `href` written in `from` names, or null when it names none. */
function hrefTarget(href: string, from: string): string | null {
  const plain = href.split(/[?#]/)[0]!;
  if (!plain.endsWith('.dc.html') || /^[a-z][\w+.-]*:/i.test(plain)) return null;
  let decoded = plain;
  try {
    decoded = decodeURI(plain);
  } catch {
    return null;
  }
  return decoded.startsWith('/') ? decoded.slice(1) : dirOf(from) + decoded.replace(/^\.\//, '');
}

/**
 * Points the links (`<a href>`) and `<dc-import name>`s of `source`, an
 * artboard copied from `from` to `to`, at the copies of the artboards they
 * named: `renames` maps each copied artboard's path to its copy's.
 * References to artboards that were not copied are left alone.
 */
export function retargetCopy(source: string, from: string, to: string, renames: ReadonlyMap<string, string>): string {
  const relative = (path: string): string => {
    const dir = dirOf(to);
    return dir && path.startsWith(dir) ? path.slice(dir.length) : dir ? `/${path}` : path;
  };
  return source
    .replace(/(<a\b[^>]*?\shref\s*=\s*)(["'])([^"']*)\2/gi, (whole, start: string, quote: string, href: string) => {
      const target = hrefTarget(href, from);
      const copy = target === null ? undefined : renames.get(target);
      if (copy === undefined) return whole;
      const rest = href.slice(href.split(/[?#]/)[0]!.length);
      return `${start}${quote}${encodeURI(href.startsWith('/') ? `/${copy}` : relative(copy))}${rest}${quote}`;
    })
    .replace(/(<dc-import\b[^>]*?\sname\s*=\s*)(["'])([^"']*)\2/gi, (whole, start: string, quote: string, name: string) => {
      const copy = renames.get(`${dirOf(from)}${name}.dc.html`);
      if (copy === undefined || dirOf(copy) !== dirOf(to)) return whole;
      return `${start}${quote}${copy.slice(dirOf(copy).length).replace(/\.dc\.html$/, '')}${quote}`;
    });
}
