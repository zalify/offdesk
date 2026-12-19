// Where Offdesk Cloud and the Offdesk website live. Nothing else in the app names a
// domain: a private deployment sets these at build time (VITE_OFFDESK_CLOUD_URL,
// VITE_OFFDESK_SITE_URL) or injects them into the page (window.__OFFDESK_RUNTIME__),
// and a signed-in app uses the address it signed in to.

const OFFDESK_CLOUD_URL = "https://app.offdesk.so";
const OFFDESK_SITE_URL = "https://offdesk.so";

type Env = Record<string, string | undefined>;

function cleanOrigin(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return url.protocol === "http:" || url.protocol === "https:"
      ? `${url.origin}${url.pathname}`.replace(/\/+$/, "")
      : null;
  } catch {
    return null;
  }
}

/** Reads the build's env and the page's injected runtime; pure for tests. */
export function resolveCloudEndpoints(input: {
  env?: Env;
  runtime?: { cloudUrl?: string; siteUrl?: string } | null;
}): { cloudUrl: string; siteUrl: string } {
  return {
    cloudUrl:
      cleanOrigin(input.runtime?.cloudUrl) ??
      cleanOrigin(input.env?.VITE_OFFDESK_CLOUD_URL) ??
      OFFDESK_CLOUD_URL,
    siteUrl:
      cleanOrigin(input.runtime?.siteUrl) ??
      cleanOrigin(input.env?.VITE_OFFDESK_SITE_URL) ??
      OFFDESK_SITE_URL,
  };
}

const endpoints = resolveCloudEndpoints({
  env: (import.meta as { env?: Env }).env,
  runtime:
    typeof window !== "undefined"
      ? (window as { __OFFDESK_RUNTIME__?: { cloudUrl?: string; siteUrl?: string } })
          .__OFFDESK_RUNTIME__
      : null,
});

/** The Cloud this build talks to unless the person signs in somewhere else. */
export const DEFAULT_CLOUD_URL = endpoints.cloudUrl;
/** The website: home, privacy, terms. */
export const OFFDESK_SITE = endpoints.siteUrl;

/** Whether this build uses Offdesk's own Cloud (so old offdesk.so addresses mean it). */
export const USES_OFFDESK_CLOUD = DEFAULT_CLOUD_URL === OFFDESK_CLOUD_URL;

/**
 * The host to show in front of an org or Space path (`app.offdesk.so/zalify/…`): the
 * Cloud the page talks to (on the website that is the page's own origin), else this
 * build's Cloud.
 */
export function cloudHostLabel(apiOrigin?: string | null): string {
  for (const raw of [apiOrigin, DEFAULT_CLOUD_URL]) {
    const origin = cleanOrigin(raw);
    if (origin) return new URL(origin).host;
  }
  return new URL(OFFDESK_CLOUD_URL).host;
}
