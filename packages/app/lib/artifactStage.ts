// Helpers for Offdesk's live Artifact Stage (Claude-style Artifacts & Wireframes).
// Extracts the primary renderable artifact from a Note/Draft, injects the
// sandboxed postMessage bridge for two-way terminal feedback and runtime error
// capture, and detects Android Tauri WebView isolation requirements.

import { parseArtifactSegments } from "./artifactSegments";
import { draftDisplayTitle } from "./draftTags";
import { isTauri, isTauriMobile } from "./platform";

export type StageArtifactKind = "html" | "svg" | "mermaid" | "markdown";

export type ArtifactViewport = "desktop" | "tablet" | "mobile";

export interface StageArtifact {
  kind: StageArtifactKind;
  /** Renderable source (HTML/SVG/Mermaid code, or full Markdown content). */
  source: string;
  /** File extension without leading dot for one-click downloads. */
  ext: string;
  /** MIME type for download Blob. */
  mime: string;
}

export const ARTIFACT_VIEWPORTS: Record<
  ArtifactViewport,
  { label: string; width: number | null; shortLabel: string }
> = {
  desktop: { label: "Desktop (100%)", shortLabel: "Desktop", width: null },
  tablet: { label: "Tablet (768px)", shortLabel: "768px", width: 768 },
  mobile: { label: "Mobile (390px)", shortLabel: "390px", width: 390 },
};

const ARTIFACT_META: Record<StageArtifactKind, { ext: string; mime: string }> = {
  html: { ext: "html", mime: "text/html;charset=utf-8" },
  svg: { ext: "svg", mime: "image/svg+xml;charset=utf-8" },
  mermaid: { ext: "mmd", mime: "text/plain;charset=utf-8" },
  markdown: { ext: "md", mime: "text/markdown;charset=utf-8" },
};

/**
 * Strips hashtags, single-line headings, and whitespace to estimate how much
 * explanatory prose surrounds a fenced artifact block.
 */
