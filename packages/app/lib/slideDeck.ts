// Reading a slides artifact and turning each slide into a page the app can show by itself.
//
// Agents write slides two ways: one `<section>` per file (what the Open Artifacts editor
// takes) or a whole HTML page. Both are plain HTML, so the app shows and exports either one
// without the editor, which the Hub installed on a computer doesn't carry.

import { readArtifactFile, readArtifactFileText } from "./openArtifactFileCache";
import {
  listOpenArtifactFiles,
  readOpenArtifactBlob,
  type OpenArtifactFileEntry,
} from "./openArtifactsApi";

export interface DeckSlide {
  id: string;
  /** A whole HTML page, with the deck's own styles and pictures inside it. */
  html: string;
  width: number;
  height: number;
}

export interface SlideDeck {
  slides: DeckSlide[];
}

const SLIDE_LONG = 1920;
const RATIOS: Record<string, [number, number]> = { a4: [297, 210], letter: [11, 8.5] };

/** The deck's own size (deck.json `size`), on the 1920×1080 canvas slides are written for. */
export function deckSize(size: unknown): { width: number; height: number } {
  if (typeof size === "string") {
    const pair = RATIOS[size.toLowerCase()] ?? size.split(":").map(Number);
    const [w, h] = pair;
    if (pair.length === 2 && w > 0 && h > 0 && Number.isFinite(w / h)) {
      return w >= h
        ? { width: SLIDE_LONG, height: Math.round((SLIDE_LONG * h) / w) }
        : { width: 1080, height: Math.round((1080 * h) / w) };
    }
  }
  return { width: 1920, height: 1080 };
}

/** The size a whole-page slide gives itself in its styles, else 1280×720. */
export function pageSize(html: string): { width: number; height: number } {
  for (const selector of ["\\.slide", "section", "body", "html"]) {
    const rules = html.matchAll(new RegExp(`(?:^|[},;>\\s])${selector}\\s*(?:,[^{}]*)?\\{([^{}]*)\\}`, "gi"));
    for (const [, body] of rules) {
      const width = Number(/(?:^|[;\s])width\s*:\s*(\d{3,4})px/i.exec(body)?.[1]);
      const height = Number(/(?:^|[;\s])height\s*:\s*(\d{3,4})px/i.exec(body)?.[1]);
      if (width && height) return { width, height };
    }
  }
  return { width: 1280, height: 720 };
}

/** What the slides editor gives a `<section>` before the deck's own rules. */
const sectionBase = (width: number, height: number) => `
html,body{margin:0;padding:0;background:#fff}
:where(body>section){position:relative;display:block;width:${width}px;height:${height}px;overflow:hidden;box-sizing:border-box;font-family:system-ui,-apple-system,'Helvetica Neue',Arial,sans-serif;font-size:32px;line-height:1.2;color:#000;background:#fff;-webkit-font-smoothing:antialiased}
:where(body>section *){box-sizing:border-box}
:where(body>section) :where(h1,h2,h3,p,ul,ol){margin:0;overflow-wrap:break-word}
:where(body>section) :where(h1){font-size:96px;font-weight:600;line-height:1.1}
:where(body>section) :where(h2){font-size:64px;font-weight:600}
:where(body>section) :where(h3){font-size:44px;font-weight:600}
:where(body>section) :where(ul,ol){padding-inline-start:1.25em}
:where(body>section) :where(a){color:inherit}
body>section>aside{display:none}`;

