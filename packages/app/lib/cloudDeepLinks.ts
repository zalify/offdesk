import type React from "react";
import { DEFAULT_CLOUD_URL } from "./cloudEndpoints";
import { matchCloudWebRoute, type CloudWebRoute } from "./cloudWebRouter";
import { isExternalNavigableUrl, openExternalUrl } from "./openExternalUrl";

const DEFAULT_CLOUD_HOSTS = new Set([
  "offdesk.so",
  "www.offdesk.so",
  "app.offdesk.so",
  // A private deployment's Cloud (VITE_OFFDESK_CLOUD_URL / __OFFDESK_RUNTIME__.cloudUrl)
  new URL(DEFAULT_CLOUD_URL).hostname.toLowerCase(),
]);

export type CloudDeepLinkTarget =
  | {
      kind: "cloud-page";
      ref: string;
      org: string | null;
      internalPath: string;
      href: string;
    }
  | {
      kind: "cloud-route";
      route: CloudWebRoute;
      internalPath: string;
      href: string;
    };

function normalizeHost(raw: string): string {
  return raw.trim().toLowerCase().replace(/^www\./, "");
}

function isAllowedCloudOrigin(
  url: URL,
  cloudBaseUrl?: string | null,
): boolean {
  const host = url.hostname.toLowerCase();
  if (DEFAULT_CLOUD_HOSTS.has(host)) {
    return true;
  }
  if (cloudBaseUrl) {
    try {
      const configured = new URL(cloudBaseUrl.trim());
      if (
        normalizeHost(configured.hostname) === normalizeHost(host) &&
        configured.port === url.port
      ) {
        return true;
      }
    } catch {
      // ignore malformed cloudBaseUrl
    }
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    try {
      const current = new URL(window.location.origin);
      if (
        current.hostname === url.hostname &&
        current.port === url.port &&
        DEFAULT_CLOUD_HOSTS.has(current.hostname.toLowerCase())
      ) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

function isIgnoredCloudPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return (
    lower.startsWith("/api/") ||
    lower === "/api" ||
    lower === "/download" ||
    lower.startsWith("/download/") ||
    lower === "/oauth/consent" ||
    lower === "/sign-in" ||
    lower === "/sign-up" ||
    lower === "/login"
  );
}

/**
 * Parse a link href into an Offdesk Cloud in-app target when it points to an
 * Offdesk Cloud page/task/doc or route:
 * - `https://offdesk.so/zalify/p/OFF-180`
 * - `https://app.offdesk.so/zalify/p/OFF-180`
 * - `https://offdesk.so/p/OFF-180`, `https://app.offdesk.so/me/p/ME-12`
 * - Custom self-hosted `cloudBaseUrl` + `/<org>/p/<ref>`
 * - Explicit `offdesk://p/OFF-180` or `offdesk://zalify/p/OFF-180`
 * - Relative `/zalify/p/OFF-180` or `/p/OFF-180`
 *
 * Returns `null` for non-Offdesk URLs, filesystem paths, `/api/*`, or `/download`.
 */
export function parseCloudDeepLink(
  rawHref: string,
  cloudBaseUrl?: string | null,
): CloudDeepLinkTarget | null {
  const href = rawHref.trim();
  if (!href) return null;

  let pathname = "";
  let search = "";

  if (/^offdesk:\/\//i.test(href)) {
    const rest = href.slice("offdesk://".length).replace(/^\/+/, "");
    if (!rest) return null;
    const qIdx = rest.indexOf("?");
    const hIdx = rest.indexOf("#");
    const cut =
      qIdx >= 0 && hIdx >= 0
        ? Math.min(qIdx, hIdx)
        : qIdx >= 0
          ? qIdx
          : hIdx;
    const rawPath = cut >= 0 ? rest.slice(0, cut) : rest;
    pathname = `/${rawPath.replace(/^\/+/, "")}`;
    if (qIdx >= 0) {
      search = hIdx > qIdx ? rest.slice(qIdx, hIdx) : rest.slice(qIdx);
    }
  } else if (href.startsWith("/") && !href.startsWith("//")) {
    // Only treat relative paths as Cloud links when they explicitly match a
    // Cloud page pattern (`/p/<ref>`, `/me/p/<ref>`, `/<org>/p/<ref>`) so local
    // filesystem paths like `/Users/...` are never hijacked.
    const parsed = new URL(href, DEFAULT_CLOUD_URL);
    const route = matchCloudWebRoute(parsed.pathname, parsed.search);
    if (route.kind !== "doc-detail") return null;
    return {
      kind: "cloud-page",
      ref: route.ref,
      org: route.org,
      internalPath: `${parsed.pathname}${parsed.search}`,
      href,
    };
  } else if (/^https?:\/\//i.test(href)) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return null;
    }
    if (!isAllowedCloudOrigin(url, cloudBaseUrl)) {
      return null;
    }
    pathname = url.pathname;
    search = url.search;
  } else {
    return null;
  }

  if (isIgnoredCloudPath(pathname)) {
    return null;
  }

  const route = matchCloudWebRoute(pathname, search);
  const internalPath = `${pathname}${search}`;

  if (route.kind === "doc-detail") {
    return {
      kind: "cloud-page",
      ref: route.ref,
      org: route.org,
      internalPath,
      href,
    };
  }

  if (route.kind === "workspace") {
    return null;
  }

  return {
    kind: "cloud-route",
    route,
    internalPath,
    href,
  };
}

/**
 * Click handler for rendered Markdown containers inside Pure-Cloud Web views
 * (`CloudWebShell`). Intercepts Offdesk Cloud URLs and navigates in-app via
 * SPA `onNavigate`; opens external URLs in the system browser / new tab.
 */
export function handleCloudWebMarkdownClick(
  e: React.MouseEvent<HTMLElement>,
  onNavigate: (path: string) => void,
  cloudBaseUrl?: string | null,
): void {
  const target = e.target as HTMLElement | null;
  const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
  if (!anchor) return;
  const href = anchor.getAttribute("href")?.trim() ?? "";
  if (!href) return;

  const deepLink = parseCloudDeepLink(href, cloudBaseUrl);
  if (deepLink) {
    e.preventDefault();
    e.stopPropagation();
    onNavigate(deepLink.internalPath);
    return;
  }

  if (isExternalNavigableUrl(href)) {
    e.preventDefault();
    e.stopPropagation();
    openExternalUrl(href);
  }
}

export type InAppCloudLinkDispatcher = (
  target: CloudDeepLinkTarget,
  rawHref: string,
) => boolean | Promise<boolean>;

let activeCloudLinkDispatcher: InAppCloudLinkDispatcher | null = null;
let activeCloudBaseUrl: string | null = null;

/**
 * Register the active Precision App in-app Cloud link handler (called by
 * `PrecisionLiveBridge` so Chat, Task details/comments, and Docs Markdown
 * viewers all jump natively in-app without prop-drilling gaps).
 */
export function registerInAppCloudLinkDispatcher(
  dispatcher: InAppCloudLinkDispatcher | null,
  cloudBaseUrl?: string | null,
): void {
  activeCloudLinkDispatcher = dispatcher;
  activeCloudBaseUrl = cloudBaseUrl ?? null;
}

/**
 * Attempt to open a Cloud link natively inside the app; returns true if the
 * registered dispatcher accepted it (async handlers fall back to external
 * browser internally if resolution fails).
 */
export function tryOpenInAppCloudLink(
  rawHref: string,
  options?: {
    cloudBaseUrl?: string | null;
    overrideHandler?: InAppCloudLinkDispatcher | null;
  },
): boolean {
  const baseUrl =
    options?.cloudBaseUrl !== undefined
      ? options.cloudBaseUrl
      : activeCloudBaseUrl;
  const parsed = parseCloudDeepLink(rawHref, baseUrl);
  if (!parsed) return false;
  const handler =
    options?.overrideHandler !== undefined
      ? options.overrideHandler
      : activeCloudLinkDispatcher;
  if (!handler) return false;
  const result = handler(parsed, rawHref);
  if (typeof result === "boolean") {
    return result;
  }
  void result.then((handled) => {
    if (!handled && isExternalNavigableUrl(rawHref)) {
      openExternalUrl(rawHref);
    }
  });
  return true;
}
