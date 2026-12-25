export type CloudWebRoute =
  | { kind: "sign-in"; next: string }
  | { kind: "sign-up"; next: string }
  | { kind: "forgot-password" }
  | { kind: "reset-password"; token: string | null; error: string | null }
  | { kind: "oauth-consent"; clientId: string | null; scopes: string[] }
  | { kind: "team-invite"; id: string }
  | { kind: "shared-doc"; token: string }
  | { kind: "shared-canvas"; token: string }
  | { kind: "shared-page"; token: string }
  | { kind: "download" }
  | { kind: "download-android" }
  | { kind: "account" }
  | { kind: "invites" }
  | { kind: "notifications" }
  | { kind: "mcp" }
  | { kind: "api-keys" }
  | { kind: "org-people"; org: string }
  | { kind: "org-settings"; org: string }
  | { kind: "team-members"; org: string; team: string }
  | { kind: "team-settings"; org: string; team: string }
  | { kind: "connect"; code: string }
  | { kind: "activity-log" }
  | { kind: "doc-detail"; ref: string; org: string | null }
  | { kind: "reports"; org: string | null; team: string | null }
  | { kind: "tags"; org: string | null; team: string | null }
  | { kind: "archive"; org: string | null; team: string | null }
  | { kind: "topics"; org: string }
  | { kind: "topic-detail"; org: string; id: string }
  | { kind: "design-systems"; org: string; team: string }
  | { kind: "design-system-detail"; org: string; team: string; id: string }
  | { kind: "agent-detail"; key: string }
  | { kind: "shared-bot"; id: string }
  | { kind: "workspace"; pathname: string };

