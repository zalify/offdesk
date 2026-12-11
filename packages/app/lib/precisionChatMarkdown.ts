import { marked } from "marked";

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
 * Extract a decoded filesystem path from a `file://` href (stripping any `#L10-L20` fragment).
 */
export function parseFileHrefPath(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed.toLowerCase().startsWith("file://")) return null;
  const withoutScheme = trimmed.slice("file://".length);
  const hashIdx = withoutScheme.indexOf("#");
  const rawPath = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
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

/**
 * Render Agent Markdown safely into HTML using `marked` (escaping raw HTML blocks
 * without double-escaping characters inside inline/fenced code spans).
 */
export function renderSafeMarkdownHtml(markdown: string): string {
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
  return typeof rendered === "string"
    ? fixCjkEmphasisInHtml(rendered)
    : escapeHtml(markdown);
}
