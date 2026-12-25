import {
  fetchEmbedOutputBlob,
  type EmbedCustomerTokenOptions,
  type EmbedOutputBlobResult,
  type EmbedOutputFile,
} from "./embedChatApi";

export interface ResolveEmbedOutputOptions {
  /** Currently viewed embed session ID, if known. */
  sessionId?: string | null;
}

export interface ParsedMarkdownImage {
  alt: string;
  src: string;
  title?: string;
}

export type ProseWithOutputImageSegment =
  | { kind: "prose"; content: string }
  | {
      kind: "output-image";
      outputName: string;
      alt: string;
      src: string;
      title?: string;
    };

export interface EmbedOutputBlobEntry {
  key: string;
  sessionId: string;
  outputName: string;
  modifiedAt: string | number | null;
  blob: Blob;
  url: string;
  mime: string;
}

export interface ResolvedEmbedOutputImage {
  /** Canonical output file path relative to the session's outputs directory. */
  outputName: string;
  /** Current fetch status for this output image. */
  status: "loading" | "ready" | "error";
  /** Authenticated `blob:` URL when `status === "ready"`. */
  url?: string;
  /** Underlying Blob when `status === "ready"`. */
  blob?: Blob;
  /** Optional error message when `status === "error"`. */
  error?: string;
}

export interface EmbedOutputsImageResolver {
  /** Match a markdown image `src` to a canonical output file name, or `null` if unrelated. */
  matchOutputName: (src: string) => string | null;
  /** Synchronously inspect the current cache/load state for an output file name. */
  getState: (outputName: string) => ResolvedEmbedOutputImage;
  /** Trigger an authenticated fetch into the cache if not already loaded (or force retry). */
  ensureLoaded: (outputName: string, options?: { force?: boolean }) => void;
  /** Open the preview lightbox for an output image. */
  onPreview?: (outputName: string, label?: string) => void;
  /** Trigger file download for an output image. */
  onDownload?: (outputName: string) => void;
}

const NON_OUTPUT_SCHEME_RE =
  /^(?:data|blob|mailto|javascript|about|tel|odk(?:-item)?|kitik):/i;
