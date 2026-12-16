export interface CloudCanvasEmbedRef {
  id: string;
  title: string;
}

const CLOUD_CANVAS_EMBED_RE =
  /!\[([^\]]*)\]\(\s*(?:https?:\/\/[^/\s]+)?\/api\/canvases\/([0-9a-zA-Z_-]{8,})\s*\)/g;

/**
 * Extract Offdesk Cloud interactive canvas embeds (`![Title](/api/canvases/<id>)`)
 * referenced in a Markdown document.
 */
export function extractCloudCanvasRefsFromMarkdown(
  source: string,
): CloudCanvasEmbedRef[] {
  if (!source) return [];
  const seen = new Set<string>();
  const refs: CloudCanvasEmbedRef[] = [];
  for (const match of source.matchAll(CLOUD_CANVAS_EMBED_RE)) {
    const title = (match[1] ?? "").trim();
    const id = (match[2] ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    refs.push({ id, title: title || "Wireframe Canvas" });
  }
  return refs;
}

/**
 * Remove `![Title](/api/canvases/<id>)` embeds from Markdown before HTML
 * rendering so they don't render as broken `<img>` icons; the caller renders
 * interactive Cloud canvas preview cards instead.
 */
export function stripCloudCanvasEmbedsFromMarkdown(source: string): string {
  if (!source) return source;
  return source
    .replace(
      /^[ \t]*!\[[^\]]*\]\(\s*(?:https?:\/\/[^/\s]+)?\/api\/canvases\/[0-9a-zA-Z_-]{8,}\s*\)[ \t]*$/gm,
      "",
    )
    .replace(CLOUD_CANVAS_EMBED_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface WireframeArtboard {
  id: string;
  label: string;
  dimensions?: string;
  width?: number;
  height?: number;
  viewport?: "desktop" | "mobile";
  srcDoc: string;
  kind: "html" | "svg";
}

function wrapHtmlFragment(body: string): string {
  const trimmed = body.trim();
  if (/<!doctype\s+html|<html[\s>]/i.test(trimmed)) {
    return trimmed;
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #ffffff; color: #18181b; }
</style>
</head>
<body>
${trimmed}
</body>
</html>`;
}

function wrapSvgDocument(svg: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  html, body { margin: 0; padding: 16px; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #ffffff; box-sizing: border-box; }
  svg { max-width: 100%; height: auto; display: block; }
</style>
</head>
<body>
${svg.trim()}
</body>
</html>`;
}

function parseMetaFromInfoOrComment(
  info: string,
  code: string,
): { label?: string; width?: number; height?: number } {
  let label: string | undefined;
  let width: number | undefined;
  let height: number | undefined;

  const titleMatch =
    /title\s*=\s*"([^"]+)"/i.exec(info) ??
    /title\s*=\s*'([^']+)'/i.exec(info) ??
    /<title>([^<]+)<\/title>/i.exec(code) ??
    /<!--\s*artboard:\s*([^-\n]+?)(?:\s+(\d{3,4})\s*[x×]\s*(\d{3,4}))?\s*-->/i.exec(
      code,
    );
  if (titleMatch?.[1]) {
    label = titleMatch[1].trim();
  }

  const sizeMatch =
    /(?:size|viewport)\s*=\s*"?(\d{3,4})\s*[x×]\s*(\d{3,4})"?/i.exec(info) ??
    /<!--\s*artboard:[^-\n]*?(\d{3,4})\s*[x×]\s*(\d{3,4})\s*-->/i.exec(code);
  if (sizeMatch) {
    width = Number.parseInt(sizeMatch[1], 10);
    height = Number.parseInt(sizeMatch[2], 10);
  }

  return { label, width, height };
}

/**
 * Extract real HTML / SVG / Claude-Artifact wireframe artboards from a Markdown
 * document or raw HTML/SVG string so `LiveCanvasStage` renders them in a
 * sandboxed iframe.
 */
export function extractWireframeArtboardsFromMarkdown(
  source: string,
  fallbackTitle = "Wireframe",
): WireframeArtboard[] {
  const trimmed = source.trim();
  if (!trimmed) return [];

  // 1. Direct full HTML document
  if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) {
    const meta = parseMetaFromInfoOrComment("", trimmed);
    const viewport =
      meta.width && meta.width <= 500 ? "mobile" : ("desktop" as const);
    return [
      {
        id: "artboard-1",
        label: meta.label || fallbackTitle,
        width: meta.width,
        height: meta.height,
        dimensions:
          meta.width && meta.height
            ? `${meta.width} × ${meta.height}`
            : undefined,
        viewport,
        srcDoc: trimmed,
        kind: "html",
      },
    ];
  }

  // 2. Direct raw SVG document
  if (/^<svg[\s>][\s\S]*<\/svg>$/i.test(trimmed)) {
    return [
      {
        id: "artboard-1",
        label: fallbackTitle,
        viewport: "desktop",
        srcDoc: wrapSvgDocument(trimmed),
        kind: "svg",
      },
    ];
  }

  // 3. Fenced HTML / SVG / Artifact blocks inside Markdown
  const artboards: WireframeArtboard[] = [];
  const fenceRe = /```(html|htm|svg|artifact)([^\n]*)\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = fenceRe.exec(source)) !== null) {
    const lang = match[1].toLowerCase();
    const info = (match[2] ?? "").trim();
    const code = (match[3] ?? "").trim();
    if (!code) continue;

    index += 1;
    const isSvg = lang === "svg" || /^<svg[\s>]/i.test(code);
    const meta = parseMetaFromInfoOrComment(info, code);
    const viewport =
      meta.width && meta.width <= 500 ? "mobile" : ("desktop" as const);

    artboards.push({
      id: `artboard-${index}`,
      label:
        meta.label ||
        (index === 1 ? fallbackTitle : `${fallbackTitle} #${index}`),
      width: meta.width,
      height: meta.height,
      dimensions:
        meta.width && meta.height
          ? `${meta.width} × ${meta.height}`
          : undefined,
      viewport,
      srcDoc: isSvg ? wrapSvgDocument(code) : wrapHtmlFragment(code),
      kind: isSvg ? "svg" : "html",
    });
  }

  return artboards;
}
