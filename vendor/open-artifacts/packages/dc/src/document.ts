/**
 * The `.dc.html` file as a whole: where the template, the logic script and
 * its `data-props` live in the source, and how to replace one of them while
 * every other byte of the file stays as written.
 */

import { decodeEntities } from './html.ts';
import { parseProps, type PropsSpec } from './props.ts';

/** The line every artboard's `<head>` must carry; the editor swaps it for the runtime. */
export const SUPPORT_SCRIPT_TAG = '<script src="./support.js"></script>';

/** Finds the runtime tag in the head. Nested boards can address the project root. */
export function supportScriptTag(source: string): string | null {
  const head = /<head(?:\s[^>]*)?>([\s\S]*?)<\/head>/i.exec(source)?.[1];
  return head?.match(/<script src="(?:\.\/|(?:\.\.\/)+)support\.js"><\/script>/)?.[0] ?? null;
}

/** A range of the source. */
export interface SourceRange {
  start: number;
  end: number;
}

/** A parsed `.dc.html` source. All offsets index into `source`. */
export interface DcDocument {
  source: string;
  /**
   * The markup: the text strictly between `<x-dc …>` and its `</x-dc>`. A file
   * that leaves `</x-dc>` out and ends with the logic script has its markup run
   * up to that script, with `closed` false. `null` when missing.
   */
  template: (SourceRange & { text: string; closed: boolean }) | null;
  /** The `<script type="text/x-dc" data-dc-script>` element, if any. */
  script:
    | (SourceRange & {
        /** The script body (classic JS). */
        body: SourceRange & { text: string };
        /** The `data-props` attribute's full `data-props='…'` text, if present. */
        propsAttr: (SourceRange & { raw: string }) | null;
      })
    | null;
  /** Parsed `data-props`, or `null` when absent. */
  props: PropsSpec | null;
  /** Why `data-props` could not be parsed. */
  propsError: string | null;
  /** `<title>` text, decoded. */
  title: string | null;
  /** `<html lang>` value. */
  lang: string | null;
  /** The head carries {@link SUPPORT_SCRIPT_TAG} exactly. */
  hasSupportScript: boolean;
  /** The `<head>` inner text (between `<head>` and `</head>`), for importers and exports. */
  head: (SourceRange & { text: string }) | null;
}

/** Elements whose text runs to their own end tag, so an unmatched one swallows what follows. */
const RAW_TEXT_TAGS = ['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'];
/** Tags a browser moves or reshapes as it parses, so the markup would no longer end where the logic script starts. */
const RESHAPED_TAG = /<(?:plaintext|select|table|tbody|thead|tfoot|tr|td|th|caption)[\s/>]/i;

const tagCount = (text: string, prefix: string): number => text.match(new RegExp(`${prefix}[\\s/>]`, 'gi'))?.length ?? 0;
const inComment = (source: string, at: number): boolean => source.lastIndexOf('<!--', at) > source.lastIndexOf('-->', at);

/** Whether the first `>` of a start tag ends it: no attribute value holds one. */
function endsAtFirstBracket(tag: string): boolean {
  let quote = '';
  for (const char of tag.slice(0, -1)) {
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    }
  }
  return quote === '';
}

/**
 * Where the logic script starts when it closes the file: the last `<script>`,
 * the first to carry `data-dc-script`, with nothing but `</body>`, `</html>`
 * and white space after it. -1 otherwise.
 */
function closingLogicScript(source: string, after: number): number {
  const lower = source.toLowerCase();
  const at = lower.lastIndexOf('<script');
  if (at < after || inComment(source, at) || lower.indexOf('data-dc-script') < at) return -1;
  const tag = /^<script\b[^>]*>/i.exec(source.slice(at))?.[0];
  if (!tag || !/\bdata-dc-script\b/i.test(tag) || !endsAtFirstBracket(tag)) return -1;
  const close = lower.indexOf('</script>', at + tag.length);
  if (close < 0) return -1;
  return /^\s*(?:<\/body\s*>\s*)?(?:<\/html\s*>\s*)?$/i.test(source.slice(close + '</script>'.length)) ? at : -1;
}

/**
 * Markup that leaves `</x-dc>` out is read up to the logic script only where a
 * browser keeps the same elements there: one `<x-dc>`, not in a comment,
 * nothing that ends the head or opens the body, no table or select parts, and
 * every raw-text element closed.
 */
function readsWithoutClose(source: string, openAt: number, markup: string, scriptAt: number): boolean {
  if (tagCount(source.slice(0, scriptAt), '<x-dc') !== 1 || inComment(source, openAt)) return false;
  if (/<\/head[\s/>]|<body[\s/>]/i.test(markup) || RESHAPED_TAG.test(markup)) return false;
  return RAW_TEXT_TAGS.every((tag) => tagCount(markup, `<${tag}`) === tagCount(markup, `</${tag}`));
}

/** Finds the markup: from `<x-dc>` to its `</x-dc>`, or up to the logic script when the file leaves `</x-dc>` out. */
function findTemplate(source: string): DcDocument['template'] {
  const open = /<x-dc(\s[^>]*)?>/i.exec(source);
  if (!open) return null;
  const start = open.index + open[0].length;
  const last = source.toLowerCase().lastIndexOf('</x-dc>');
  const toLast = (): DcDocument['template'] => (last < start ? null : { start, end: last, text: source.slice(start, last), closed: true });
  const script = closingLogicScript(source, start);
  if (script < 0 || (last >= start && last < script)) return toLast();

  // A `</x-dc>` past this point is in the logic script's code.
  const markup = source.slice(start, script);
  const closes = tagCount(markup, '</x-dc');
  if (closes === 0 && readsWithoutClose(source, open.index, markup, script)) return { start, end: script, text: markup, closed: false };
  const own = closes === 1 ? markup.toLowerCase().indexOf('</x-dc>') : -1;
  if (own >= 0) return { start, end: start + own, text: markup.slice(0, own), closed: true };
  return toLast();
}