const EMBED_API_OUTPUT_RE =
  /^(?:https?:\/\/[^/?#]+)?\/api\/embed\/sessions\/([^/?#]+)\/outputs\/([^?#]+)(?:[?#].*)?$/i;
const EXTERNAL_HTTP_RE = /^(?:https?:)?\/\//i;
const IMG_TAG_RE = /<img\b[^>]*>/gi;
const EMBED_OUTPUT_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;

/**
 * Return true when an embed output filename has a browser-previewable image extension.
 */
export function isEmbedOutputImageFilename(outputName: string): boolean {
  return EMBED_OUTPUT_IMAGE_EXT_RE.test(outputName.trim());
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function stripAngleBrackets(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("<") && trimmed.endsWith(">") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function stripQueryAndHash(raw: string): string {
  const qIdx = raw.indexOf("?");
  const hIdx = raw.indexOf("#");
  let cut = raw.length;
  if (qIdx >= 0 && qIdx < cut) cut = qIdx;
  if (hIdx >= 0 && hIdx < cut) cut = hIdx;
  return raw.slice(0, cut);
}

/**
 * Validate and normalize a relative path inside a session's `outputs/` directory.
 * Rejects empty segments, `.`, `..`, backslashes, NUL bytes, and encoded path separators.
 */
export function sanitizeRelativeOutputPath(raw: string): string | null {
  let clean = raw.trim();
  while (clean.startsWith("./")) {
    clean = clean.slice(2);
  }
  clean = clean.replace(/^\/+/, "");
  if (!clean || clean.includes("\\") || clean.includes("\0")) {
    return null;
  }
  const rawSegments = clean.split("/");
  const decodedSegments: string[] = [];
  for (const rawSeg of rawSegments) {
    const seg = safeDecodeSegment(rawSeg);
    if (
      !seg ||
      seg === "." ||
      seg === ".." ||
      seg.includes("/") ||
      seg.includes("\\") ||
      seg.includes("\0")
    ) {
      return null;
    }
    decodedSegments.push(seg);
  }
  return decodedSegments.length > 0 ? decodedSegments.join("/") : null;
}

function findMatchingOutputEntry(
  candidateRel: string,
  outputsFiles: readonly Pick<EmbedOutputFile, "name">[],
): string | null {
  if (outputsFiles.length === 0) return null;
  for (const file of outputsFiles) {
    if (file.name === candidateRel) return file.name;
  }
  return null;
}

function matchAgainstOutputsFiles(
  decodedPath: string,
  outputsFiles: readonly Pick<EmbedOutputFile, "name">[],
): string | null {
  if (outputsFiles.length === 0) return null;

  const normalized = sanitizeRelativeOutputPath(decodedPath);
  if (normalized) {
    const exact = findMatchingOutputEntry(normalized, outputsFiles);
    if (exact) return exact;
  }

  // Match suffix `/rel/path` (longest match wins) when full local path is given.
  const normalizedFull = decodedPath
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => safeDecodeSegment(seg))
    .join("/");
  let bestSuffix: string | null = null;
  for (const file of outputsFiles) {
    const cleanName = sanitizeRelativeOutputPath(file.name);
    if (!cleanName) continue;
    if (
      normalizedFull === cleanName ||
      normalizedFull.endsWith(`/${cleanName}`)
    ) {
      if (!bestSuffix || cleanName.length > bestSuffix.length) {
        bestSuffix = file.name;
      }
    }
  }
  if (bestSuffix) return bestSuffix;

  // Match by basename if present in outputsFiles.
  const segments = normalizedFull.split("/").filter(Boolean);
  const basename = segments[segments.length - 1];
  if (!basename || basename === "." || basename === "..") return null;
  const decodedBase = safeDecodeSegment(basename);
  for (const file of outputsFiles) {
    if (file.name === decodedBase) return file.name;
  }
  for (const file of outputsFiles) {
    const fileBase = file.name.split("/").pop();
    if (fileBase && fileBase === decodedBase) return file.name;
  }
  return null;
}

/**
 * Resolve a Markdown image `src` to a canonical output file path relative to the
 * currently viewed embed session's `outputs/` directory, or `null` if the image
 * does not refer to an embed session output.
 *
 * Supported formats:
 * - `/api/embed/sessions/<sid>/outputs/<relpath>` (relative or full URL)
 * - `file://.../outputs/<relpath>` (with optional host / machine ID)
 * - `/home/.../outputs/<relpath>` or `~/Offdesk/outputs/<relpath>`
 * - `outputs/<relpath>` or `./outputs/<relpath>`
 * - Relative path, local path, or bare filename matching `outputsFiles`
 */
export function resolveEmbedOutputName(
  rawSrc: string,
  outputsFiles: readonly Pick<EmbedOutputFile, "name">[] = [],
  options: ResolveEmbedOutputOptions = {},
): string | null {
  const src = stripAngleBrackets(rawSrc);
  if (!src || NON_OUTPUT_SCHEME_RE.test(src)) {
    return null;
  }

  // 1. Embed outputs API URL (`/api/embed/sessions/<sid>/outputs/<relpath>`)
  const apiMatch = EMBED_API_OUTPUT_RE.exec(src);
  if (apiMatch) {
    const urlSessionId = safeDecodeSegment(apiMatch[1]);
    const rel = sanitizeRelativeOutputPath(apiMatch[2]);
    if (!rel) return null;
    if (options.sessionId && urlSessionId !== options.sessionId) {
      return findMatchingOutputEntry(rel, outputsFiles);
    }
    return findMatchingOutputEntry(rel, outputsFiles) ?? rel;
  }

  // 2. Never hijack external HTTP(S) or protocol-relative URLs.
  if (EXTERNAL_HTTP_RE.test(src)) {
    return null;
  }

  // 3. Normalize local / `file://` / relative paths.
  let pathPart = stripQueryAndHash(src);
  if (pathPart.toLowerCase().startsWith("file://")) {
    let withoutScheme = pathPart.slice("file://".length);
    if (!withoutScheme.startsWith("/")) {
      const firstSlash = withoutScheme.indexOf("/");
      if (firstSlash < 0) return null;
      withoutScheme = withoutScheme.slice(firstSlash);
    }
    pathPart = withoutScheme;
  }

  // 4. Explicit `outputs/<relpath>` or `.../outputs/<relpath>` (take last `/outputs/`).
  const normalizedSlashes = pathPart.replace(/^\.\//, "");
  const lastOutputsIdx = normalizedSlashes.lastIndexOf("/outputs/");
  if (lastOutputsIdx >= 0) {
    const afterOutputs = normalizedSlashes.slice(
      lastOutputsIdx + "/outputs/".length,
    );
    const rel = sanitizeRelativeOutputPath(afterOutputs);
    if (!rel) return null;
    return findMatchingOutputEntry(rel, outputsFiles) ?? rel;
  }
  if (normalizedSlashes.startsWith("outputs/")) {
    const afterOutputs = normalizedSlashes.slice("outputs/".length);
    const rel = sanitizeRelativeOutputPath(afterOutputs);
    if (!rel) return null;
    return findMatchingOutputEntry(rel, outputsFiles) ?? rel;
  }

  // 5. Fallback: match relative path, local path suffix, or basename against active outputsFiles.
  return matchAgainstOutputsFiles(pathPart, outputsFiles);
}

/**
 * Parse a single Markdown line containing only one or more `![alt](src "title")`
 * image expressions (whitespace separated). Returns `null` if any non-image text
 * is present on the line.
 */
export function parseStandaloneMarkdownImagesLine(
  line: string,
): ParsedMarkdownImage[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("![")) return null;

  const images: ParsedMarkdownImage[] = [];
  let i = 0;
  const len = trimmed.length;

  while (i < len) {
    while (i < len && /\s/.test(trimmed[i])) i += 1;
    if (i >= len) break;
    if (trimmed[i] !== "!" || trimmed[i + 1] !== "[") {
      return null;
    }
    i += 2;

    // Parse alt text up to unescaped `]`
    let alt = "";
    let foundCloseBracket = false;
    while (i < len) {
      const ch = trimmed[i];
      if (ch === "\\" && i + 1 < len) {
        alt += trimmed[i + 1];
        i += 2;
        continue;
      }
      if (ch === "]") {
        foundCloseBracket = true;
        i += 1;
        break;
      }
      alt += ch;
      i += 1;
    }
    if (!foundCloseBracket || i >= len || trimmed[i] !== "(") {
      return null;
    }
    i += 1;

    while (i < len && /\s/.test(trimmed[i])) i += 1;
    if (i >= len) return null;

    // Parse destination: either `<...>` or balanced-paren non-whitespace token
    let src = "";
    if (trimmed[i] === "<") {
      i += 1;
      let closedAngle = false;
      while (i < len) {
        if (trimmed[i] === ">") {
          closedAngle = true;
          i += 1;
          break;
        }
        src += trimmed[i];
        i += 1;
      }
      if (!closedAngle) return null;
    } else {
      let parenDepth = 0;
      while (i < len) {
        const ch = trimmed[i];
        if (ch === "\\" && i + 1 < len) {
          src += trimmed[i + 1];
          i += 2;
          continue;
        }
        if (/\s/.test(ch)) break;
        if (ch === "(") {
          parenDepth += 1;
          src += ch;
          i += 1;
          continue;
        }
        if (ch === ")") {
          if (parenDepth === 0) break;
          parenDepth -= 1;
          src += ch;
          i += 1;
          continue;
        }
        src += ch;
        i += 1;
      }
    }

    if (!src.trim()) return null;

    while (i < len && /\s/.test(trimmed[i])) i += 1;

    // Optional quoted title
    let title: string | undefined;
    if (i < len && (trimmed[i] === '"' || trimmed[i] === "'")) {
      const quote = trimmed[i];
      i += 1;
      let titleBuf = "";
      let closedQuote = false;
      while (i < len) {
        if (trimmed[i] === "\\" && i + 1 < len) {
          titleBuf += trimmed[i + 1];
          i += 2;
          continue;
        }
        if (trimmed[i] === quote) {
          closedQuote = true;
          i += 1;
          break;
        }
        titleBuf += trimmed[i];
        i += 1;
      }
      if (!closedQuote) return null;
      title = titleBuf;
      while (i < len && /\s/.test(trimmed[i])) i += 1;
    }

    if (i >= len || trimmed[i] !== ")") {
      return null;
    }
    i += 1;

    images.push({ alt, src: src.trim(), ...(title !== undefined ? { title } : {}) });
  }

  return images.length > 0 ? images : null;
}

/**
 * Split a Markdown prose segment (already outside fenced code blocks) into
 * regular prose chunks and standalone resolved embed output images so each
 * standalone output image can render as an interactive preview/download card.
 */
export function splitProseWithEmbedOutputImages(
  prose: string,
  matchOutputName: (src: string) => string | null,
): ProseWithOutputImageSegment[] {
  if (!prose) return [];
  if (!prose.includes("![")) {
    return [{ kind: "prose", content: prose }];
  }

  const lines = prose.split(/\r?\n/);
  const segments: ProseWithOutputImageSegment[] = [];
  let proseBuf: string[] = [];

  const flushProse = () => {
    const content = proseBuf.join("\n");
    proseBuf = [];
    if (content.trim().length > 0) {
      segments.push({ kind: "prose", content });
    }
  };

  for (const line of lines) {
    const parsedImages = parseStandaloneMarkdownImagesLine(line);
    if (parsedImages) {
      const resolved = parsedImages.map((img) => ({
        img,
        outputName: matchOutputName(img.src),
      }));
      if (resolved.every((entry) => entry.outputName !== null)) {
        flushProse();
        for (const entry of resolved) {
          segments.push({
            kind: "output-image",
            outputName: entry.outputName!,
            alt: entry.img.alt,
            src: entry.img.src,
            ...(entry.img.title !== undefined ? { title: entry.img.title } : {}),
          });
        }
        continue;
      }
    }
    proseBuf.push(line);
  }

  flushProse();
  return segments;
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function decodeHtmlAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function readHtmlAttr(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? decodeHtmlAttr(match[1] ?? match[2] ?? "") : "";
}

const EMBED_OUTPUT_LINK_CLASS =
  "odk-embed-output-link cursor-pointer underline decoration-brand/50 underline-offset-2 hover:decoration-brand";

function isLocalOrFilePathText(raw: string): boolean {
  const trimmed = raw.trim();
  return (
    /^file:\/\//i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("~/")
  );
}

/**
 * Find every unique embed output file name referenced by `<a>` links inside
 * already-rendered HTML (outside `<pre>` blocks).
 */
export function extractEmbedOutputLinkNamesFromHtml(
  html: string,
  matchOutputName: (src: string) => string | null,
): string[] {
  if (!html || !html.includes("<a")) return [];
  const names = new Set<string>();
  const parts = html.split(/(<pre\b[\s\S]*?<\/pre>|<a\b[^>]*>[\s\S]*?<\/a>)/gi);
  for (let i = 1; i < parts.length; i += 2) {
    const part = parts[i];
    if (!part.toLowerCase().startsWith("<a")) continue;
    const openMatch = /^<a\b[^>]*>/i.exec(part);
    if (!openMatch) continue;
    const openTag = openMatch[0];
    const href = readHtmlAttr(openTag, "href");
    const dataFilePath = readHtmlAttr(openTag, "data-file-path");
    const outputName =
      (href ? matchOutputName(href) : null) ??
      (dataFilePath ? matchOutputName(dataFilePath) : null);
    if (outputName) names.add(outputName);
  }
  return [...names];
}

/**
 * Rewrite `<a>` links in sanitized Markdown HTML that point to embed session
 * outputs (`file://`, local host paths, `./outputs/...`, `/api/embed/sessions/...`,
 * or bare filenames matching session `outputsFiles`):
 * - Replaces `href` with safe `#embed-output` and strips raw host attributes so
 *   hovering/clicking never exposes host paths or triggers browser `file://` blocking.
 * - Image extensions receive `data-embed-output-action="preview"` (authenticated
 *   blob Lightbox); non-image outputs receive `data-embed-output-action="download"`.
 * - Leaves external `https://`, `kitik://`, and unrelated links untouched.
 */
export function replaceEmbedOutputLinksInHtml(
  html: string,
  matchOutputName: (src: string) => string | null,
): string {
  if (!html || !html.includes("<a")) return html;
  const parts = html.split(/(<pre\b[\s\S]*?<\/pre>|<a\b[^>]*>[\s\S]*?<\/a>)/gi);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 0) return part;
      if (!part.toLowerCase().startsWith("<a")) return part;

      const m = /^(<a\b[^>]*>)([\s\S]*?)(<\/a>)$/i.exec(part);
      if (!m) return part;
      const openTag = m[1];
      const inner = m[2];
      const href = readHtmlAttr(openTag, "href");
      const dataFilePath = readHtmlAttr(openTag, "data-file-path");
      const outputName =
        (href ? matchOutputName(href) : null) ??
        (dataFilePath ? matchOutputName(dataFilePath) : null);
      if (!outputName) return part;

      const action = isEmbedOutputImageFilename(outputName)
        ? "preview"
        : "download";
      const basename = outputName.split("/").pop() || outputName;
      const visibleText = decodeHtmlAttr(inner.replace(/<[^>]+>/g, "")).trim();
      const exposesHostPath =
        Boolean(visibleText) &&
        isLocalOrFilePathText(visibleText) &&
        matchOutputName(visibleText) === outputName;

      const label = exposesHostPath ? basename : visibleText || basename;
      const safeInner = exposesHostPath ? escapeHtmlAttr(basename) : inner;
      const safeTitle =
        action === "preview" ? `预览 ${basename}` : `下载 ${basename}`;

      return (
        `<a href="#embed-output" ` +
        `data-testid="embed-output-link" ` +
        `data-embed-output="${escapeHtmlAttr(outputName)}" ` +
        `data-embed-output-action="${action}" ` +
        `data-embed-label="${escapeHtmlAttr(label)}" ` +
        `title="${escapeHtmlAttr(safeTitle)}" ` +
        `class="${EMBED_OUTPUT_LINK_CLASS}">${safeInner}</a>`
      );
    })
    .join("");
}

/**
 * Find every unique embed output file name referenced by `<img>` tags inside
 * already-rendered HTML (e.g. images inside Markdown tables or list items).
 */
export function extractEmbedOutputImageNamesFromHtml(
  html: string,
  matchOutputName: (src: string) => string | null,
): string[] {
  if (!html || !html.includes("<img")) return [];
  const names = new Set<string>();
  for (const [tag] of html.matchAll(IMG_TAG_RE)) {
    const src = readHtmlAttr(tag, "src");
    const outputName = matchOutputName(src);
    if (outputName) names.add(outputName);
  }
  return [...names];
}

/**
 * Replace any inline `<img>` tags in sanitized HTML that point to embed session
 * outputs with either the authenticated `blob:` URL or a labelled loading/error
 * placeholder (completely eliminating broken-image icons).
 */
export function replaceEmbedOutputImagesInHtml(
  html: string,
  matchOutputName: (src: string) => string | null,
  getState: (outputName: string) => ResolvedEmbedOutputImage,
): string {
  if (!html || !html.includes("<img")) return html;
  return html.replace(IMG_TAG_RE, (tag) => {
    const src = readHtmlAttr(tag, "src");
    const outputName = matchOutputName(src);
    if (!outputName) return tag;

    const alt = readHtmlAttr(tag, "alt").trim();
    const label = alt || outputName;
    const state = getState(outputName);
    if (state.status === "ready" && state.url) {
      return (
        `<img src="${escapeHtmlAttr(state.url)}" alt="${escapeHtmlAttr(label)}" ` +
        `data-embed-output="${escapeHtmlAttr(outputName)}" ` +
        `data-embed-label="${escapeHtmlAttr(label)}" ` +
        `class="odk-embed-inline-img cursor-zoom-in rounded-md border border-border-outline">`
      );
    }
    const statusText =
      state.status === "error" ? "图片加载失败" : "图片加载中…";
    const aria = `${label} · ${statusText}`;
    return (
      `<span class="inline-flex items-center gap-1 rounded-md border border-border-outline bg-background-secondary px-2 py-1 text-xs text-foreground-muted" ` +
      `role="img" data-embed-output="${escapeHtmlAttr(outputName)}" ` +
      `data-embed-output-state="${state.status}" aria-label="${escapeHtmlAttr(aria)}">` +
      `${escapeHtmlAttr(aria)}</span>`
    );
  });
}

export type FetchEmbedOutputBlobFn = (
  sessionId: string,
  filename: string,
  options?: EmbedCustomerTokenOptions,
) => Promise<EmbedOutputBlobResult>;

/**
 * Authenticated `blob:` URL cache for embed session outputs (shared between
 * inline Markdown images, the top-bar Files drawer, and the preview lightbox).
 *
 * Guarantees `URL.revokeObjectURL` cleanup on eviction, replacement, clear,
 * disposal, and late resolution of in-flight fetches after cleanup.
 */
export class EmbedOutputBlobCache {
  private readonly entries = new Map<string, EmbedOutputBlobEntry>();
  private readonly errors = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<EmbedOutputBlobEntry | null>>();
  private readonly listeners = new Set<() => void>();
  private epoch = 0;

  constructor(
    private readonly fetchBlob: FetchEmbedOutputBlobFn = (
      sessionId,
      filename,
      options,
    ) => fetchEmbedOutputBlob(sessionId, filename, options),
    private readonly revokeUrl: (url: string) => void = (url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors
      }
    },
  ) {}

  static makeKey(sessionId: string, outputName: string): string {
    return `${sessionId}:${outputName}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch {
        // Listener errors must not break other subscribers
      }
    }
  }

  get(sessionId: string, outputName: string): EmbedOutputBlobEntry | null {
    return (
      this.entries.get(EmbedOutputBlobCache.makeKey(sessionId, outputName)) ??
      null
    );
  }

  getError(sessionId: string, outputName: string): string | null {
    return (
      this.errors.get(EmbedOutputBlobCache.makeKey(sessionId, outputName)) ??
      null
    );
  }

  getState(sessionId: string, outputName: string): ResolvedEmbedOutputImage {
    const entry = this.get(sessionId, outputName);
    if (entry) {
      return {
        outputName,
        status: "ready",
        url: entry.url,
        blob: entry.blob,
      };
    }
    const err = this.getError(sessionId, outputName);
    if (err) {
      return {
        outputName,
        status: "error",
        error: err,
      };
    }
    return {
      outputName,
      status: "loading",
    };
  }

  /**
   * Ensure the authenticated blob for `(sessionId, outputName)` is loaded.
   * Re-fetches and revokes the stale URL if `modifiedAt` changed or `force` is set.
   */
  load(
    sessionId: string,
    outputName: string,
    options: {
      customerAccessToken?: string | null;
      modifiedAt?: string | number | null;
      force?: boolean;
      onError?: (err: unknown) => void;
    } = {},
  ): Promise<EmbedOutputBlobEntry | null> {
    const key = EmbedOutputBlobCache.makeKey(sessionId, outputName);
    const existing = this.entries.get(key);
    const desiredModified = options.modifiedAt ?? null;
    const isStale =
      existing !== undefined &&
      desiredModified !== null &&
      existing.modifiedAt !== null &&
      existing.modifiedAt !== desiredModified;

    if (existing && !isStale && !options.force) {
      // Backfill known modifiedAt if first loaded via streaming before listOutputs arrived
      if (existing.modifiedAt === null && desiredModified !== null) {
        existing.modifiedAt = desiredModified;
      }
      return Promise.resolve(existing);
    }

    if (!options.force && !isStale && this.errors.has(key)) {
      return Promise.resolve(null);
    }

    const running = this.inFlight.get(key);
    if (running) return running;

    if (options.force && this.errors.has(key)) {
      this.errors.delete(key);
      this.emit();
    }

    const startEpoch = this.epoch;
    const promise = this.fetchBlob(sessionId, outputName, {
      customerAccessToken: options.customerAccessToken ?? null,
    })
      .then((result): EmbedOutputBlobEntry | null => {
        // Cache was cleared/disposed while this fetch was in flight -> revoke immediately.
        if (this.epoch !== startEpoch) {
          this.revokeUrl(result.url);
          return null;
        }
        const prev = this.entries.get(key);
        const entry: EmbedOutputBlobEntry = {
          key,
          sessionId,
          outputName,
          modifiedAt: desiredModified,
          blob: result.blob,
          url: result.url,
          mime: result.mime,
        };
        this.entries.set(key, entry);
        this.errors.delete(key);
        if (prev && prev.url !== entry.url) {
          this.revokeUrl(prev.url);
        }
        this.emit();
        return entry;
      })
      .catch((err): null => {
        if (this.epoch !== startEpoch) return null;
        const message = err instanceof Error ? err.message : "加载图片失败";
        this.errors.set(key, message);
        options.onError?.(err);
        this.emit();
        return null;
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  evictSession(sessionId: string): void {
    const prefix = `${sessionId}:`;
    let changed = false;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        this.revokeUrl(entry.url);
        changed = true;
      }
    }
    for (const key of Array.from(this.errors.keys())) {
      if (key.startsWith(prefix)) {
        this.errors.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this.emit();
    }
  }

  clear(): void {
    this.epoch += 1;
    const hadAnything = this.entries.size > 0 || this.errors.size > 0;
    for (const entry of this.entries.values()) {
      this.revokeUrl(entry.url);
    }
    this.entries.clear();
    this.errors.clear();
    this.inFlight.clear();
    if (hadAnything) {
      this.emit();
    }
  }

  dispose(): void {
    this.clear();
    this.listeners.clear();
  }
}