function surroundingProseLength(markdownParts: string[]): number {
  let total = 0;
  for (const part of markdownParts) {
    const lines = part.split("\n");
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      // Ignore single heading lines and tag-only lines (e.g. `#artifact #wireframe`).
      if (/^#{1,6}\s+/.test(line)) continue;
      const withoutTags = line.replace(/(?:^|\s)#[a-zA-Z0-9_\-/\u4e00-\u9fff]+/g, "").trim();
      total += withoutTags.length;
    }
  }
  return total;
}

/**
 * Determines how a Note/Draft should render inside the Artifact Stage:
 * - Standalone HTML / SVG documents render directly as full-height `html` / `svg`.
 * - A Note containing a single primary fenced `html`, `svg`, or `mermaid` block
 *   (with at most a brief header/tags/intro <= 240 chars) promotes that block
 *   to full-stage preview.
 * - Multi-block reports or plain notes fall back to `markdown` (rendered with
 *   `DraftArtifactPreview`).
 */
export function extractStageArtifact(content: string): StageArtifact {
  const segments = parseArtifactSegments(content);
  const artifactSegs = segments.filter(
    (s): s is Extract<typeof s, { kind: "html" | "svg" | "mermaid" }> =>
      s.kind === "html" || s.kind === "svg" || s.kind === "mermaid",
  );

  if (artifactSegs.length === 1) {
    const primary = artifactSegs[0];
    const hasDatabase = segments.some((s) => s.kind === "database");
    const markdownTexts = segments
      .filter((s): s is Extract<typeof s, { kind: "markdown" }> => s.kind === "markdown")
      .map((s) => s.text);
    if (!hasDatabase && surroundingProseLength(markdownTexts) <= 240) {
      return {
        kind: primary.kind,
        source: primary.code,
        ...ARTIFACT_META[primary.kind],
      };
    }
  }

  return {
    kind: "markdown",
    source: content,
    ...ARTIFACT_META.markdown,
  };
}

/**
 * True when the whole document is one HTML page or SVG (`offdesk artifact push`).
 * Nobody edits these by hand, so they only ever show as a canvas.
 */
export function isCanvasDocument(content: string): boolean {
  return /^(?:<!doctype\s+html|<html[\s>]|<svg[\s>])/i.test(content.trimStart());
}

/**
 * Returns true when a Note/Draft contains at least one renderable HTML, SVG,
 * or Mermaid artifact block (used to surface "Open in Stage" triggers cleanly).
 */
export function hasStageableArtifact(content: string): boolean {
  const segments = parseArtifactSegments(content);
  return segments.some(
    (s) => s.kind === "html" || s.kind === "svg" || s.kind === "mermaid",
  );
}

/**
 * Builds the tiny inline `<script>` injected into sandboxed HTML artifacts to
 * provide:
 * 1. `window.offdesk.sendPrompt(text)` & `window.offdesk.notify(text)`
 * 2. Automatic `window.onerror`, `unhandledrejection`, and `console.error`
 *    forwarding to the host stage.
 *
 * Every posted message carries `{ __offdeskArtifact: true, instanceId, ... }`
 * so the host verifies origin/instance identity cleanly without ever granting
 * `allow-same-origin`.
 */
function buildBridgeScript(instanceId: string): string {
  const safeId = JSON.stringify(instanceId).replace(/<\/script/gi, "<\\/script");
  return `<script>(function(){
var ID=${safeId};
function post(type,payload){
  try{
    var msg={__offdeskArtifact:true,instanceId:ID,type:type};
    for(var k in payload){if(Object.prototype.hasOwnProperty.call(payload,k))msg[k]=payload[k];}
    window.parent.postMessage(msg,"*");
  }catch(_){}
}
function fmt(val){
  if(val===null)return "null";
  if(val===undefined)return "undefined";
  if(val instanceof Error)return val.stack||val.message||String(val);
  if(typeof val==="object"){try{return JSON.stringify(val);}catch(_){return String(val);}}
  return String(val);
}
window.offdesk={
  sendPrompt:function(text){post("prompt",{text:String(text==null?"":text)});},
  notify:function(text){post("notify",{text:String(text==null?"":text)});}
};
window.addEventListener("error",function(ev){
  var msg=(ev&&ev.message)||fmt(ev&&ev.error)||"Uncaught error";
  if(ev&&ev.lineno){msg+=" (line "+ev.lineno+(ev.colno?":"+ev.colno:"")+")";}
  post("error",{message:msg});
});
window.addEventListener("unhandledrejection",function(ev){
  post("error",{message:"Unhandled rejection: "+fmt(ev&&ev.reason)});
});
var origErr=console.error;
console.error=function(){
  try{
    var parts=[];
    for(var i=0;i<arguments.length;i++)parts.push(fmt(arguments[i]));
    post("error",{message:parts.join(" ")||"console.error"});
  }catch(_){}
  if(typeof origErr==="function"){return origErr.apply(console,arguments);}
};
})();</script>`;
}

/**
 * Injects the Offdesk bridge script into a full HTML document or wraps a raw
 * HTML fragment into a clean themed document with the bridge installed in
 * `<head>` before any artifact scripts run.
 */
export function injectArtifactBridge(
  html: string,
  instanceId: string,
  opts?: { bg?: string; fg?: string },
): string {
  const bridge = buildBridgeScript(instanceId);
  const trimmed = html.trim();

  // Full document with an explicit <head> tag: inject right after <head...>.
  const headMatch = /<head\b[^>]*>/i.exec(trimmed);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return `${trimmed.slice(0, idx)}${bridge}${trimmed.slice(idx)}`;
  }

  // Full document with <html> but no <head>: insert a <head> right after <html...>.
  const htmlMatch = /<html\b[^>]*>/i.exec(trimmed);
  if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length;
    return `${trimmed.slice(0, idx)}<head><meta charset="utf-8">${bridge}</head>${trimmed.slice(idx)}`;
  }

  // Doctype without <html>: inject right after doctype.
  const doctypeMatch = /^<!doctype\s+html[^>]*>/i.exec(trimmed);
  if (doctypeMatch) {
    const idx = doctypeMatch.index + doctypeMatch[0].length;
    return `${trimmed.slice(0, idx)}<html><head><meta charset="utf-8">${bridge}</head><body>${trimmed.slice(idx)}</body></html>`;
  }

  // Raw HTML fragment: wrap in a clean themed document.
  const bg = opts?.bg ?? "#ffffff";
  const fg = opts?.fg ?? "#111827";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${bridge}<style>html,body{margin:0;padding:16px;background:${bg};color:${fg};font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-sizing:border-box;min-height:100vh;}</style></head><body>${html}</body></html>`;
}

/**
 * Wraps raw SVG markup into a sandbox-safe full-height centered HTML document
 * that preserves explicit widths while preventing viewBox-only SVGs from
 * collapsing to 0x0 inside flex containers.
 */
export function buildSvgStageHtml(
  svg: string,
  opts?: { bg?: string; fg?: string },
): string {
  const bg = opts?.bg ?? "#ffffff";
  const fg = opts?.fg ?? "#111827";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 20px; background: ${bg}; color: ${fg}; display: flex; justify-content: center; align-items: center; min-height: 100vh; box-sizing: border-box; }
svg { max-width: 100%; max-height: calc(100vh - 40px); height: auto; display: block; }
svg:not([width]) { width: 100%; }
</style></head><body>${svg}</body></html>`;
}

/**
 * Android Tauri WebView shares the Tauri IPC bridge with inline `allow-scripts`
 * iframes (see docs/html-file-previews.md). When true, inline HTML `allow-scripts`
 * iframes must NOT be mounted; show an isolated fallback card instead.
 */
export function isAndroidTauri(): boolean {
  return (
    isTauri() &&
    isTauriMobile() &&
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent)
  );
}

/**
 * Formats user feedback or runtime errors sent from the Artifact Stage back to
 * the live terminal so the agent knows exactly which artifact is referenced.
 */
export function formatArtifactFeedback(
  draft: { id: string; title: string; content: string },
  message: string,
): string {
  const label = draftDisplayTitle(draft) || "Untitled";
  const shortId = draft.id.slice(0, 8);
  return `[Artifact: ${label} (${shortId})] ${message.trim()}`;
}

export interface ArtifactBridgeEvent {
  type: "prompt" | "notify" | "error";
  text?: string;
  message?: string;
}

/**
 * Validates and extracts a typed bridge event from a `window` `message` event.
 * Rejects any message that doesn't carry the matching `instanceId`.
 */
export function parseArtifactBridgeMessage(
  data: unknown,
  expectedInstanceId: string,
): ArtifactBridgeEvent | null {
  if (!data || typeof data !== "object") return null;
  const rec = data as Record<string, unknown>;
  if (rec.__offdeskArtifact !== true) return null;
  if (rec.instanceId !== expectedInstanceId) return null;
  if (rec.type === "prompt" && typeof rec.text === "string") {
    return { type: "prompt", text: rec.text };
  }
  if (rec.type === "notify" && typeof rec.text === "string") {
    return { type: "notify", text: rec.text };
  }
  if (rec.type === "error" && typeof rec.message === "string") {
    return { type: "error", message: rec.message };
  }
  return null;
}