/** Finds the logic script after the template. */
function findScript(source: string, after: number): DcDocument['script'] {
  const re = /<script\b([^>]*)>/gi;
  re.lastIndex = after;
  for (let match = re.exec(source); match; match = re.exec(source)) {
    const attrs = match[1] ?? '';
    if (!/\bdata-dc-script\b/i.test(attrs) && !/type\s*=\s*["']text\/x-dc["']/i.test(attrs)) continue;
    const bodyStart = match.index + match[0].length;
    const close = source.toLowerCase().indexOf('</script>', bodyStart);
    const bodyEnd = close === -1 ? source.length : close;
    const end = close === -1 ? source.length : close + '</script>'.length;

    let propsAttr: (SourceRange & { raw: string }) | null = null;
    const propsMatch = /\sdata-props\s*=\s*('[^']*'|"[^"]*")/i.exec(attrs);
    if (propsMatch) {
      // Offsets of `data-props='…'` inside the start tag (skip the leading space).
      const attrOffset = match.index + '<script'.length + propsMatch.index + 1;
      const raw = propsMatch[0].slice(1);
      propsAttr = { start: attrOffset, end: attrOffset + raw.length, raw };
    }
    return {
      start: match.index,
      end,
      body: { start: bodyStart, end: bodyEnd, text: source.slice(bodyStart, bodyEnd) },
      propsAttr,
    };
  }
  return null;
}

/** Parses a `.dc.html` source. Never throws; problems surface as `null` fields. */
export function parseDcDocument(source: string): DcDocument {
  const template = findTemplate(source);
  const script = findScript(source, template ? template.end : 0);

  let props: PropsSpec | null = null;
  let propsError: string | null = null;
  if (script?.propsAttr) {
    const quoted = script.propsAttr.raw.slice(script.propsAttr.raw.indexOf('=') + 1).trim();
    const json = decodeEntities(quoted.slice(1, -1));
    const parsed = parseProps(json);
    if (parsed.ok) props = parsed.props;
    else propsError = parsed.error;
  }

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(template ? source.slice(0, template.start) : source);
  const langMatch = /<html\b[^>]*\blang\s*=\s*["']([^"']*)["']/i.exec(source);
  const headOpen = /<head(\s[^>]*)?>/i.exec(source);
  const headClose = source.toLowerCase().indexOf('</head>');
  const head =
    headOpen && headClose > headOpen.index
      ? {
          start: headOpen.index + headOpen[0].length,
          end: headClose,
          text: source.slice(headOpen.index + headOpen[0].length, headClose),
        }
      : null;

  return {
    source,
    template,
    script,
    props,
    propsError,
    title: titleMatch ? decodeEntities(titleMatch[1]!.trim()) : null,
    lang: langMatch ? langMatch[1]! : null,
    hasSupportScript: supportScriptTag(source) !== null,
    head,
  };
}

/**
 * Replaces the template text; everything outside `<x-dc>` stays byte-identical.
 * Markup that left `</x-dc>` out gets it back once it changes.
 */
export function replaceTemplate(doc: DcDocument, template: string): string {
  if (!doc.template) throw new Error('The file has no <x-dc> template to replace.');
  const { start, end, text, closed } = doc.template;
  if (!closed && template === text) return doc.source;
  return doc.source.slice(0, start) + template + (closed ? '' : '</x-dc>\n') + doc.source.slice(end);
}

/** Replaces the logic script's body. */
export function replaceScriptBody(doc: DcDocument, body: string): string {
  if (!doc.script) throw new Error('The file has no data-dc-script block.');
  return doc.source.slice(0, doc.script.body.start) + body + doc.source.slice(doc.script.body.end);
}

/**
 * Encodes JSON for a single-quoted `data-props` attribute: `&` → `&amp;`,
 * `'` → `&#39;`. Raw UTF-8 and double quotes stay as they are.
 */
export function encodePropsAttribute(json: string): string {
  return `data-props='${json.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`;
}

/** Writes (or adds) the `data-props` attribute with a new spec. */
export function replaceProps(doc: DcDocument, props: PropsSpec): string {
  if (!doc.script) throw new Error('The file has no data-dc-script block.');
  const attribute = encodePropsAttribute(JSON.stringify(props));
  if (doc.script.propsAttr) {
    return doc.source.slice(0, doc.script.propsAttr.start) + attribute + doc.source.slice(doc.script.propsAttr.end);
  }
  // Insert right before the start tag's closing `>`.
  const close = doc.source.indexOf('>', doc.script.start);
  return `${doc.source.slice(0, close)} ${attribute}${doc.source.slice(close)}`;
}

/** Base name of a path: `sub/Main.dc.html` → `Main.dc.html`. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The stem of an artboard file: `sub/Main.dc.html` → `Main`. */
export function boardStem(path: string): string {
  return baseName(path).replace(/\.dc\.html$/i, '');
}
