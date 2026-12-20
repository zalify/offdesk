import { marked } from "marked";
import { wrapMarkdownTables } from "./markdownTables";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
  if (/^https?:\/\/|^mailto:|^odk(?:-item)?:\/\//i.test(trimmed)) {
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

const BARE_FILE_PATH_IN_TEXT_RE =
  /(^|[\s([（【「，。、；：,:;'"`])((?:file:\/\/\/[^\s<>'"&)\]】），。、；：,]+|~\/[A-Za-z0-9._~/@+-]+|\/[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)+)(?::\d+(?::\d+)?)?(?:#L\d+(?:-L?\d+)?)?)/g;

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

/**
 * Post-process rendered Markdown HTML to turn recognizable file paths in:
 * 1. Single-line fenced code blocks (`<pre><code>/private/tmp/...</code></pre>`)
 * 2. Inline code spans (`<code>/private/tmp/...</code>`)
 * 3. Plain prose text (`file:///...`, `~/...`, `/Users/...`, `/private/tmp/...`)
 * into clickable `<a href="file://..." class="odk-file-link">` anchors that open
 * directly in the right-side file inspector panel.
 */
export function linkifyFilePathsInHtml(html: string): string {
  if (!html || (!html.includes("/") && !html.includes("file://"))) return html;
  const parts = html.split(
    /(<a\b[\s\S]*?<\/a>|<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>|<[^>]+>)/gi,
  );
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        const lower = part.toLowerCase();
        // Never nest inside existing anchors
        if (lower.startsWith("<a")) return part;

        // Single-line fenced code block containing only a file path
        if (lower.startsWith("<pre")) {
          const m =
            /^(<pre\b[^>]*><code\b[^>]*>)([\s\S]*?)(<\/code><\/pre>)$/i.exec(
              part,
            );
          if (!m) return part;
          const decoded = decodeBasicHtmlEntities(m[2]).trim();
          if (!decoded || decoded.includes("\n")) return part;
          const filePath = extractClickableFilePath(decoded);
          if (!filePath) return part;
          const href = encodeFileHref(filePath);
          return `${m[1]}<a href="${escapeHtml(href)}" class="odk-file-link" data-file-path="${escapeHtml(filePath)}">${escapeHtml(decoded)}</a>${m[3]}`;
        }

        // Inline code span containing only a file path
        if (lower.startsWith("<code")) {
          const m = /^(<code\b[^>]*>)([\s\S]*?)(<\/code>)$/i.exec(part);
          if (!m) return part;
          const decoded = decodeBasicHtmlEntities(m[2]).trim();
          if (!decoded || decoded.includes("\n")) return part;
          const filePath = extractClickableFilePath(decoded);
          if (!filePath) return part;
          const href = encodeFileHref(filePath);
          return `<a href="${escapeHtml(href)}" class="odk-file-link" data-file-path="${escapeHtml(filePath)}">${part}</a>`;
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
          const filePath = extractClickableFilePath(decodeBasicHtmlEntities(core));
          if (!filePath) return fullMatch;
          const href = encodeFileHref(filePath);
          return `${lead}<a href="${escapeHtml(href)}" class="odk-file-link" data-file-path="${escapeHtml(filePath)}">${core}</a>${trail}`;
        },
      );
    })
    .join("");
}

/**
 * Extract a work-item number from an explicit `odk://item/9` (or legacy `odk-item://9`) href.
 */
export function parseWorkItemHref(href: string): number | null {
  const m = /^(?:odk:\/\/item\/|odk-item:\/\/)(\d{1,6})$/i.exec(href.trim());
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

const EXPLICIT_ODK_ITEM_URI_RE =
  /(^|[\s([（【「，。：,:])((?:odk:\/\/item\/|odk-item:\/\/)(\d{1,6}))(?![\w-])/gi;

/**
 * Turn bare explicit `odk://item/<n>` protocol URIs in Markdown text into clickable
 * `[#<n>](odk://item/<n>)` links, skipping fenced code blocks, inline code spans,
 * and existing Markdown links. Bare `#10` (e.g. `[Image #10]` or `PR #412`) is
 * deliberately NOT auto-linkified to prevent false positives.
 */
export function linkifyTaskRefsInMarkdown(markdown: string): string {
  if (!/odk(?:-item)?:\/\//i.test(markdown)) return markdown;
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`|\[[^\]]*\]\([^)]*\))/g);
  return segments
    .map((seg, idx) => {
      // Odd indices are protected code/link segments
      if (idx % 2 === 1) return seg;
      return seg.replace(
        EXPLICIT_ODK_ITEM_URI_RE,
        (_match, lead: string, _uri: string, digits: string) =>
          `${lead}[#${digits}](odk://item/${digits})`,
      );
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

export interface RenderSafeMarkdownOptions {
  /**
   * When true, auto-linkify file paths in prose, inline code, and single-line
   * fenced code blocks into `file://` anchors. Enabled only in Chat where a
   * click handler opens the right-side file inspector panel.
   */
  linkifyFilePaths?: boolean;
  /** When true, compact raw http(s) URL anchors (GitHub PR/issue/run, host/path). */
  simplifyLinks?: boolean;
}

/**
 * Render Agent Markdown safely into HTML using `marked` (escaping raw HTML blocks
 * without double-escaping characters inside inline/fenced code spans).
 */
export function renderSafeMarkdownHtml(
  markdown: string,
  opts?: RenderSafeMarkdownOptions,
): string {
  if (!markdown.trim()) return "";
  const renderer = new marked.Renderer();
  renderer.html = ({ text }: { text: string }) => escapeHtml(text);
  const preprocessed = normalizeBareUrlsAroundCjk(
    linkifyTaskRefsInMarkdown(markdown),
  );
  const rendered = marked.parse(preprocessed, {
    gfm: true,
    breaks: true,
    async: false,
    renderer,
  });
  if (typeof rendered !== "string") return escapeHtml(markdown);
  const fixed = wrapMarkdownTables(fixCjkEmphasisInHtml(rendered));
  const withFiles = opts?.linkifyFilePaths ? linkifyFilePathsInHtml(fixed) : fixed;
  return opts?.simplifyLinks ? simplifyLinksInHtml(withFiles) : withFiles;
}
