// What a draft becomes when it is shared to the web: a page that stands on its own.
//
// A draft can point at things only this person's computers have: images by path, links to
// files, database tables. Images are put into the page; the rest is reduced to its name, so
// the page has no dead links and doesn't show paths on their disk.
import { marked } from "marked";
import { buildSvgStageHtml, extractStageArtifact } from "./artifactStage";
import { parseArtifactSegments, parseRemoteFileHref, preprocessMarkdownMediaUrls } from "./artifactSegments";

export interface PublicPageContent {
  /** An HTML page. Cloud shows it in a sandboxed frame on another origin. */
  content: string;
  /** Names of the images that couldn't be read, left out of the page. */
  missingImages: string[];
}

/** A file on one of the person's computers as a `data:` URL, or null when it can't be read. */
export type LocalImageLoader = (host: string | null, path: string) => Promise<string | null>;

// Fenced blocks and code spans, which are shown as written
const CODE_RE = /((?:^|\n)[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*(?:```|~~~)[^\n]*|$)|`[^`\n]+`)/g;
// ![alt](dest "title") and [label](dest "title")
const LINK_RE = /(!?)\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const IMG_TAG_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi;
const BARE_FILE_RE = /<?file:\/\/[^\s<>()\]"'`，。；）]+>?/gi;

const fileName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

const localFile = (dest: string) =>
  parseRemoteFileHref(dest.replace(/^<|>$/g, ""), { allowBarePath: true });

async function replaceAsync(
  text: string,
  re: RegExp,
  replace: (match: RegExpMatchArray) => Promise<string> | string,
): Promise<string> {
  const out: string[] = [];
  let last = 0;
  for (const match of text.matchAll(re)) {
    out.push(text.slice(last, match.index), await replace(match));
    last = match.index + match[0].length;
  }
  out.push(text.slice(last));
  return out.join("");
}

async function publicMarkdown(
  source: string,
  loadImage: LocalImageLoader,
  missingImages: string[],
): Promise<string> {
  const parts = preprocessMarkdownMediaUrls(source).split(CODE_RE);
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) continue;
    // Held back while the text around them is searched for file paths
    const images: string[] = [];
    const hold = (dataUrl: string) => `\u0000${images.push(dataUrl) - 1}\u0000`;
    let text = parts[i].replace(/\u0000/g, "");
    text = await replaceAsync(text, IMG_TAG_RE, async (m) => {
      const file = localFile(m[1] ?? m[2] ?? "");
      if (!file) return m[0];
      const dataUrl = await loadImage(file.host, file.path);
      if (dataUrl) return `![](${hold(dataUrl)})`;
      missingImages.push(fileName(file.path));
      return "";
    });
    text = await replaceAsync(text, LINK_RE, async ([whole, bang, label, dest]) => {
      const file = localFile(dest);
      if (!file) return whole;
      if (!bang) return label || fileName(file.path);
      const dataUrl = await loadImage(file.host, file.path);
      if (dataUrl) return `![${label}](${hold(dataUrl)})`;
      missingImages.push(fileName(file.path));
      return label;
    });
    text = text.replace(BARE_FILE_RE, (url) => {
      const file = localFile(url);
      return file ? fileName(file.path) : url;
    });
    parts[i] = text.replace(/\u0000(\d+)\u0000/g, (_, n: string) => images[Number(n)]);
  }
  return parts.join("");
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const PAGE_CSS = `
:root { color-scheme: light; }
body { margin: 0; background: #fff; color: #1f2328; font: 16px/1.7 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; overflow-wrap: break-word; }
main { max-width: 760px; margin: 0 auto; padding: 32px 20px 64px; }
h1, h2, h3, h4 { line-height: 1.35; margin: 1.6em 0 .6em; }
h1 { font-size: 1.75em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; }
main > :first-child { margin-top: 0; }
p, ul, ol, blockquote, pre, .table { margin: 0 0 1em; }
ul, ol { padding-left: 1.5em; }
a { color: #0969da; }
img, svg { max-width: 100%; height: auto; }
code { font: .875em/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f3f4f6; border-radius: 4px; padding: .15em .35em; }
pre { background: #f6f8fa; border-radius: 8px; padding: 14px 16px; overflow-x: auto; }
pre code { background: none; padding: 0; }
pre.mermaid { background: none; padding: 0; text-align: center; }
blockquote { border-left: 3px solid #d0d7de; color: #59636e; padding-left: 1em; }
.table { overflow-x: auto; }
table { border-collapse: collapse; }
th, td { border: 1px solid #d8dee4; padding: 6px 12px; text-align: left; vertical-align: top; }
th { background: #f6f8fa; }
hr { border: 0; border-top: 1px solid #d8dee4; margin: 2em 0; }
iframe { width: 100%; height: 560px; border: 1px solid #d8dee4; border-radius: 8px; }
.note { color: #59636e; }`;

// The page is in a frame that can't move the window: links to other sites open a new tab
const LINKS_SCRIPT =
  '<script>document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(a&&/^https?:/i.test(a.getAttribute("href"))){a.target="_blank";a.rel="noopener noreferrer"}},true)</script>';

// Drawn when the page opens, from a CDN the page may use (offdesk-cloud src/shared-pages.ts)
const MERMAID_SCRIPT =
  '<script type="module">import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";mermaid.initialize({startOnLoad:false,securityLevel:"strict"});mermaid.run({querySelector:"pre.mermaid"}).catch(function(){})</script>';

async function publicDocument(
  title: string,
  source: string,
  loadImage: LocalImageLoader,
  isZh: boolean,
): Promise<PublicPageContent> {
  const missingImages: string[] = [];
  const body: string[] = [];
  const segments = parseArtifactSegments(source);
  for (const segment of segments) {
    if (segment.kind === "markdown") {
      const markdown = await publicMarkdown(segment.text, loadImage, missingImages);
      body.push(
        (marked.parse(markdown, { gfm: true, breaks: true, async: false }) as string)
          .replace(/<table>/g, '<div class="table"><table>')
          .replace(/<\/table>/g, "</table></div>"),
      );
    } else if (segment.kind === "mermaid") {
      body.push(`<pre class="mermaid">${escapeHtml(segment.code)}</pre>`);
    } else if (segment.kind === "svg") {
      body.push(`<div>${segment.code}</div>`);
    } else if (segment.kind === "html") {
      body.push(`<iframe sandbox="allow-scripts" srcdoc="${escapeHtml(segment.code)}"></iframe>`);
    } else {
      const note = isZh ? "（表格不在公开页面里）" : "(Table not included in the public page)";
      body.push(`<p class="note">${note}</p>`);
    }
  }
  const content = [
    `<!doctype html><html lang="${isZh ? "zh-CN" : "en"}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title><style>${PAGE_CSS}</style></head><body><main>`,
    ...body,
    `</main>${LINKS_SCRIPT}${segments.some((s) => s.kind === "mermaid") ? MERMAID_SCRIPT : ""}</body></html>`,
  ].join("\n");
  return { content, missingImages };
}

export async function buildPublicPage(
  draft: { title: string; content: string },
  loadImage: LocalImageLoader,
  isZh: boolean,
): Promise<PublicPageContent> {
  const artifact = extractStageArtifact(draft.content);
  if (artifact.kind === "html") return { content: `${artifact.source}\n${LINKS_SCRIPT}`, missingImages: [] };
  if (artifact.kind === "svg") return { content: buildSvgStageHtml(artifact.source), missingImages: [] };
  return publicDocument(draft.title, draft.content, loadImage, isZh);
}

export const PUBLIC_LINK_ENDS: { days: number | null; zh: string; en: string }[] = [
  { days: null, zh: "一直有效", en: "No end" },
  { days: 1, zh: "1 天", en: "1 day" },
  { days: 7, zh: "7 天", en: "7 days" },
  { days: 30, zh: "30 天", en: "30 days" },
];

const DAY_MS = 86_400_000;

/** Which of PUBLIC_LINK_ENDS a link's end was just set to; undefined when it's none of them. */
export function endOption(expiresAt: string | null, now = Date.now()): number | null | undefined {
  if (expiresAt === null) return null;
  const left = Math.ceil((Date.parse(expiresAt) - now) / DAY_MS);
  return PUBLIC_LINK_ENDS.find((o) => o.days === left)?.days;
}

/** Whether a Hub's own share links open for people elsewhere: not on localhost or a LAN. */
export function isPublicHubUrl(url: string): boolean {
  let host: string;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return false;
    host = parsed.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host.includes(".") || host.startsWith("[")) return false;
  if (/(^|\.)(localhost|local|lan|internal|home\.arpa|ts\.net)$/.test(host)) return false;
  return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host);
}
