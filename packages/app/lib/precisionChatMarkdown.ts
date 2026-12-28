import { marked } from "marked";
import { parseKitikUri } from "./embedBridge";
import { wrapMarkdownTables } from "./markdownTables";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const OAI_MEM_CITATION_TAG_RE = /<oai-mem-citation\b/i;
const OAI_MEM_CITATION_BLOCK_RE =
  /([ \t]*)<oai-mem-citation\b[^>]*>[\s\S]*?<\/oai-mem-citation>([ \t]*)/gi;

/**
 * Strip Codex internal `<oai-mem-citation>...</oai-mem-citation>` memory XML
 * blocks from assistant prose while preserving literal examples inside fenced
 * code blocks (` ``` ` / `~~~`) and inline code spans (`` `...` ``).
 */
export function stripOaiMemCitations(raw: string): string {
  if (!raw || !OAI_MEM_CITATION_TAG_RE.test(raw)) return raw;

  // Partition into fenced-code segments and prose segments line-by-line so
  // multiline code blocks (including unclosed streaming fences) are never touched.
  const lines = raw.split("\n");
  const segments: Array<{ kind: "prose" | "fence"; text: string }> = [];
  let buf: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  const flush = (kind: "prose" | "fence") => {
    if (buf.length === 0) return;
    segments.push({ kind, text: buf.join("\n") });
    buf = [];
  };

  for (const line of lines) {
    if (fenceChar === null) {
      const openFence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (openFence) {
        flush("prose");
        fenceChar = openFence[1][0] as "`" | "~";
        fenceLen = openFence[1].length;
        buf.push(line);
        continue;
      }
      buf.push(line);
    } else {
      buf.push(line);
      const closeFence = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeFence.test(line)) {
        flush("fence");
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }
  flush(fenceChar === null ? "prose" : "fence");

  let changed = false;
  const cleanedSegments = segments.map((seg) => {
    if (seg.kind === "fence" || !OAI_MEM_CITATION_TAG_RE.test(seg.text)) {
      return seg.text;
    }
    // Protect inline code spans (`...` or ``...``) inside prose via manual scan
    // so multi-backtick inline spans are preserved without regex drift.
    let out = "";
    let i = 0;
    let proseStart = 0;
    const text = seg.text;
    const stripProseSlice = (slice: string): string => {
      if (!OAI_MEM_CITATION_TAG_RE.test(slice)) return slice;
      const stripped = slice.replace(
        OAI_MEM_CITATION_BLOCK_RE,
        (_m, lead: string, trail: string) => {
          changed = true;
          return lead && trail ? " " : "";
        },
      );
      return stripped;
    };

    while (i < text.length) {
      if (text[i] === "`") {
        let ticks = 1;
        while (i + ticks < text.length && text[i + ticks] === "`") ticks += 1;
        const delim = text.slice(i, i + ticks);
        const closeIdx = text.indexOf(delim, i + ticks);
        if (closeIdx !== -1 && !text.slice(i + ticks, closeIdx).includes("\n")) {
          out += stripProseSlice(text.slice(proseStart, i));
          out += text.slice(i, closeIdx + ticks);
          i = closeIdx + ticks;
          proseStart = i;
          continue;
        }
        i += ticks;
        continue;
      }
      i += 1;
    }
    out += stripProseSlice(text.slice(proseStart));
    return out;
  });

  if (!changed) return raw;
  return cleanedSegments
    .join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Detect auto-compacted context continuation / system-reminder payloads that
 * CLI agents (Claude Code, agy, etc.) inject as `role: "user"` when a session
 * rolls over its context window. These should render as a compact collapsible
 * notice instead of a multi-screen user bubble.
 */
export function isCompactionSummaryMessage(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  if (
    /^This session is being continued from a previous conversation/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (/^<CONTEXT_SUMMARY>/i.test(trimmed)) {
    return true;
  }
  if (/^<system-reminder>[\s\S]*<\/system-reminder>/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Extract a decoded filesystem path from a `file://` href (stripping any `#L10-L20`
 * fragment or trailing `:123` / `:123:45` line/column suffix).
 */
export function parseFileHrefPath(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed.toLowerCase().startsWith("file://")) return null;
  let withoutScheme = trimmed.slice("file://".length);
  // `file://<host>/abs/path` (what `offdesk fetch` prints): drop the host part.
  if (!withoutScheme.startsWith("/")) {
    const slash = withoutScheme.indexOf("/");
    if (slash < 0) return null;
    withoutScheme = withoutScheme.slice(slash);
  }
  const hashIdx = withoutScheme.indexOf("#");
  const rawPath = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    decoded = rawPath;
  }
  const clean = decoded.replace(/:\d+(?::\d+)?$/, "").trim();
  return clean || null;
}

const MACHINE_ID_HOST_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The machine id a `file://<machine-id>/path` href names (`offdesk fetch` links),
 * or null for hostless / `localhost` / non-id hosts.
 */
export function parseFileHrefMachineId(href: string): string | null {
  const m = /^file:\/\/([^/?#]+)\//i.exec(href.trim());
  if (!m) return null;
  const host = decodeURIComponent(m[1]);
  return MACHINE_ID_HOST_RE.test(host) ? host.toLowerCase() : null;
}

const KNOWN_ABSOLUTE_ROOT_PREFIXES = new Set([
  "users",
  "private",
  "tmp",
  "var",
  "etc",
  "opt",
  "home",
  "volumes",
  "applications",
  "library",
  "system",
  "usr",
  "bin",
  "sbin",
  "srv",
  "mnt",
  "root",
  "workspace",
  "workspaces",
]);

const KNOWN_EXTENSIONLESS_FILENAMES = new Set([
  "makefile",
  "dockerfile",
  "vagrantfile",
  "gemfile",
  "podfile",
  "rakefile",
  "justfile",
  "procfile",
  "license",
  "readme",
  "changelog",
]);

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function encodeFileHref(filePath: string): string {
  // Encode each path segment so spaces/CJK/#/? stay valid in href while keeping `/`
  const encoded = filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `file://${encoded}`;
}

/**
 * Validate whether a trimmed token is a recognizable local/remote file path
 * (e.g. `/private/tmp/.../apify_token.txt`, `~/foo/bar.md`, `file:///Users/...`).
 */
export function extractClickableFilePath(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 512 || /[\s\r\n<>"]/.test(trimmed)) {
    return null;
  }
  if (/^https?:\/\/|^mailto:|^odk(?:-item)?:\/\/|^kitik:\/\//i.test(trimmed)) {
    return null;
  }
  if (trimmed.toLowerCase().startsWith("file://")) {
    return parseFileHrefPath(trimmed);
  }

  // Strip optional #L10-L20 or :10:5 line suffix
  const clean = trimmed
    .replace(/#L\d+(?:-L?\d+)?$/i, "")
    .replace(/:\d+(?::\d+)?$/, "");

  if (clean.startsWith("~/")) {
    const rest = clean.slice(2);
    if (!rest || rest.endsWith("/")) return null;
    return clean;
  }

  if (!clean.startsWith("/") || clean.startsWith("//")) return null;
  const segments = clean.slice(1).split("/").filter(Boolean);
  if (segments.length < 2) return null;
  if (clean.endsWith("/")) return null;

  const firstSeg = segments[0].toLowerCase();
  const lastSeg = segments[segments.length - 1];
  const hasFileExt =
    /\.([a-zA-Z0-9]{1,12})$/.test(lastSeg) && !lastSeg.startsWith("..");
  const isKnownDotfile = /^\.[a-zA-Z0-9._-]{1,40}$/.test(lastSeg);
  const isKnownNoExt = KNOWN_EXTENSIONLESS_FILENAMES.has(lastSeg.toLowerCase());

  // Always require a file-like leaf (extension, dotfile, or known extensionless filename)
  // so plain directory paths like `/Users/foo` or `/tmp/build` aren't falsely linked.
  if (!hasFileExt && !isKnownDotfile && !isKnownNoExt) {
    return null;
  }
  // Avoid false positives on REST API routes like `/api/v1/users.json`
  if (firstSeg === "api" || firstSeg === "v1" || firstSeg === "v2") {
    return null;
  }
  if (KNOWN_ABSOLUTE_ROOT_PREFIXES.has(firstSeg) || segments.length >= 2) {
    return clean;
  }
  return null;
}

/**
 * Roots under which an extensionless absolute path in a code span is taken
 * for a directory (`/Users/me/out/batch5`). System roots such as `/usr` and
 * `/bin` are left out: their extensionless leaves are usually programs.
 */
const EXTENSIONLESS_DIR_ROOTS = new Set([
  "users",
  "home",
  "private",
  "tmp",
  "var",
  "volumes",
  "workspace",
  "workspaces",
  "mnt",
  "opt",
  "srv",
  "root",
  "etc",
]);

/**
 * Validate whether a token is a local directory path worth linking, returned
 * with a trailing `/` (the marker the click handler reads to open the file
 * browser rather than the file preview). Accepted:
 * - a path ending in `/` with 3+ segments (`/Users/me/out/`), or 2+ under a
 *   known root (`/tmp/build/`); inside a code span 2+ segments (or a known
 *   root alone, `` `/tmp/` ``) is enough;
 * - `~/…/` with a trailing slash;
 * - inside a code span only: an extensionless absolute path with 3+ segments
 *   under a user/data root (`` `/Users/me/out/batch5` ``).
 * REST-like routes (`/api/…`, `/v1/…`) are never linked.
 */
export function extractClickableDirPath(
  rawToken: string,
  opts: { inCode?: boolean } = {},
): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 512 || /[\s\r\n<>"]/.test(trimmed)) {
    return null;
  }
  if (/^https?:\/\/|^mailto:|^odk(?:-item)?:\/\/|^kitik:\/\//i.test(trimmed)) {
    return null;
  }
  let p = trimmed;
  if (p.toLowerCase().startsWith("file://")) {
    const parsed = parseFileHrefPath(p);
    if (!parsed || !parsed.endsWith("/")) return null;
    p = parsed;
  }
  if (p.startsWith("~/")) {
    const rest = p.slice(2).split("/").filter(Boolean);
    if (rest.length === 0 || !p.endsWith("/")) return null;
    return p;
  }
  if (!p.startsWith("/") || p.startsWith("//")) return null;
  const segments = p.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const firstSeg = segments[0].toLowerCase();
  if (firstSeg === "api" || firstSeg === "v1" || firstSeg === "v2") return null;
  const knownRoot = KNOWN_ABSOLUTE_ROOT_PREFIXES.has(firstSeg);

  if (p.endsWith("/")) {
    if (segments.length >= 3) return p;
    if (segments.length >= 2 && (knownRoot || opts.inCode)) return p;
    if (opts.inCode && knownRoot) return p;
    return null;
  }

  if (!opts.inCode || segments.length < 3) return null;
  if (!EXTENSIONLESS_DIR_ROOTS.has(firstSeg)) return null;
  const lastSeg = segments[segments.length - 1];
  if (lastSeg.includes(".") || lastSeg.includes(":") || lastSeg.includes("#")) {
    return null;
  }
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(lastSeg.toLowerCase())) return null;
  return `${p}/`;
}

const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|svg|avif)$/i;
const VIDEO_FILE_EXT_RE = /\.(mp4|mov|m4v|webm|ogv)$/i;

/** Whether a local file path is an image or a video the chat shows inline. */
export function localFileMediaKind(path: string): "image" | "video" | null {
  if (IMAGE_FILE_EXT_RE.test(path)) return "image";
  if (VIDEO_FILE_EXT_RE.test(path)) return "video";
  return null;
}

/**
 * Extensions a bare file name in a code span may carry to be resolved against
 * the directory the message named before it. A fixed list keeps domains
 * (`example.com`), versions (`1.2`) and calls (`foo.bar`) out.
 */
const BARE_FILENAME_EXTS = new Set(
  (
    "png jpg jpeg gif webp heic heif bmp svg avif ico tif tiff " +
    "mp4 mov m4v webm mkv avi ogv mp3 wav m4a aac flac ogg " +
    "pdf doc docx xls xlsx ppt pptx key pages numbers csv tsv txt md markdown rtf epub " +
    "json jsonl ndjson yaml yml toml xml html htm css scss log sql db sqlite parquet ipynb " +
    "js mjs cjs ts tsx jsx py rb go rs java kt swift c h cc cpp hpp cs php sh zsh bash lua dart vue svelte " +
    "zip tar gz tgz bz2 xz 7z rar dmg pkg apk ipa ttf otf woff woff2 psd sketch fig"
  ).split(" "),
);

const BARE_FILENAME_RE =
  /^[A-Za-z0-9_\u3400-\u9fff][A-Za-z0-9_.@+\-\u3400-\u9fff]*\.([A-Za-z][A-Za-z0-9]{0,9})$/;

/** A bare file name (`snowoutfit-phone.jpg`) with no directory part, or null. */
export function extractBareFileName(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 200) return null;
  const m = BARE_FILENAME_RE.exec(trimmed);
  if (!m) return null;
  if (!BARE_FILENAME_EXTS.has(m[1].toLowerCase())) return null;
  return trimmed;
}

function fileAnchorOpen(
  filePath: string,
  opts: { machineId?: string | null } = {},
): string {
  const href = encodeFileHref(filePath);
  const media = filePath.endsWith("/") ? null : localFileMediaKind(filePath);
  return (
    `<a href="${escapeHtml(href)}" class="odk-file-link" data-file-path="${escapeHtml(filePath)}"` +
    (media ? ` data-file-media="${media}"` : "") +
    (opts.machineId ? ` data-machine-id="${escapeHtml(opts.machineId)}"` : "") +
    ">"
  );
}

const BARE_FILE_PATH_IN_TEXT_RE =
  /(^|[\s([（【「，。、；：,:;'"`])((?:file:\/\/\/[^\s<>'"&)\]】），。、；：,]+|~\/[A-Za-z0-9._~/@+-]+|\/[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)+\/?)(?::\d+(?::\d+)?)?(?:#L\d+(?:-L?\d+)?)?)/g;

function trimTrailingPathPunctuation(token: string): {
  core: string;
  trail: string;
} {
  let core = token;
  let trail = "";
  while (core.length > 0 && /[.,;:!?'"\])）】」，。；：]$/.test(core)) {
    // Keep closing paren only if balanced inside the path itself
    if (
      core.endsWith(")") &&
      (core.match(/\(/g)?.length ?? 0) >= (core.match(/\)/g)?.length ?? 0)
    ) {
      break;
    }
    trail = core.slice(-1) + trail;
    core = core.slice(0, -1);
  }
  return { core, trail };
}

function htmlAttr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag);
  return m ? decodeBasicHtmlEntities(m[1]) : null;
}

/** A local path an `<img src>` names (`/abs.png`, `~/a.png`, `file://<machine>/abs.png`). */
function localImageSrc(src: string): { path: string; machineId: string | null } | null {
  const trimmed = src.trim();
  if (trimmed.toLowerCase().startsWith("file://")) {
    const path = parseFileHrefPath(trimmed);
    return path ? { path, machineId: parseFileHrefMachineId(trimmed) } : null;
  }
  if (!(trimmed.startsWith("/") || trimmed.startsWith("~/")) || trimmed.startsWith("//")) {
    return null;
  }
  let path = trimmed;
  try {
    path = decodeURIComponent(trimmed);
  } catch {
    // keep as written
  }
  if (/[<>"]/.test(path) || !/\.[A-Za-z0-9]{1,12}$/.test(path)) return null;
  return { path, machineId: null };
}

/**
 * Post-process rendered Markdown HTML to turn recognizable file paths in:
 * 1. Single-line fenced code blocks (`<pre><code>/private/tmp/...</code></pre>`)
 * 2. Inline code spans (`<code>/private/tmp/...</code>`)
 * 3. Plain prose text (`file:///...`, `~/...`, `/Users/...`, `/private/tmp/...`)
 * into clickable `<a href="file://..." class="odk-file-link">` anchors that open
 * directly in the right-side file inspector panel.
 *
 * Directory paths (`/Users/me/out/batch5/`) become links whose `data-file-path`
 * ends in `/`, which open the file browser there. After a directory, a bare
 * file name in a code span (`` `phone.jpg` ``) is read as a file in it.
 * Images and videos carry `data-file-media`, and a local `<img src>` (which
 * the browser can't load) becomes such a link: the chat shows every file as a
 * plain link, never a thumbnail (OFF-195).
 */
export function linkifyFilePathsInHtml(html: string): string {
  if (!html || (!html.includes("/") && !html.includes("file://"))) return html;
  const parts = html.split(
    /(<a\b[\s\S]*?<\/a>|<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>|<[^>]+>)/gi,
  );
  // The directory the message last named: bare file names resolve against it.
  let currentDir: string | null = null;

  const resolveToken = (
    decoded: string,
    inCode: boolean,
  ): { path: string; machineId: string | null } | null => {
    const machineId = decoded.toLowerCase().startsWith("file://")
      ? parseFileHrefMachineId(decoded)
      : null;
    const filePath = extractClickableFilePath(decoded);
    if (filePath) return { path: filePath, machineId };
    const dirPath = extractClickableDirPath(decoded, { inCode });
    if (dirPath) {
      currentDir = dirPath;
      return { path: dirPath, machineId };
    }
    if (inCode && currentDir) {
      const name = extractBareFileName(decoded);
      if (name) return { path: `${currentDir}${name}`, machineId: null };
    }
    return null;
  };

  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        const lower = part.toLowerCase();
        // Never nest inside existing anchors
        if (lower.startsWith("<a")) {
          const openTag = /^<a\b[^>]*>/i.exec(part)?.[0] ?? "";
          const href = htmlAttr(openTag, "href") ?? "";
          if (!href.toLowerCase().startsWith("file://")) return part;
          const path = parseFileHrefPath(href);
          if (!path) return part;
          if (path.endsWith("/")) {
            currentDir = path;
            return part;
          }
          const media = localFileMediaKind(path);
          if (!media || /\sdata-file-path=/i.test(openTag)) return part;
          const machineId = parseFileHrefMachineId(href);
          const extra =
            ` data-file-path="${escapeHtml(path)}" data-file-media="${media}"` +
            (machineId ? ` data-machine-id="${escapeHtml(machineId)}"` : "");
          return `${openTag.slice(0, -1)}${extra}>${part.slice(openTag.length)}`;
        }

        // A local image the browser can't load: a link the chat shows as a thumbnail
        if (lower.startsWith("<img")) {
          const local = localImageSrc(htmlAttr(part, "src") ?? "");
          if (!local) return part;
          const alt = htmlAttr(part, "alt")?.trim();
          const label = alt || local.path.split("/").pop() || local.path;
          return `${fileAnchorOpen(local.path, { machineId: local.machineId })}${escapeHtml(label)}</a>`;
        }

        // Single-line fenced code block containing only a file path
        if (lower.startsWith("<pre")) {
          const m =
            /^(<pre\b[^>]*><code\b[^>]*>)([\s\S]*?)(<\/code><\/pre>)$/i.exec(
              part,
            );
          if (!m) return part;
          const decoded = decodeBasicHtmlEntities(m[2]).trim();
          if (!decoded || decoded.includes("\n")) return part;
          const target = resolveToken(decoded, true);
          if (!target) return part;
          return `${m[1]}${fileAnchorOpen(target.path, target)}${escapeHtml(decoded)}</a>${m[3]}`;
        }

        // Inline code span containing only a file path
        if (lower.startsWith("<code")) {
          const m = /^(<code\b[^>]*>)([\s\S]*?)(<\/code>)$/i.exec(part);
          if (!m) return part;
          const decoded = decodeBasicHtmlEntities(m[2]).trim();
          if (!decoded || decoded.includes("\n")) return part;
          const target = resolveToken(decoded, true);
          if (!target) return part;
          return `${fileAnchorOpen(target.path, target)}${part}</a>`;
        }

        // Other HTML tags: leave untouched
        return part;
      }

      // Plain text node: linkify bare file paths
      return part.replace(
        BARE_FILE_PATH_IN_TEXT_RE,
        (
          fullMatch,
          lead: string,
          rawToken: string,
          offset: number,
          source: string,
        ) => {
          // Reject Windows drive paths like `C:/Users/foo.txt` where `:` is matched as lead
          if (
            lead === ":" &&
            offset > 0 &&
            /[A-Za-z]/.test(source.charAt(offset - 1))
          ) {
            return fullMatch;
          }
          const { core, trail } = trimTrailingPathPunctuation(rawToken);
          const target = resolveToken(decodeBasicHtmlEntities(core), false);
          if (!target) return fullMatch;
          return `${lead}${fileAnchorOpen(target.path, target)}${core}</a>${trail}`;
        },
      );
    })
    .join("");
}

export interface LocalMediaRef {
  path: string;
  kind: "image" | "video";
  /** The machine a `file://<machine>/…` link named, else null (the chat's). */
  machineId: string | null;
}

/**
 * Extract an Open Artifact id from an explicit `odk://open-artifact/<id>` href.
 */
export function parseOpenArtifactHref(href: string): string | null {
  const m = /^odk:\/\/open-artifact\/(oa_[a-zA-Z0-9_-]{4,64})$/i.exec(href.trim());
  return m ? m[1] : null;
}

/**
 * Extract a Draft / Doc id (full UUID or 8-char prefix) from an explicit
 * `odk://draft/<id>` or `odk://doc/<id>` href.
 */
export function parseDraftHref(href: string): string | null {
  const m = /^odk:\/\/(?:draft|doc)\/([a-zA-Z0-9_-]{6,64})$/i.exec(href.trim());
  return m ? m[1] : null;
}

export interface KnownDraftRef {
  id: string;
  title: string;
}

export interface KnownAgentRef {
  id: string;
  name: string;
  handle?: string | null;
}

/**
 * Extract an Agent id from an explicit `odk://agent/<id>` href.
 */
export function parseAgentHref(href: string): string | null {
  const m = /^odk:\/\/agent\/([a-zA-Z0-9_-]{1,128})$/i.exec(href.trim());
  return m ? m[1] : null;
}

/**
 * Post-process rendered Markdown HTML to turn `@handle` / `@name` mentions matching
 * a known Offdesk Agent (both inside inline `<code>@sales</code>` spans and in
 * plain prose) into clickable `odk://agent/<id>` links so clicking jumps straight
 * to that Agent. Leaves `<pre>` blocks, existing `<a>` links, and email addresses
 * untouched.
 */
export function linkifyAgentMentionsInHtml(
  html: string,
  knownAgents?: readonly KnownAgentRef[],
): string {
  if (!html || !html.includes("@") || !knownAgents || knownAgents.length === 0) {
    return html;
  }

  const byToken = new Map<string, KnownAgentRef>();
  const tokens: string[] = [];
  const register = (raw: string | null | undefined, agent: KnownAgentRef) => {
    const clean = raw?.trim().replace(/^@+/, "");
    if (!clean || clean.length < 2 || /\s/.test(clean)) return;
    const key = clean.toLowerCase();
    if (!byToken.has(key)) {
      byToken.set(key, agent);
      tokens.push(clean);
    }
  };
  for (const agent of knownAgents) {
    register(agent.handle, agent);
  }
  for (const agent of knownAgents) {
    register(agent.name, agent);
  }
  if (tokens.length === 0) return html;

  // Longest tokens first so `@sales-ops` matches before `@sales`
  tokens.sort((a, b) => b.length - a.length);
  const escapedAlternation = tokens
    .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const proseMentionRe = new RegExp(
    `(^|[\\s([（【「《〈，。、；：,:;'"\`])@(${escapedAlternation})(?![A-Za-z0-9_.-])`,
    "gi",
  );

  const agentAnchor = (agent: KnownAgentRef, innerHtml: string): string => {
    const label = agent.name?.trim() || agent.handle?.trim() || agent.id;
    return `<a href="odk://agent/${escapeHtml(agent.id)}" class="odk-agent-mention" data-agent-id="${escapeHtml(agent.id)}" title="${escapeHtml(label)}">${innerHtml}</a>`;
  };

  const parts = html.split(
    /(<a\b[\s\S]*?<\/a>|<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>|<[^>]+>)/gi,
  );
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        const lower = part.toLowerCase();
        if (lower.startsWith("<code")) {
          const m = /^(<code\b[^>]*>)([\s\S]*?)(<\/code>)$/i.exec(part);
          if (!m) return part;
          const decoded = decodeBasicHtmlEntities(m[2]).trim();
          if (!decoded.startsWith("@") || decoded.includes("\n")) return part;
          const agent = byToken.get(decoded.slice(1).toLowerCase());
          if (!agent) return part;
          return agentAnchor(agent, part);
        }
        return part;
      }

      if (!part.includes("@")) return part;
      return part.replace(
        proseMentionRe,
        (full, lead: string, matchedToken: string) => {
          const agent = byToken.get(matchedToken.toLowerCase());
          if (!agent) return full;
          return `${lead}${agentAnchor(agent, `@${matchedToken}`)}`;
        },
      );
    })
    .join("");
}

const EXPLICIT_ODK_ITEM_URI_RE =
  /(^|[\s([（【「，。：,:])((?:odk:\/\/(?:task|item)\/|odk-item:\/\/)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{1,6}|[a-z][a-z0-9]{0,9}-\d{1,6}))(?![\w-])/gi;
const EXPLICIT_ODK_OA_URI_RE =
  /(^|[\s([（【「，。：,:])(odk:\/\/open-artifact\/(oa_[a-zA-Z0-9_-]{4,64}))(?![\w-])/gi;
const EXPLICIT_ODK_DRAFT_URI_RE =
  /(^|[\s([（【「，。：,:])(odk:\/\/(?:draft|doc)\/([a-zA-Z0-9_-]{6,64}))(?![\w-])/gi;
const KNOWN_DRAFT_TOKEN_RE =
  /(^|[\s([（【「，。：,:])(`?)([0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?)\2(?=$|[\s)\]）】」，。：,:;.!?])/gi;

function findKnownDraft(
  idOrPrefix: string,
  knownDrafts?: readonly KnownDraftRef[],
): KnownDraftRef | null {
  if (!knownDrafts || knownDrafts.length === 0) return null;
  const lower = idOrPrefix.toLowerCase();
  return (
    knownDrafts.find(
      (d) =>
        d.id.toLowerCase() === lower || d.id.toLowerCase().startsWith(lower),
    ) ?? null
  );
}

/**
 * Turn bare explicit `odk://task/<id>`, `odk://open-artifact/<id>`, and
 * `odk://draft/<id>` protocol URIs — plus any 8-char/UUID id matching a known
 * Offdesk document in `knownDrafts` — into clickable links while skipping
 * fenced code blocks and existing Markdown links.
 */
export function linkifyTaskRefsInMarkdown(
  markdown: string,
  knownDrafts?: readonly KnownDraftRef[],
): string {
  const hasExplicitOdk = /odk(?:-item)?:\/\//i.test(markdown);
  const hasKnownDrafts = Boolean(knownDrafts && knownDrafts.length > 0);
  if (!hasExplicitOdk && !hasKnownDrafts) return markdown;

  // Build fast lookup set of 8-char lowercase prefixes for known drafts.
  const knownByPrefix = new Map<string, KnownDraftRef>();
  if (hasKnownDrafts && knownDrafts) {
    for (const d of knownDrafts) {
      const prefix = d.id.slice(0, 8).toLowerCase();
      if (/^[0-9a-f]{8}$/.test(prefix) && !knownByPrefix.has(prefix)) {
        knownByPrefix.set(prefix, d);
      }
    }
  }

  const segments = markdown.split(/(```[\s\S]*?```|\[[^\]]*\]\([^)]*\))/g);
  return segments
    .map((seg, idx) => {
      // Odd indices are protected fenced-code or existing-link segments.
      if (idx % 2 === 1) return seg;

      // First protect inline code spans for explicit odk:// URIs, while still
      // allowing known draft IDs wrapped in inline backticks (e.g. `b7add352`).
      const inlineParts = seg.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((part, pIdx) => {
          if (pIdx % 2 === 1) {
            // Inline code span: only linkify if the entire code span is a known draft ID.
            if (knownByPrefix.size > 0) {
              const inner = part.slice(1, -1).trim();
              if (
                /^[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/i.test(
                  inner,
                )
              ) {
                const matched = knownByPrefix.get(inner.slice(0, 8).toLowerCase());
                if (
                  matched &&
                  (matched.id.toLowerCase() === inner.toLowerCase() ||
                    matched.id.toLowerCase().startsWith(inner.toLowerCase()))
                ) {
                  return `[${inner}](odk://draft/${matched.id})`;
                }
              }
            }
            return part;
          }

          let out = part;
          if (hasExplicitOdk) {
            out = out
              .replace(
                EXPLICIT_ODK_ITEM_URI_RE,
                (_match, lead: string, _uri: string, key: string) => {
                  // An id is too long to read
                  if (key.length === 36) return `${lead}[Task · ${key.slice(0, 8)}](odk://task/${key})`;
                  return `${lead}[${/^\d/.test(key) ? `Task ${key}` : key.toUpperCase()}](odk://item/${key})`;
                },
              )
              .replace(
                EXPLICIT_ODK_OA_URI_RE,
                (_match, lead: string, _uri: string, id: string) =>
                  `${lead}[Open Artifact · ${id.slice(0, 11)}](odk://open-artifact/${id})`,
              )
              .replace(
                EXPLICIT_ODK_DRAFT_URI_RE,
                (_match, lead: string, _uri: string, id: string) => {
                  const found = findKnownDraft(id, knownDrafts);
                  const label = found?.title?.trim()
                    ? found.title.trim()
                    : `Doc · ${id.slice(0, 8)}`;
                  return `${lead}[${label}](odk://draft/${found?.id ?? id})`;
                },
              );
          }
          if (knownByPrefix.size > 0) {
            out = out.replace(
              KNOWN_DRAFT_TOKEN_RE,
              (full, lead: string, _tick: string, token: string) => {
                const matched = knownByPrefix.get(token.slice(0, 8).toLowerCase());
                if (
                  !matched ||
                  !(
                    matched.id.toLowerCase() === token.toLowerCase() ||
                    matched.id.toLowerCase().startsWith(token.toLowerCase())
                  )
                ) {
                  return full;
                }
                return `${lead}[${token}](odk://draft/${matched.id})`;
              },
            );
          }
          return out;
        })
        .join("");
    })
    .join("");
}

/**
 * Fix CommonMark flanking-delimiter misses around CJK punctuation
 * (e.g. `**再讲还能做得更多的地方。**广告` or `**（第 2-3 页）。**USD`)
 * on rendered HTML text nodes while leaving `<pre>`, `<code>`, and HTML tags untouched.
 */
function fixCjkEmphasisInHtml(html: string): string {
  if (!html.includes("**")) return html;
  const parts = html.split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<[^>]+>)/gi);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(
        /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g,
        "<strong>$1</strong>",
      );
    })
    .join("");
}

/**
 * Prevent GFM autolinks from swallowing adjacent CJK punctuation or inline code
 * backticks (e.g. `（https://example.com/123）：\`code\``) by explicitly wrapping
 * bare HTTP(S) URLs outside code/link spans before passing to `marked`.
 */
function normalizeBareUrlsAroundCjk(markdown: string): string {
  if (!/https?:\/\//i.test(markdown)) return markdown;
  const segments = markdown.split(
    /(```[\s\S]*?```|`[^`\n]+`|\[[^\]]*\]\([^)]*\)|<https?:\/\/[^>\s]+>)/g,
  );
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(
        /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g,
        (raw) => {
          let url = raw;
          let trail = "";
          while (url.length > 0 && /[.,;:!?'"\]]$/.test(url)) {
            trail = url.slice(-1) + trail;
            url = url.slice(0, -1);
          }
          while (
            url.endsWith(")") &&
            (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)
          ) {
            trail = ")" + trail;
            url = url.slice(0, -1);
          }
          return `[${url}](${url})${trail}`;
        },
      );
    })
    .join("");
}

export interface SimplifiedUrlLabel {
  label: string;
  provider: "github" | "web";
}

const MAX_WEB_LABEL_CHARS = 42;

function truncateMiddle(raw: string, max: number): string {
  if (raw.length <= max) return raw;
  const head = Math.ceil((max - 1) * 0.6);
  const tail = max - 1 - head;
  return `${raw.slice(0, head)}…${raw.slice(raw.length - tail)}`;
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Turn a raw http(s) URL into a compact human label, e.g.
 * - `https://github.com/zalify/Offdesk/pull/1068` → `Offdesk#1068`
 * - `https://github.com/zalify/Offdesk/actions/runs/500649` → `Offdesk · Actions #500649`
 * - `https://github.com/zalify/Offdesk/blob/main/src/a.ts#L10` → `Offdesk/a.ts#L10`
 * - `https://www.example.com/docs/guide/` → `example.com/docs/guide`
 * Returns null for non-http(s) URLs.
 */
export function simplifyUrlLabel(rawUrl: string): SimplifiedUrlLabel | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  const segs = url.pathname.split("/").filter(Boolean).map(safeDecode);

  if (host === "github.com" && segs.length >= 2) {
    const [owner, repo, kind, ...rest] = segs;
    const repoName = repo.replace(/\.git$/i, "");
    const hash = url.hash && /^#L\d+/.test(url.hash) ? url.hash : "";
    if (!kind) {
      return { label: `${owner}/${repoName}`, provider: "github" };
    }
    if ((kind === "pull" || kind === "issues") && /^\d+$/.test(rest[0] ?? "")) {
      return { label: `${repoName}#${rest[0]}`, provider: "github" };
    }
    if (kind === "commit" && rest[0]) {
      return { label: `${repoName}@${rest[0].slice(0, 7)}`, provider: "github" };
    }
    if (kind === "actions" && rest[0] === "runs" && rest[1]) {
      return { label: `${repoName} · Actions #${rest[1]}`, provider: "github" };
    }
    if (kind === "releases" && rest[0] === "tag" && rest[1]) {
      return { label: `${repoName} ${rest[1]}`, provider: "github" };
    }
    if ((kind === "blob" || kind === "tree") && rest.length >= 2) {
      const fileName = rest[rest.length - 1];
      return { label: `${repoName}/${fileName}${hash}`, provider: "github" };
    }
    if (kind === "compare" && rest[0]) {
      return { label: `${repoName} compare ${truncateMiddle(rest.join("/"), 24)}`, provider: "github" };
    }
    return {
      label: truncateMiddle(`${repoName}/${[kind, ...rest].join("/")}`, MAX_WEB_LABEL_CHARS),
      provider: "github",
    };
  }

  const path = segs.join("/");
  const base = path ? `${host}/${path}` : host;
  return { label: truncateMiddle(base, MAX_WEB_LABEL_CHARS), provider: "web" };
}

const GITHUB_MARK_SVG =
  '<svg class="odk-smart-link-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function normalizeForCompare(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

const UNAMBIGUOUS_WEB_TLDS = new Set([
  "com",
  "org",
  "net",
  "dev",
  "app",
  "site",
  "shop",
  "store",
  "cloud",
  "cn",
  "edu",
  "gov",
  "xyz",
  "top",
  "vip",
  "online",
  "tech",
  "page",
  "link",
  "agency",
  "studio",
  "design",
  "info",
  "biz",
  "uk",
  "de",
  "jp",
  "fr",
  "au",
  "ca",
  "sg",
  "hk",
  "tw",
]);

const PATH_OR_SUBDOMAIN_WEB_TLDS = new Set([
  "me",
  "ai",
  "io",
  "co",
  "tv",
  "cc",
  "gg",
  "pro",
]);

/**
 * Validate whether a trimmed code-span token is a clickable external web URL
 * (e.g. `https://github.com/...`, `www.example.com`, `demo-brand.example.com`,
 * or `wa.me/15550100000`) and return its normalized `http(s)://` href.
 */
export function extractClickableExternalUrl(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (
    !trimmed ||
    trimmed.length > 2048 ||
    /[\s\r\n<>"'`]/.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith(".") ||
    trimmed.startsWith("-")
  ) {
    return null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      const host = parsed.hostname.toLowerCase();
      if (!host || (!host.includes(".") && host !== "localhost")) return null;
      return trimmed;
    } catch {
      return null;
    }
  }

  if (/^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#][^\s<>"]*)?$/i.test(trimmed)) {
    try {
      const candidate = `https://${trimmed}`;
      new URL(candidate);
      return candidate;
    } catch {
      return null;
    }
  }

  // Bare domain (with optional port / path / query / hash) inside inline code:
  // e.g. `demo-brand.example.com`, `wa.me/15550100000`, `demo.example.ai`.
  const bareMatch =
    /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(:\d+)?([/?#][^\s<>"]*)?$/.exec(
      trimmed,
    );
  if (!bareMatch) return null;
  const host = bareMatch[1];
  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  const hasPathOrQuery = Boolean(bareMatch[3]);
  const hasSubdomain = labels.length >= 3;
  if (
    !UNAMBIGUOUS_WEB_TLDS.has(tld) &&
    !(PATH_OR_SUBDOMAIN_WEB_TLDS.has(tld) && (hasPathOrQuery || hasSubdomain))
  ) {
    return null;
  }
  try {
    const candidate = `https://${trimmed}`;
    new URL(candidate);
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Post-process rendered Markdown HTML to turn inline code spans (`<code>https://...</code>`,
 * `<code>wa.me/...</code>`, `<code>demo-brand.example.com</code>`) and single-line fenced
 * code blocks containing only an external URL into clickable `<a>` anchors.
 */
export function linkifyCodeUrlsInHtml(html: string): string {
  if (!html || !html.includes("<code")) return html;
  const parts = html.split(
    /(<a\b[\s\S]*?<\/a>|<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>)/gi,
  );
  return parts
    .map((part, idx) => {
      if (idx % 2 === 0) return part;
      const lower = part.toLowerCase();
      if (lower.startsWith("<a")) return part;

      if (lower.startsWith("<pre")) {
        const m =
          /^(<pre\b[^>]*><code\b[^>]*>)([\s\S]*?)(<\/code><\/pre>)$/i.exec(part);
        if (!m) return part;
        const decoded = decodeBasicHtmlEntities(m[2]).trim();
        if (!decoded || decoded.includes("\n")) return part;
        const href = extractClickableExternalUrl(decoded);
        if (!href) return part;
        return `${m[1]}<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="odk-external-link">${escapeHtml(decoded)}</a>${m[3]}`;
      }

      if (lower.startsWith("<code")) {
        const m = /^(<code\b[^>]*>)([\s\S]*?)(<\/code>)$/i.exec(part);
        if (!m) return part;
        const decoded = decodeBasicHtmlEntities(m[2]).trim();
        if (!decoded || decoded.includes("\n")) return part;
        const href = extractClickableExternalUrl(decoded);
        if (!href) return part;
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="odk-external-link">${part}</a>`;
      }

      return part;
    })
    .join("");
}

/**
 * Post-process rendered Markdown HTML: anchors whose visible text is just the
 * raw URL (bare/autolinked) get a compact label (GitHub PR/issue/run/file,
 * or `host/path` for other sites) plus a `title` with the full URL. Anchors
 * with custom link text are left alone apart from the `title` attribute.
 */
export function simplifyLinksInHtml(html: string): string {
  return html.replace(
    /<a href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g,
    (full, rawHref: string, attrs: string, inner: string) => {
      const href = decodeHtmlEntities(rawHref);
      if (!/^https?:\/\//i.test(href)) return full;
      if (/<(?!\/?(code)\b)[a-z]/i.test(inner)) return full;
      const innerText = decodeHtmlEntities(inner.replace(/<\/?code>/g, ""));
      const simplified = simplifyUrlLabel(href);
      if (!simplified) return full;
      const titleAttr = /\btitle=/.test(attrs) ? "" : ` title="${escapeHtml(href)}"`;
      const isRawUrlText = normalizeForCompare(innerText) === normalizeForCompare(href);
      if (!isRawUrlText) {
        return `<a href="${rawHref}"${attrs}${titleAttr}>${inner}</a>`;
      }
      const icon = simplified.provider === "github" ? GITHUB_MARK_SVG : "";
      return `<a href="${rawHref}"${attrs}${titleAttr} class="odk-smart-link" data-provider="${simplified.provider}">${icon}<span>${escapeHtml(simplified.label)}</span></a>`;
    },
  );
}

const KITIK_JUMP_ARROW_SVG =
  '<svg class="odk-kitik-jump-icon size-3 shrink-0" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>';

const KITIK_JUMP_PILL_CLASS =
  "odk-kitik-jump-pill inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-brand/25 bg-brand/8 px-2 py-0.5 align-baseline text-xs font-medium leading-tight text-brand transition-colors hover:border-brand/45 hover:bg-brand/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40";

/**
 * Post-process rendered Markdown HTML for embed chat:
 * - Valid `kitik://message/<id>` anchors become compact inline clickable pill
 *   `<button type="button" data-testid="embed-kitik-jump-link" ...>` elements
 *   so clicking dispatches `offdesk:navigate` via postMessage and never triggers
 *   browser navigation on a custom `kitik://` protocol.
 * - Invalid `kitik://` links (bad ID, unsupported target) and dangerous
 *   `javascript:` / `vbscript:` links degrade safely to plain text.
 */
export function transformKitikLinksInHtml(html: string): string {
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
      const href = (htmlAttr(openTag, "href") ?? "").trim();
      if (!href) return part;

      if (/^(?:javascript|vbscript):/i.test(href)) {
        return inner;
      }

      if (!/^kitik:/i.test(href)) {
        return part;
      }

      const parsed = parseKitikUri(href);
      if (!parsed) {
        return inner;
      }

      if (parsed.target === "customer") {
        const attrs = [
          'type="button"',
          'data-testid="embed-kitik-customer-link"',
          'data-target="customer"',
          `data-customer-id="${escapeHtml(parsed.customerId)}"`,
          ...(parsed.channel
            ? [`data-channel="${escapeHtml(parsed.channel)}"`]
            : []),
          ...(parsed.threadId
            ? [`data-thread-id="${escapeHtml(parsed.threadId)}"`]
            : []),
          `class="${KITIK_JUMP_PILL_CLASS}"`,
          'title="打开客户对话"',
        ].join(" ");
        return `<button ${attrs}><span class="truncate">${inner}</span>${KITIK_JUMP_ARROW_SVG}</button>`;
      }

      const attrs = [
        'type="button"',
        'data-testid="embed-kitik-jump-link"',
        `data-message-id="${escapeHtml(parsed.messageId)}"`,
        ...(parsed.channel
          ? [`data-channel="${escapeHtml(parsed.channel)}"`]
          : []),
        ...(parsed.threadId
          ? [`data-thread-id="${escapeHtml(parsed.threadId)}"`]
          : []),
        `class="${KITIK_JUMP_PILL_CLASS}"`,
        'title="跳转到 Kitik 原消息"',
      ].join(" ");

      return `<button ${attrs}><span class="truncate">${inner}</span>${KITIK_JUMP_ARROW_SVG}</button>`;
    })
    .join("");
}

export interface RenderSafeMarkdownOptions {
  /**
   * When true, auto-linkify file paths in prose, inline code, and single-line
   * fenced code blocks into `file://` anchors. Enabled only in Chat where a
   * click handler opens the right-side file inspector panel.
   */
  linkifyFilePaths?: boolean;
  /** When true, compact raw http(s) URL anchors (GitHub PR/issue/run, host/path). */
  simplifyLinks?: boolean;
  /** Known Offdesk docs/drafts so `odk://draft/<id>` and 8-char IDs linkify cleanly. */
  knownDrafts?: readonly KnownDraftRef[];
  /** Known Offdesk Agents so `@handle` / `@name` mentions linkify to `odk://agent/<id>`. */
  knownAgents?: readonly KnownAgentRef[];
  /**
   * When true, transform valid `kitik://message/<id>` links into inline
   * `<button data-testid="embed-kitik-jump-link">` pills and degrade invalid
   * `kitik://` links to plain text (no raw `<a href="kitik://...">`).
   */
  enableKitikLinks?: boolean;
}

const SAFE_BR_HTML_RE = /^<br[ \t]*\/?>$/i;

const SAFE_MARKED_RENDERER = (() => {
  const renderer = new marked.Renderer();
  renderer.html = ({ text }: { text: string }) => {
    // Allow plain line-break tags (`<br>`, `<br/>`, `<br />`, case-insensitive)
    // commonly used inside Markdown table cells and prose while keeping all
    // other raw HTML (including `<br onclick=...>`) strictly escaped.
    if (SAFE_BR_HTML_RE.test(text.trim())) return "<br />";
    return escapeHtml(text);
  };
  return renderer;
})();

const MAX_FULL_MARKDOWN_CACHE = 512;
const MAX_BLOCK_MARKDOWN_CACHE = 1024;
const STREAMING_BLOCK_SPLIT_MIN_LEN = 400;
const fullMarkdownCache = new Map<string, string>();
const blockMarkdownCache = new Map<string, string>();

function setBoundedCache(cache: Map<string, string>, key: string, value: string, max: number) {
  if (cache.size >= max) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

function buildRenderOptionsKey(opts?: RenderSafeMarkdownOptions): string {
  const flags = `${opts?.linkifyFilePaths ? 1 : 0}:${opts?.simplifyLinks ? 1 : 0}:${opts?.enableKitikLinks ? 1 : 0}`;
  const drafts = opts?.knownDrafts;
  const agents = opts?.knownAgents;
  if ((!drafts || drafts.length === 0) && (!agents || agents.length === 0)) {
    return flags;
  }
  // Fast fingerprint of knownDrafts & knownAgents so edits invalidate cache cleanly.
  let fp = `${flags}:${drafts?.length ?? 0}:`;
  if (drafts) {
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      fp += `${d.id}=${d.title}|`;
    }
  }
  if (agents && agents.length > 0) {
    fp += `#a${agents.length}:`;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      fp += `${a.id}=${a.handle ?? ""}:${a.name}|`;
    }
  }
  return fp;
}

/**
 * Split a long Markdown document into independent top-level blocks at safe
 * blank-line boundaries outside fenced code blocks, lists, blockquotes, and
 * tables so streaming responses only re-parse the trailing active block (O(1)
 * per token instead of O(N^2) full-document re-parsing).
 */
export function splitSafeMarkdownBlocks(markdown: string): string[] {
  // Reference link definitions (`[id]: url`) and footnotes can span the whole
  // document, so fall back to single-pass parsing when present.
  if (/^\s*\[[^\]]+\]:/m.test(markdown) || /\[\^[^\]]+\]/.test(markdown)) {
    return [markdown];
  }

  const lines = markdown.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  const isContinuationLine = (line: string): boolean => {
    if (!line) return false;
    if (/^[ \t]/.test(line)) return true;
    if (/^(?:[-*+]|\d+[.)])\s/.test(line)) return true;
    if (line.startsWith(">")) return true;
    if (/^[=-]{2,}\s*$/.test(line)) return true;
    if (line.startsWith("|")) return true;
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (fenceChar === null) {
      const openFence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (openFence) {
        fenceChar = openFence[1][0] as "`" | "~";
        fenceLen = openFence[1].length;
      }
    } else {
      const closeFence = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeFence.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
    }

    if (fenceChar === null && trimmed === "" && current.length > 0) {
      // Peek ahead to the next non-blank line to ensure splitting here cannot
      // alter list/blockquote/indented/table semantics.
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") j++;
      if (j < lines.length && !isContinuationLine(lines[j])) {
        blocks.push(current.join("\n"));
        current = [];
        i = j - 1;
        continue;
      }
    }

    current.push(line);
  }

  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }
  return blocks.length > 0 ? blocks : [markdown];
}

function renderSingleMarkdownChunk(
  markdown: string,
  opts?: RenderSafeMarkdownOptions,
): string {
  if (!markdown.trim()) return "";
  const preprocessed = normalizeBareUrlsAroundCjk(
    linkifyTaskRefsInMarkdown(markdown, opts?.knownDrafts),
  );
  const rendered = marked.parse(preprocessed, {
    gfm: true,
    breaks: true,
    async: false,
    renderer: SAFE_MARKED_RENDERER,
  });
  if (typeof rendered !== "string") return escapeHtml(markdown);
  const fixed = wrapMarkdownTables(fixCjkEmphasisInHtml(rendered));
  const withCodeUrls = linkifyCodeUrlsInHtml(fixed);
  const withFiles = opts?.linkifyFilePaths
    ? linkifyFilePathsInHtml(withCodeUrls)
    : withCodeUrls;
  const withAgents = opts?.knownAgents?.length
    ? linkifyAgentMentionsInHtml(withFiles, opts.knownAgents)
    : withFiles;
  const simplified = opts?.simplifyLinks
    ? simplifyLinksInHtml(withAgents)
    : withAgents;
  return opts?.enableKitikLinks
    ? transformKitikLinksInHtml(simplified)
    : simplified;
}

/**
 * Render Agent Markdown safely into HTML using `marked` (escaping raw HTML blocks
 * without double-escaping characters inside inline/fenced code spans).
 *
 * Uses a bounded full-document cache for settled re-renders and incremental
 * block-level caching for long streaming replies so per-token work stays O(1).
 */
export function renderSafeMarkdownHtml(
  markdown: string,
  opts?: RenderSafeMarkdownOptions,
): string {
  const cleaned = stripOaiMemCitations(markdown);
  if (!cleaned.trim()) return "";
  const optsKey = buildRenderOptionsKey(opts);
  const fullKey = `${optsKey}\0${cleaned}`;
  const fullHit = fullMarkdownCache.get(fullKey);
  if (fullHit !== undefined) return fullHit;

  let html: string;
  if (cleaned.length >= STREAMING_BLOCK_SPLIT_MIN_LEN) {
    const blocks = splitSafeMarkdownBlocks(cleaned);
    if (blocks.length > 1) {
      const parts: string[] = new Array(blocks.length);
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const blockKey = `${optsKey}\0${block}`;
        let part = blockMarkdownCache.get(blockKey);
        if (part === undefined) {
          part = renderSingleMarkdownChunk(block, opts);
          setBoundedCache(blockMarkdownCache, blockKey, part, MAX_BLOCK_MARKDOWN_CACHE);
        }
        parts[i] = part;
      }
      html = parts.join("");
    } else {
      html = renderSingleMarkdownChunk(cleaned, opts);
    }
  } else {
    html = renderSingleMarkdownChunk(cleaned, opts);
  }

  setBoundedCache(fullMarkdownCache, fullKey, html, MAX_FULL_MARKDOWN_CACHE);
  return html;
}