const inStyle = (css: string) => `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;

export function isWholePage(html: string): boolean {
  return /<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(html);
}

/** `../deck.css` seen from `project/slides/s1.html` → `project/deck.css`; null outside the artifact. */
export function resolveDeckPath(from: string, ref: string): string | null {
  const clean = ref.trim().split(/[?#]/)[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("//")) return null;
  const parts = clean.startsWith("/") || clean.startsWith("project/") ? [] : from.split("/").slice(0, -1);
  for (const part of clean.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      try {
        parts.push(decodeURIComponent(part));
      } catch {
        parts.push(part);
      }
    }
  }
  return parts.join("/") || null;
}

/** One slide file as a page of its own. `styles` are the artifact's stylesheets by path. */
export function composeSlide(
  source: string,
  opts: { path: string; styles: ReadonlyMap<string, string>; shared: string[]; size: { width: number; height: number } },
): Omit<DeckSlide, "id"> {
  if (isWholePage(source)) {
    const html = source.replace(/<link\b[^>]*>/gi, (tag) => {
      if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      const path = href ? resolveDeckPath(opts.path, href[1] ?? href[2] ?? "") : null;
      const css = path ? opts.styles.get(path) : undefined;
      return css === undefined ? tag : inStyle(css);
    });
    return { html, ...pageSize(html) };
  }
  const css = opts.shared.map((path) => opts.styles.get(path) ?? "").join("\n");
  const { width, height } = opts.size;
  return {
    html: `<!doctype html><html><head><meta charset="utf-8">${inStyle(sectionBase(width, height))}${inStyle(css)}</head><body>${source}</body></html>`,
    width,
    height,
  };
}

const ASSET_REF_RE =
  /(<(?:img|image|source|video)\b[^>]*?\s(?:src|href|xlink:href|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)')|url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi;

/** Replace the pictures and fonts a page refers to with what `load` gives for each address. */
export async function replaceAssets(
  html: string,
  load: (ref: string) => Promise<string | null>,
): Promise<string> {
  const refs = new Set<string>();
  const refOf = (groups: (string | undefined)[]) => groups.find((g) => g !== undefined) ?? "";
  for (const m of html.matchAll(ASSET_REF_RE)) {
    const ref = refOf(m.slice(2, 7));
    if (ref && !/^(?:data:|blob:|about:|#)/i.test(ref)) refs.add(ref);
  }
  const loaded = new Map<string, string>();
  await Promise.all(
    [...refs].map(async (ref) => {
      const value = await load(ref.replace(/&amp;/g, "&")).catch(() => null);
      if (value) loaded.set(ref, value);
    }),
  );
  if (loaded.size === 0) return html;
  return html.replace(ASSET_REF_RE, (whole: string, attr: string | undefined, ...groups: unknown[]) => {
    const value = loaded.get(refOf(groups.slice(0, 5) as (string | undefined)[]));
    if (!value) return whole;
    return attr ? `${attr}"${value}"` : `url(${value})`;
  });
}

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  avif: "image/avif", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf",
};

export function toDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${mime.split(";")[0].trim()};base64,${btoa(binary)}`;
}

/** The files that make up a deck. Its key changes whenever one of them does. */
export async function listDeckFiles(id: string): Promise<OpenArtifactFileEntry[]> {
  return (await listOpenArtifactFiles(id)).filter((f) => f.path.startsWith("project/"));
}

export function deckFilesKey(files: readonly OpenArtifactFileEntry[]): string {
  return files.map((f) => `${f.path}:${f.hash}`).sort().join("|");
}

export function slideOrder(order: unknown, paths: readonly string[]): string[] {
  const ids = paths
    .map((p) => /^project\/slides\/([^/]+)\.html$/.exec(p)?.[1])
    .filter((slideId): slideId is string => Boolean(slideId))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const listed = Array.isArray(order) ? order.filter((o): o is string => ids.includes(o as string)) : [];
  return listed.length > 0 ? [...new Set(listed)] : ids;
}

export async function loadSlideDeck(id: string, files: readonly OpenArtifactFileEntry[]): Promise<SlideDeck> {
  const paths = files.map((f) => f.path);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const text = async (path: string) => {
    const file = byPath.get(path);
    return file ? readArtifactFileText(id, file) : "";
  };
  let index: { order?: unknown; size?: unknown; format?: { shared?: unknown } } = {};
  if (paths.includes("project/deck.json")) {
    try {
      index = JSON.parse(await text("project/deck.json")) ?? {};
    } catch {
      // Half-written by an agent: the slides themselves still show, in file order
    }
  }
  const styles = new Map(
    await Promise.all(
      paths.filter((p) => p.endsWith(".css")).map(async (p) => [p, await text(p)] as const),
    ),
  );
  const listed = index.format?.shared;
  const shared = Array.isArray(listed) ? listed.filter((p): p is string => typeof p === "string") : ["project/deck.css"];
  const size = deckSize(index.size);

  const assets = new Map<string, Promise<string | null>>();
  const loadAsset = (path: string) => {
    let asset = assets.get(path);
    if (!asset) {
      asset = (async () => {
        const blobId = /(?:^|\/)_blob\/([A-Za-z0-9_-]+)$/.exec(path)?.[1];
        if (blobId) {
          const blob = await readOpenArtifactBlob(id, blobId);
          return blob ? toDataUrl(blob.bytes, blob.mime) : null;
        }
        const entry = byPath.get(path);
        if (!entry) return null;
        const bytes = await readArtifactFile(id, entry);
        const mime = MIME[path.split(".").pop()?.toLowerCase() ?? ""];
        return bytes && mime ? toDataUrl(bytes, mime) : null;
      })();
      assets.set(path, asset);
    }
    return asset;
  };

  const slides = await Promise.all(
    slideOrder(index.order, paths).map(async (slideId): Promise<DeckSlide> => {
      const path = `project/slides/${slideId}.html`;
      const slide = composeSlide(await text(path), { path, styles, shared, size });
      const html = await replaceAssets(slide.html, async (ref) => {
        const target = resolveDeckPath(path, ref) ?? resolveDeckPath("project/deck.css", ref);
        return target ? loadAsset(target) : null;
      });
      return { ...slide, id: slideId, html };
    }),
  );
  return { slides };
}
