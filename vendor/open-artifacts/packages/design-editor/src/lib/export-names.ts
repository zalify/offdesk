/** Download names only. Project paths and the titles inside documents are unchanged. */

const utf8 = new TextEncoder();
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

function clean(value: string): string {
  const name = value.normalize('NFC')
    .replace(/[\t\n\r]/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\ufffc\u{13441}\u{13442}\u{1d159}]/gu, '')
    .replace(/[\\/:*?"<>|%\s]+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '');
  const device = name.split('.', 1)[0]!.trimEnd().normalize('NFKC');
  return /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9])$/i.test(device) ? '_' + name : name;
}

function fit(value: string, points: number, bytes: number): string {
  if (value.length <= points && utf8.encode(value).length <= bytes) return value;
  let end = 0;
  for (const item of graphemes?.segment(value) ?? value) {
    const cluster = typeof item === 'string' ? item : item.segment;
    points -= [...cluster].length;
    bytes -= utf8.encode(cluster).length;
    if (points < 0 || bytes < 0) break;
    end += cluster.length;
  }
  return value.slice(0, end).replace(/[. ]+$/g, '');
}

interface Label {
  fallback?: string;
  /** A page name. Reserve room for both names when one of them is very long. */
  detail?: string;
}

function label(title: string, { fallback = 'Design', detail = '' }: Label, points: number, bytes: number): string {
  const base = clean(title) || clean(fallback) || 'Design';
  const extra = clean(detail);
  if (extra) {
    const minimum = fit(base, Math.floor(points / 2), Math.floor(bytes / 2)) || 'Design';
    const page = fit(extra, points - 3 - [...minimum].length, bytes - 3 - utf8.encode(minimum).length);
    if (page) {
      const prefix = fit(base, points - 3 - [...page].length, bytes - 3 - utf8.encode(page).length);
      return `${prefix || 'Design'} - ${page}`;
    }
  }
  return fit(base, points, bytes) || 'Design';
}

/** Compact stems leave space for dimensions, sequence numbers and multipart ZIP suffixes. */
export function exportStem(title: string, options: Label = {}): string {
  return label(title, options, 100, 210);
}

/** A standalone file including the extension fits in 240 UTF-8 bytes. */
export function fileName(title: string, extension: string, options: Label = {}): string {
  const ext = `.${extension}`;
  return label(title, options, 120, 240 - utf8.encode(ext).length) + ext;
}

/** Disambiguate after sanitizing and shortening, including on case-insensitive volumes. */
export function pngNames(): (title: string, fallback: string) => string {
  const used = new Set<string>();
  return (title, fallback) => {
    const base = exportStem(title, { fallback });
    let candidate = base, n = 1;
    while (used.has(candidate.toLowerCase())) candidate = `${base} (${++n})`;
    used.add(candidate.toLowerCase());
    return candidate + '.png';
  };
}
