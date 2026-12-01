// Splits a note/draft into Markdown and rich artifact blocks, and provides
// pure helpers for parsing remote/local image hrefs and space-containing URLs.
import { parseDatabaseFence } from "./draftDatabases";

export type ArtifactSegment =
  | { kind: "markdown"; text: string }
  | { kind: "mermaid"; code: string }
  | { kind: "svg"; code: string }
  | { kind: "html"; code: string }
  | { kind: "database"; database: string; view?: string };

export const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|svg|ico)$/i;

export interface ParsedFileHref {
  /** Machine host/id/name, or `null` for hostless `file:///`, `file://localhost/`, `/abs`, `~/`. */
  host: string | null;
  path: string;
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Parses a local or remote machine file reference from an `<img src>` or `<a href>`:
 * - `file://<host>/<path>` -> `{ host, path: "/..." }`
 * - `file:///<path>` (3 slashes) -> `{ host: null, path: "/..." }`
 * - `file://localhost/<path>` -> `{ host: null, path: "/..." }`
 * - `/abs/path.<img-ext>` (when `allowBarePath` is true; ignores `/api/...`, `/s/...`, `//...`)
 * - `~/path.<img-ext>` (when `allowBarePath` is true)
 */
export function parseRemoteFileHref(
  href: string,
  opts: { allowBarePath?: boolean } = {},
): ParsedFileHref | null {
  const trimmed = href.trim();
  if (!trimmed) return null;

  if (/^file:\/\//i.test(trimmed)) {
    const rest = trimmed.slice("file://".length);
    // 3 slashes: file:///Users/a/pic.png
    if (rest.startsWith("/")) {
      const path = safeDecode(rest);
      return path.length > 1 ? { host: null, path } : null;
    }
    const slashIdx = rest.indexOf("/");
    if (slashIdx <= 0) return null;
    const rawHost = safeDecode(rest.slice(0, slashIdx)).trim();
    const path = safeDecode(rest.slice(slashIdx));
    if (!path || path === "/") return null;
    const host =
      !rawHost || rawHost.toLowerCase() === "localhost" || rawHost === "127.0.0.1"
        ? null
        : rawHost;
    return { host, path };
  }

  if (opts.allowBarePath) {
    // Ignore protocol-relative URLs (//cdn...), Hub API routes (/api/...), public shares (/s/...), or schemes (https:, data:, blob:)
    if (trimmed.startsWith("//")) return null;
    if (/^\/(api|s|_expo|assets)\//i.test(trimmed)) return null;
    if (trimmed.startsWith("~/") && trimmed.length > 2) {
      return { host: null, path: safeDecode(trimmed) };
    }
    if (trimmed.startsWith("/") && trimmed.length > 1 && IMAGE_EXT_RE.test(trimmed.split(/[?#]/)[0])) {
      return { host: null, path: safeDecode(trimmed.split(/[?#]/)[0]) };
    }
  }

  return null;
}

/**
 * CommonMark / `marked` v18 refuses to parse Markdown image/link destinations
 * containing unencoded spaces (e.g. macOS `file://MacBook Pro/Users/a/Shot 1.png`
 * or `/Users/a/My Photo.png`). Wrap such local/file destinations in `<...>` and
 * percent-encode spaces outside code fences & inline code spans before parsing.
 */
export function preprocessMarkdownMediaUrls(source: string): string {
  // Split out fenced code blocks and inline code spans so we never touch code.
  const parts = source.split(/((?:^|\n)[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*(?:```|~~~)[^\n]*|$)|`[^`\n]+`)/g);
  return parts
    .map((part, i) => {
      // Odd indexes are captured code blocks/spans.
      if (i % 2 === 1) return part;
      // Match ![alt](dest) or [label](dest) where dest starts with file://, /, or ~/ and contains a space.
      return part.replace(
        /(!?\[[^\]]*\])\(((?:file:\/\/|\/|~\/)[^)\n]*[ ][^)\n]*)\)/gi,
        (_full, label: string, rawDest: string) => {
          // Preserve optional trailing Markdown title like ` "title"` only if preceded by a quote.
          const titleMatch = /^(.*?)([ \t]+(?:"[^"]*"|'[^']*'))$/.exec(rawDest);
          const urlPart = (titleMatch ? titleMatch[1] : rawDest).trim();
          const titlePart = titleMatch ? titleMatch[2] : "";
          const encoded = urlPart.replace(/ /g, "%20");
          return `${label}(${encoded}${titlePart})`;
        },
      );
    })
    .join("");
}

/**
 * Split a markdown segment into interleaved markdown and embedded blocks:
 * - Obsidian-style `![[db:<name-or-id>]]` or `![[db:<name-or-id>|<view>]]`
 * - Block-level inline `<svg ...>...</svg>` embedded inside prose
 */
function splitInlineEmbeds(md: string): ArtifactSegment[] {
  const out: ArtifactSegment[] = [];
  const tokenRe = /!\[\[db:([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]|<svg\b[^>]*>[\s\S]*?<\/svg>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(md)) !== null) {
    if (match.index > last) {
      const before = md.slice(last, match.index).trim();
      if (before) out.push({ kind: "markdown", text: before });
    }
    if (match[1] !== undefined) {
      const database = match[1].trim();
      const view = match[2]?.trim() || undefined;
      if (database) out.push(view ? { kind: "database", database, view } : { kind: "database", database });
    } else {
      const svgCode = match[0].trim();
      if (svgCode) out.push({ kind: "svg", code: svgCode });
    }
    last = tokenRe.lastIndex;
  }
  if (last < md.length) {
    const tail = md.slice(last).trim();
    if (tail) out.push({ kind: "markdown", text: tail });
  }
  return out;
}

/**
 * Split a note/draft into interleaved Markdown and rich Artifact blocks
 * (`mermaid`, `svg`, `html`, `database`/`db`, `![[db:...]]`, inline `<svg>`),
 * or treat a standalone HTML/SVG document as one artifact.
 */
export function parseArtifactSegments(source: string): ArtifactSegment[] {
  const trimmed = source.trim();
  if (!trimmed) return [];
  if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) {
    return [{ kind: "html", code: trimmed }];
  }
  if (/^<svg[\s>]/i.test(trimmed) && trimmed.endsWith("</svg>")) {
    return [{ kind: "svg", code: trimmed }];
  }

  const segments: ArtifactSegment[] = [];
  // Support ``` or ~~~ fences, optional leading indent (<=3 spaces), and optional info strings (e.g. ```mermaid title="Flow").
  const fenceRe = /(?:^|\n)[ \t]{0,3}(```|~~~)[ \t]*(mermaid|svg|html|database|db)\b[^\n]*\r?\n((?:[\s\S]*?\r?\n)?)[ \t]{0,3}\1[ \t]*(?=\r?\n|$)/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(source)) !== null) {
    if (match.index > lastIndex) {
      const md = source.slice(lastIndex, match.index).trim();
      if (md) segments.push(...splitInlineEmbeds(md));
    }
    const rawLang = match[2].toLowerCase();
    const lang = (rawLang === "db" ? "database" : rawLang) as "mermaid" | "svg" | "html" | "database";
    const code = match[3].trim();
    if (code) {
      if (lang === "database") {
        const fence = parseDatabaseFence(code);
        if (fence) segments.push({ kind: "database", ...fence });
      } else {
        segments.push({ kind: lang, code });
      }
    }
    lastIndex = fenceRe.lastIndex;
  }
  if (lastIndex < source.length) {
    const tail = source.slice(lastIndex).trim();
    if (tail) segments.push(...splitInlineEmbeds(tail));
  }
  return segments;
}
