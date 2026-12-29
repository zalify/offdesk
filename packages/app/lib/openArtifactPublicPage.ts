// What an Open Artifact becomes when it is shared to the web: one HTML page that stands on
// its own, kept on Offdesk Cloud (see publicPage.ts for drafts).
//
// A page artifact is `project/index.html` with its uploads at `/_blob/<id>`, which only the
// Hub answers. The uploads are put into the page. The other types are shown by an editor and
// have no page of their own yet.
import {
  readOpenArtifactBlob,
  readOpenArtifactFileText,
  type OpenArtifactType,
} from "./openArtifactsApi";
import type { PublicPageContent } from "./publicPage";
import { replaceAssets, toDataUrl } from "./slideDeck";

/** Whether this type can be shared as a page on Offdesk Cloud. */
export const sharesAsPublicPage = (type: OpenArtifactType | string | undefined): boolean => type === "page";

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

/** Reads a page artifact from the Hub and builds its public page. */
export async function loadPublicArtifactPage(artifactId: string): Promise<PublicPageContent> {
  const file = await readOpenArtifactFileText(artifactId, "project/index.html");
  if (!file || !file.text.trim()) throw new Error("empty");
  return buildPublicArtifactPage(file.text, async (blobId) => {
    const blob = await readOpenArtifactBlob(artifactId, blobId);
    return blob ? toDataUrl(blob.bytes, blob.mime) : null;
  });
}
