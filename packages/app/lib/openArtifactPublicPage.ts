// What an Open Artifact becomes when it is shared to the web: one HTML page that stands on
// its own, kept on Offdesk Cloud (see publicPage.ts for drafts).
//
// A page artifact is `project/index.html` with its uploads at `/_blob/<id>`, which only the
// Hub answers. The uploads are put into the page. A deck becomes a page with its slides one
// under the other, the way the app shows it. The other types are shown by an editor and have
// no page of their own yet.
import {
  readOpenArtifactBlob,
  readOpenArtifactFileText,
  type OpenArtifactType,
} from "./openArtifactsApi";
import type { PublicPageContent } from "./publicPage";
import { listDeckFiles, loadSlideDeck, replaceAssets, toDataUrl, type DeckSlide } from "./slideDeck";

/** Whether this type can be shared as a page on Offdesk Cloud. */
export const sharesAsPublicPage = (type: OpenArtifactType | string | undefined): boolean =>
  type === "page" || type === "slides";

const BLOB_RE = /(?:^|\/)_blob\/([A-Za-z0-9_-]+)$/;

// Buttons of a page call `window.offdesk.sendPrompt(...)` to answer its agent. Nobody is
// there for a visitor, so the calls do nothing instead of failing.
const VISITOR_STUB =
  "<script>window.offdesk=window.offdesk||{sendPrompt:function(){},notify:function(){}};</script>";

function withVisitorStub(html: string): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + VISITOR_STUB + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? doctype[0] + VISITOR_STUB + html.slice(doctype[0].length) : VISITOR_STUB + html;
}

/** A blob of the artifact as a `data:` URL, or null when it can't be read. */
export type ArtifactBlobLoader = (blobId: string) => Promise<string | null>;

/** The page with its uploads inside it. */
export async function buildPublicArtifactPage(
  html: string,
  loadBlob: ArtifactBlobLoader,
): Promise<PublicPageContent> {
  const missing = new Set<string>();
  const content = await replaceAssets(html, async (ref) => {
    const blobId = BLOB_RE.exec(ref.split(/[?#]/)[0])?.[1];
    if (!blobId) return null;
    const dataUrl = await loadBlob(blobId).catch(() => null);
    if (!dataUrl) missing.add(blobId);
    return dataUrl;
  });
  return { content: withVisitorStub(content), missingImages: [...missing] };
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DECK_CSS = `
html,body{margin:0;background:#f3f4f6}
main{box-sizing:border-box;max-width:1120px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:16px}
.slide{position:relative;width:100%;overflow:hidden;background:#fff;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.14)}
.slide iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0;pointer-events:none}`;

// Each slide is drawn at its own size and scaled to the width there is
const DECK_SCRIPT =
  '<script>(function(){function fit(){document.querySelectorAll(".slide").forEach(function(s){var f=s.firstElementChild;f.style.transform="scale("+s.clientWidth/f.width+")"})}fit();window.addEventListener("resize",fit);if(window.ResizeObserver)new ResizeObserver(fit).observe(document.querySelector("main"))})()</script>';

/**
 * A deck as one page: its slides one under the other, each in a frame of its own so their
 * styles stay apart. As in the app, a slide's scripts don't run.
 */
export function buildPublicDeckPage(title: string, slides: readonly DeckSlide[], isZh: boolean): string {
  const frames = slides.map(
    (slide, i) =>
      `<div class="slide" style="aspect-ratio:${slide.width}/${slide.height}"><iframe sandbox="" tabindex="-1" title="${escapeHtml(
        isZh ? `第 ${i + 1} 页` : `Slide ${i + 1}`,
      )}" width="${slide.width}" height="${slide.height}" srcdoc="${escapeHtml(slide.html)}"></iframe></div>`,
  );
  return [
    `<!doctype html><html lang="${isZh ? "zh-CN" : "en"}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title><style>${DECK_CSS}</style></head><body><main>`,
    ...frames,
    `</main>${DECK_SCRIPT}</body></html>`,
  ].join("\n");
}

/** Reads a deck from the Hub and builds its public page. */
async function loadPublicDeckPage(artifactId: string, title: string, isZh: boolean): Promise<PublicPageContent> {
  const { slides } = await loadSlideDeck(artifactId, await listDeckFiles(artifactId));
  if (slides.length === 0) throw new Error("empty");
  return { content: buildPublicDeckPage(title, slides, isZh), missingImages: [] };
}

/** Reads a page or a deck from the Hub and builds its public page. */
export async function loadPublicArtifactPage(
  artifact: { id: string; artifact_type: OpenArtifactType | string; title: string },
  isZh: boolean,
): Promise<PublicPageContent> {
  if (artifact.artifact_type === "slides") return loadPublicDeckPage(artifact.id, artifact.title, isZh);
  const artifactId = artifact.id;
  const file = await readOpenArtifactFileText(artifactId, "project/index.html");
  if (!file || !file.text.trim()) throw new Error("empty");
  return buildPublicArtifactPage(file.text, async (blobId) => {
    const blob = await readOpenArtifactBlob(artifactId, blobId);
    return blob ? toDataUrl(blob.bytes, blob.mime) : null;
  });
}
