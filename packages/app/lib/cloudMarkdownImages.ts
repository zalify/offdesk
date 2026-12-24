// Images uploaded to Offdesk Cloud and shown in a task's text are written
// `![title](/api/attachments/<id>)`. Cloud's own website loads that address with its session
// cookie; here it would point at the app itself, and Cloud wants the app's token, which an
// `<img>` can't send. So the app downloads each one and puts its copy (a blob URL) in place.

/** An image's copy: its blob URL, "failed", or undefined while it downloads. */
export type CloudImageCopy = string | "failed" | undefined;

const IMG_TAG_RE = /<img\b[^>]*>/gi;
const ATTACHMENT_PATH_RE = /^\/api\/attachments\/([0-9A-Za-z_-]{1,64})(?:[?#].*)?$/;

function rawAttr(tag: string, name: string): string {
  return new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1] ?? "";
}

/**
 * The attachment an image address names, or null. A full address counts only on the Cloud
 * the app is signed in to: any other site's image is left alone and never gets the token.
 */
export function cloudAttachmentIdFromSrc(src: string, baseUrl: string): string | null {
  let path = src.trim();
  const base = baseUrl.replace(/\/+$/, "");
  if (base && path.startsWith(`${base}/`)) path = path.slice(base.length);
  return ATTACHMENT_PATH_RE.exec(path)?.[1] ?? null;
}

/** The Cloud attachments shown as images in rendered Markdown, each once, in order. */
export function cloudImageIdsInHtml(html: string, baseUrl: string): string[] {
  if (!html.includes("/api/attachments/")) return [];
  const ids = new Set<string>();
  for (const [tag] of html.matchAll(IMG_TAG_RE)) {
    const id = cloudAttachmentIdFromSrc(rawAttr(tag, "src"), baseUrl);
    if (id) ids.add(id);
  }
  return [...ids];
}

/**
 * Put the downloaded copies in place of Cloud images. One still downloading, or that can't
 * be loaded, is a labelled box instead of the browser's broken-image icon.
 * `html` is already sanitized, so its attribute values are escaped and reused as they are.
 */
export function placeCloudImages(
  html: string,
  baseUrl: string,
  copyOf: (id: string) => CloudImageCopy,
  isZh: boolean,
): string {
  if (!html.includes("/api/attachments/")) return html;
  return html.replace(IMG_TAG_RE, (tag) => {
    const id = cloudAttachmentIdFromSrc(rawAttr(tag, "src"), baseUrl);
    if (!id) return tag;
    const alt = rawAttr(tag, "alt").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const copy = copyOf(id);
    if (copy && copy !== "failed") {
      return `<img src="${copy}" alt="${alt}" data-cloud-image="${id}">`;
    }
    const state = copy === "failed"
      ? (isZh ? "图片加载失败" : "Image couldn't be loaded")
      : (isZh ? "图片加载中…" : "Loading image…");
    const label = alt ? `${alt} · ${state}` : state;
    return `<span class="odk-cloud-image-state" role="img" aria-label="${label}">${label}</span>`;
  });
}
