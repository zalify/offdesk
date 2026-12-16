// Centralized external URL opener for Offdesk.
// Always opens http:, https:, and mailto: links in the user's real external
// system browser (via @tauri-apps/plugin-opener on Tauri Desktop/Mobile, or
// window.open(..., "_blank", "noopener,noreferrer") on Web) — never in an
// in-app / built-in browser or by navigating the Tauri WebView.

import { isTauri } from "./platform";
import {
  createExternalUrlOpener,
  type ExternalUrlOpenOutcome,
} from "./terminalLinks";

export function isExternalNavigableUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function invokeTauri(
  cmd: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("window unavailable"));
  }
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: <T = unknown>(
          cmd: string,
          args?: Record<string, unknown>,
        ) => Promise<T>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (!internals?.invoke) {
    return Promise.reject(new Error("__TAURI_INTERNALS__ not available"));
  }
  return internals.invoke(cmd, args);
}

async function openViaTauriOpener(url: string): Promise<unknown> {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    return await openUrl(url);
  } catch {
    return invokeTauri("plugin:opener|open_url", { url });
  }
}

export function createAppExternalUrlOpener(options?: {
  onOutcome?: (outcome: ExternalUrlOpenOutcome) => void;
  isTauriFn?: () => boolean;
  tauriOpenUrl?: (url: string) => Promise<unknown>;
  tauriShellOpen?: (url: string) => Promise<unknown>;
  windowOpen?: (url: string) => void;
  canTrustWindowOpen?: () => boolean;
  dedupeMs?: number;
  now?: () => number;
}): (url: string) => void {
  const isTauriFn = options?.isTauriFn ?? isTauri;
  const tauriOpenUrl = options?.tauriOpenUrl ?? openViaTauriOpener;
  const tauriShellOpen =
    options?.tauriShellOpen ??
    ((url: string) => invokeTauri("plugin:shell|open", { path: url }));
  const windowOpen =
    options?.windowOpen ??
    ((url: string) => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  const canTrustWindowOpen =
    options?.canTrustWindowOpen ??
    (() =>
      typeof navigator === "undefined" || !/\bwv\b/.test(navigator.userAgent));
  const dedupeMs = options?.dedupeMs ?? 600;
  const nowFn = options?.now ?? Date.now;

  // createExternalUrlOpener guards http:/https: — handle mailto: directly too.
  const openHttpUrl = createExternalUrlOpener({
    isTauri: isTauriFn,
    tauriOpenUrl,
    tauriShellOpen,
    windowOpen,
    canTrustWindowOpen,
    onOutcome: options?.onOutcome,
  });

  let lastOpen: { url: string; at: number } | null = null;

  return (rawUrl: string) => {
    const url = rawUrl.trim();
    if (!isExternalNavigableUrl(url)) return;

    if (dedupeMs > 0) {
      const now = nowFn();
      if (lastOpen && lastOpen.url === url && now - lastOpen.at < dedupeMs) {
        return;
      }
      lastOpen = { url, at: now };
    }

    if (url.toLowerCase().startsWith("mailto:")) {
      if (isTauriFn()) {
        void tauriOpenUrl(url)
          .then(() => {
            options?.onOutcome?.({ url, channel: "opener", errors: [] });
          })
          .catch(() =>
            tauriShellOpen(url)
              .then(() => {
                options?.onOutcome?.({ url, channel: "shell", errors: [] });
              })
              .catch(() => {
                try {
                  windowOpen(url);
                } catch {
                  // ignore
                }
                options?.onOutcome?.({
                  url,
                  channel: null,
                  errors: ["mailto opener failed"],
                });
              }),
          );
        return;
      }
      try {
        windowOpen(url);
        options?.onOutcome?.({ url, channel: "window", errors: [] });
      } catch {
        options?.onOutcome?.({
          url,
          channel: null,
          errors: ["window.open failed"],
        });
      }
      return;
    }

    openHttpUrl(url);
  };
}

const defaultOpener = createAppExternalUrlOpener();

/**
 * Opens an external `http:`, `https:`, or `mailto:` URL in the user's real
 * system browser (via `@tauri-apps/plugin-opener` on Tauri, or `window.open`
 * with `noopener,noreferrer` on Web).
 */
export function openExternalUrl(url: string): void {
  defaultOpener(url);
}

/**
 * Opens an external URL in the user's real system browser on Tauri and rejects
 * if both `@tauri-apps/plugin-opener` and the legacy `plugin:shell|open`
 * fallback fail (so callers like OAuth login can clean up listeners).
 */
export async function openExternalUrlAsync(rawUrl: string): Promise<void> {
  const url = rawUrl.trim();
  if (!isExternalNavigableUrl(url)) {
    throw new Error(`Refusing to open non-external URL: ${rawUrl}`);
  }
  try {
    await openViaTauriOpener(url);
  } catch (openerErr) {
    try {
      await invokeTauri("plugin:shell|open", { path: url });
    } catch {
      throw openerErr instanceof Error ? openerErr : new Error(String(openerErr));
    }
  }
}
