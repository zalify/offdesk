// How a page made by an agent (artifact, canvas board, HTML file) gets into an <iframe>.
//
// Normally that is `srcDoc` (or the board's own address). The paired iOS app can't do
// either: its shell only lets the WebView load the app's own origin (mobile_shell.rs,
// EncryptedNavigationGuard), and on iOS that check also sees every frame, so
// `about:srcdoc` and remote addresses are cancelled and the frame stays white. There the
// frame loads a bundled empty page (public/artifact-frame.html) and the HTML is posted
// into it.
//
// That page has the app's own address, so Tauri takes a call from it for a local one. What
// keeps an artifact away from the app is the sandbox: without `allow-same-origin` it can't
// read the app's page, where the key every command call needs is. Never add it.

import { isTauriIos } from "./platform";

export const ARTIFACT_FRAME_URL = "/artifact-frame.html";
export const ARTIFACT_FRAME_READY = "offdesk-artifact-frame:ready";
export const ARTIFACT_FRAME_HTML = "offdesk-artifact-frame:html";

/** True where frames can only load the app's own pages: the iOS app on its bundled UI. */
export function usesArtifactFrameHost(): boolean {
  return isTauriIos() && window.location.protocol === "tauri:";
}

const tokensOf = (sandbox: string) => sandbox.split(/\s+/).filter(Boolean);

/** Inline HTML never shares the app's origin, whatever the caller asked for. */
export function inlineSandbox(sandbox: string): string {
  return tokensOf(sandbox)
    .filter((token) => token !== "allow-same-origin")
    .join(" ");
}

/** The bundled page needs scripts to write the HTML; `withoutScripts` holds the artifact's back. */
export function hostedSandbox(sandbox: string): string {
  const tokens = tokensOf(inlineSandbox(sandbox));
  return (tokens.includes("allow-scripts") ? tokens : ["allow-scripts", ...tokens]).join(" ");
}

export function allowsScripts(sandbox: string): boolean {
  return tokensOf(sandbox).includes("allow-scripts");
}

/** On Android a frame's scripts get Tauri's bridge and its key, so none may run there. */
export function sandboxWithoutScripts(sandbox: string): string {
  return tokensOf(sandbox)
    .filter((token) => token !== "allow-scripts")
    .join(" ");
}

/** Whether a page may look unfinished with its scripts off. */
export function hasScripts(html: string): boolean {
  return /<script\b|<[a-z][^>]*\son[a-z]+\s*=\s*["']/i.test(html);
}

/** The page with its scripts off, for frames whose own sandbox would have blocked them. */
export function withoutScripts(html: string): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'">`;
  // First thing after the doctype (which keeps standards mode), so no script comes before it
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  return `${doctype}${policy}${html.slice(doctype.length)}`;
}

export function isArtifactFrameReady(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { type?: unknown }).type === ARTIFACT_FRAME_READY
  );
}
