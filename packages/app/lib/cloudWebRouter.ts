export type CloudWebRoute =
  | { kind: "sign-in"; next: string }
  | { kind: "sign-up"; next: string }
  | { kind: "forgot-password" }
  | { kind: "reset-password"; token: string | null; error: string | null }
  | { kind: "oauth-consent"; clientId: string | null; scopes: string[] }
  | { kind: "team-invite"; id: string }
  | { kind: "shared-doc"; token: string }
  | { kind: "shared-canvas"; token: string }
  | { kind: "download" }
  | { kind: "download-android" }
  | { kind: "workspace"; pathname: string };

/**
 * Prevents open redirects: only accepts same-origin relative paths starting with a single `/`.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  return trimmed;
}

/**
 * Pure pathname + search parser for `cloud-web` mode (no react-router dependency required).
 */
export function matchCloudWebRoute(pathname: string, search = ""): CloudWebRoute {
  const cleanPath = pathname.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);

  if (cleanPath === "/sign-in" || cleanPath === "/login") {
    return { kind: "sign-in", next: safeNextPath(params.get("next") ?? params.get("redirect")) };
  }
  if (cleanPath === "/sign-up") {
    return { kind: "sign-up", next: safeNextPath(params.get("next")) };
  }
  if (cleanPath === "/forgot-password") {
    return { kind: "forgot-password" };
  }
  if (cleanPath === "/reset-password") {
    return {
      kind: "reset-password",
      token: params.get("token"),
      error: params.get("error"),
    };
  }
  if (cleanPath === "/oauth/consent") {
    return {
      kind: "oauth-consent",
      clientId: params.get("client_id"),
      scopes: (params.get("scope") ?? "").split(/\s+/).filter(Boolean),
    };
  }
  if (cleanPath === "/download") {
    return { kind: "download" };
  }
  if (cleanPath === "/download/android") {
    return { kind: "download-android" };
  }

  const inviteMatch = /^\/invite\/([^/]+)$/.exec(cleanPath);
  if (inviteMatch?.[1]) {
    return { kind: "team-invite", id: decodeURIComponent(inviteMatch[1]) };
  }

  const canvasMatch = /^\/s\/c\/([^/]+)$/.exec(cleanPath);
  if (canvasMatch?.[1]) {
    return { kind: "shared-canvas", token: decodeURIComponent(canvasMatch[1]) };
  }

  const docMatch = /^\/s\/([^/]+)$/.exec(cleanPath);
  if (docMatch?.[1]) {
    return { kind: "shared-doc", token: decodeURIComponent(docMatch[1]) };
  }

  return { kind: "workspace", pathname: cleanPath };
}

export function isPublicCloudWebRoute(route: CloudWebRoute): boolean {
  return (
    route.kind === "shared-doc" ||
    route.kind === "shared-canvas" ||
    route.kind === "download" ||
    route.kind === "download-android" ||
    route.kind === "forgot-password" ||
    route.kind === "reset-password"
  );
}