const RESERVED_TOP_SEGMENTS = new Set([
  "sign-in",
  "sign-up",
  "login",
  "forgot-password",
  "reset-password",
  "oauth",
  "invite",
  "invites",
  "s",
  "p",
  "me",
  "download",
  "settings",
  "account",
  "mcp",
  "api-keys",
  "notifications",
  "needs-you",
  "computers",
  "tasks",
  "docs",
  "agents",
  "bots",
  "connect",
  "activity-log",
  "whats-new",
]);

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

  const pageMatch = /^\/s\/p\/([^/]+)$/.exec(cleanPath);
  if (pageMatch?.[1]) {
    return { kind: "shared-page", token: decodeURIComponent(pageMatch[1]) };
  }

  const docMatch = /^\/s\/([^/]+)$/.exec(cleanPath);
  if (docMatch?.[1]) {
    return { kind: "shared-doc", token: decodeURIComponent(docMatch[1]) };
  }

  if (cleanPath === "/account") {
    return { kind: "account" };
  }
  if (cleanPath === "/invites") {
    return { kind: "invites" };
  }
  if (cleanPath === "/settings/notifications" || cleanPath === "/notifications") {
    return { kind: "notifications" };
  }
  if (cleanPath === "/settings/agents" || cleanPath === "/mcp") {
    return { kind: "mcp" };
  }
  if (cleanPath === "/settings/api-keys" || cleanPath === "/api-keys") {
    return { kind: "api-keys" };
  }

  const orgPeopleMatch = /^\/([^/]+)\/people$/.exec(cleanPath);
  if (orgPeopleMatch?.[1]) {
    const org = decodeURIComponent(orgPeopleMatch[1]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "org-people", org };
    }
  }

  const orgSettingsMatch = /^\/([^/]+)\/settings$/.exec(cleanPath);
  if (orgSettingsMatch?.[1]) {
    const org = decodeURIComponent(orgSettingsMatch[1]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "org-settings", org };
    }
  }

  const teamMembersMatch = /^\/([^/]+)\/([^/]+)\/members$/.exec(cleanPath);
  if (teamMembersMatch?.[1] && teamMembersMatch?.[2]) {
    const org = decodeURIComponent(teamMembersMatch[1]).toLowerCase();
    const team = decodeURIComponent(teamMembersMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "team-members", org, team };
    }
  }

  const teamSettingsMatch = /^\/([^/]+)\/([^/]+)\/settings$/.exec(cleanPath);
  if (teamSettingsMatch?.[1] && teamSettingsMatch?.[2]) {
    const org = decodeURIComponent(teamSettingsMatch[1]).toLowerCase();
    const team = decodeURIComponent(teamSettingsMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "team-settings", org, team };
    }
  }

  if (cleanPath === "/connect") {
    return { kind: "connect", code: (params.get("code") ?? "").trim().toUpperCase() };
  }
  if (cleanPath === "/activity-log") {
    return { kind: "activity-log" };
  }
  if (cleanPath === "/me/reports") {
    return { kind: "reports", org: null, team: null };
  }
  if (cleanPath === "/me/tags") {
    return { kind: "tags", org: null, team: null };
  }
  if (cleanPath === "/me/archive") {
    return { kind: "archive", org: null, team: null };
  }

  const docByIdMatch = /^\/p\/([^/]+)$/.exec(cleanPath);
  if (docByIdMatch?.[1]) {
    return { kind: "doc-detail", ref: decodeURIComponent(docByIdMatch[1]), org: null };
  }
  const meDocMatch = /^\/me\/p\/([^/]+)$/.exec(cleanPath);
  if (meDocMatch?.[1]) {
    return { kind: "doc-detail", ref: decodeURIComponent(meDocMatch[1]), org: null };
  }
  const orgDocMatch = /^\/([^/]+)\/p\/([^/]+)$/.exec(cleanPath);
  if (orgDocMatch?.[1] && orgDocMatch?.[2]) {
    const org = decodeURIComponent(orgDocMatch[1]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "doc-detail", ref: decodeURIComponent(orgDocMatch[2]), org };
    }
  }

  const orgTopicsMatch = /^\/([^/]+)\/topics$/.exec(cleanPath);
  if (orgTopicsMatch?.[1]) {
    const org = decodeURIComponent(orgTopicsMatch[1]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "topics", org };
    }
  }
  const orgTopicDetailMatch = /^\/([^/]+)\/topics\/([^/]+)$/.exec(cleanPath);
  if (orgTopicDetailMatch?.[1] && orgTopicDetailMatch?.[2]) {
    const org = decodeURIComponent(orgTopicDetailMatch[1]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "topic-detail", org, id: decodeURIComponent(orgTopicDetailMatch[2]) };
    }
  }

  const teamReportsMatch = /^\/([^/]+)\/([^/]+)\/reports$/.exec(cleanPath);
  if (teamReportsMatch?.[1] && teamReportsMatch?.[2]) {
    const org = decodeURIComponent(teamReportsMatch[1]).toLowerCase();
    const team = decodeURIComponent(teamReportsMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "reports", org, team };
    }
  }

  const teamTagsMatch = /^\/([^/]+)\/([^/]+)\/tags$/.exec(cleanPath);
  if (teamTagsMatch?.[1] && teamTagsMatch?.[2]) {
    const org = decodeURIComponent(teamTagsMatch[1]).toLowerCase();
    const team = decodeURIComponent(teamTagsMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "tags", org, team };
    }
  }

  const teamArchiveMatch = /^\/([^/]+)\/([^/]+)\/archive$/.exec(cleanPath);
  if (teamArchiveMatch?.[1] && teamArchiveMatch?.[2]) {
    const org = decodeURIComponent(teamArchiveMatch[1]).toLowerCase();
    const team = decodeURIComponent(teamArchiveMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "archive", org, team };
    }
  }

  const dsListMatch = /^\/([^/]+)\/([^/]+)\/design-systems$/.exec(cleanPath);
  if (dsListMatch?.[1] && dsListMatch?.[2]) {
    const org = decodeURIComponent(dsListMatch[1]).toLowerCase();
    const team = decodeURIComponent(dsListMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "design-systems", org, team };
    }
  }

  const dsDetailMatch = /^\/([^/]+)\/([^/]+)\/design-systems\/([^/]+)$/.exec(cleanPath);
  if (dsDetailMatch?.[1] && dsDetailMatch?.[2] && dsDetailMatch?.[3]) {
    const org = decodeURIComponent(dsDetailMatch[1]).toLowerCase();
    const team = decodeURIComponent(dsDetailMatch[2]).toLowerCase();
    if (!RESERVED_TOP_SEGMENTS.has(org)) {
      return { kind: "design-system-detail", org, team, id: decodeURIComponent(dsDetailMatch[3]) };
    }
  }

  const sharedBotMatch = /^\/bots\/([^/]+)$/.exec(cleanPath);
  if (sharedBotMatch?.[1]) {
    return { kind: "shared-bot", id: decodeURIComponent(sharedBotMatch[1]) };
  }

  const agentMatch = /^\/agents\/(.+)$/.exec(cleanPath);
  if (agentMatch?.[1]) {
    return { kind: "agent-detail", key: decodeURIComponent(agentMatch[1]) };
  }

  return { kind: "workspace", pathname: cleanPath };
}

export function isSettingsCloudWebRoute(route: CloudWebRoute): boolean {
  return (
    route.kind === "account" ||
    route.kind === "invites" ||
    route.kind === "notifications" ||
    route.kind === "mcp" ||
    route.kind === "api-keys" ||
    route.kind === "org-people" ||
    route.kind === "org-settings" ||
    route.kind === "team-members" ||
    route.kind === "team-settings" ||
    route.kind === "design-systems" ||
    route.kind === "design-system-detail"
  );
}

export function isPublicCloudWebRoute(route: CloudWebRoute): boolean {
  return (
    route.kind === "shared-doc" ||
    route.kind === "shared-canvas" ||
    route.kind === "shared-page" ||
    route.kind === "download" ||
    route.kind === "download-android" ||
    route.kind === "forgot-password" ||
    route.kind === "reset-password"
  );
}
