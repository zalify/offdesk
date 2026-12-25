import { describe, expect, it } from "vitest";
import { isPublicCloudWebRoute, isSettingsCloudWebRoute, matchCloudWebRoute, safeNextPath } from "./cloudWebRouter";

describe("safeNextPath", () => {
  it("allows relative paths and blocks external or protocol-relative redirects", () => {
    expect(safeNextPath("/invite/abc")).toBe("/invite/abc");
    expect(safeNextPath("/oauth/consent?client_id=1")).toBe("/oauth/consent?client_id=1");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
  });
});

describe("matchCloudWebRoute", () => {
  it("matches auth, invite, consent, share, and download routes accurately", () => {
    expect(matchCloudWebRoute("/login", "?redirect=%2Finvite%2F123")).toEqual({
      kind: "sign-in",
      next: "/invite/123",
    });
    expect(matchCloudWebRoute("/sign-up", "?next=/zalify")).toEqual({
      kind: "sign-up",
      next: "/zalify",
    });
    expect(matchCloudWebRoute("/forgot-password")).toEqual({ kind: "forgot-password" });
    expect(matchCloudWebRoute("/reset-password", "?token=tok123")).toEqual({
      kind: "reset-password",
      token: "tok123",
      error: null,
    });
    expect(matchCloudWebRoute("/oauth/consent", "?client_id=claude&scope=openid+profile")).toEqual({
      kind: "oauth-consent",
      clientId: "claude",
      scopes: ["openid", "profile"],
    });
    expect(matchCloudWebRoute("/invite/inv-42")).toEqual({ kind: "team-invite", id: "inv-42" });
    expect(matchCloudWebRoute("/s/doc-tok")).toEqual({ kind: "shared-doc", token: "doc-tok" });
    expect(matchCloudWebRoute("/s/c/cvs-tok")).toEqual({ kind: "shared-canvas", token: "cvs-tok" });
    expect(matchCloudWebRoute("/s/p/page-tok")).toEqual({ kind: "shared-page", token: "page-tok" });
    expect(matchCloudWebRoute("/download")).toEqual({ kind: "download" });
    expect(matchCloudWebRoute("/download/android")).toEqual({ kind: "download-android" });
    expect(matchCloudWebRoute("/zalify/offdesk")).toEqual({ kind: "workspace", pathname: "/zalify/offdesk" });
  });

  it("distinguishes public routes from authenticated routes", () => {
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/s/abc"))).toBe(true);
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/s/c/abc"))).toBe(true);
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/download"))).toBe(true);
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/forgot-password"))).toBe(true);
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/oauth/consent"))).toBe(false);
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/invite/123"))).toBe(false);
    expect(isPublicCloudWebRoute(matchCloudWebRoute("/"))).toBe(false);
  });

  it("matches Batch 2 account, settings, integrations, org, and team admin routes", () => {
    expect(matchCloudWebRoute("/account")).toEqual({ kind: "account" });
    expect(matchCloudWebRoute("/invites")).toEqual({ kind: "invites" });
    expect(matchCloudWebRoute("/settings/notifications")).toEqual({ kind: "notifications" });
    expect(matchCloudWebRoute("/notifications")).toEqual({ kind: "notifications" });
    expect(matchCloudWebRoute("/settings/agents")).toEqual({ kind: "mcp" });
    expect(matchCloudWebRoute("/mcp")).toEqual({ kind: "mcp" });
    expect(matchCloudWebRoute("/settings/api-keys")).toEqual({ kind: "api-keys" });
    expect(matchCloudWebRoute("/api-keys")).toEqual({ kind: "api-keys" });
    expect(matchCloudWebRoute("/Zalify/people")).toEqual({ kind: "org-people", org: "zalify" });
    expect(matchCloudWebRoute("/zalify/settings")).toEqual({ kind: "org-settings", org: "zalify" });
    expect(matchCloudWebRoute("/zalify/offdesk/members")).toEqual({ kind: "team-members", org: "zalify", team: "offdesk" });
    expect(matchCloudWebRoute("/zalify/offdesk/settings")).toEqual({ kind: "team-settings", org: "zalify", team: "offdesk" });
    // Reserved segments must not match org routes
    expect(matchCloudWebRoute("/settings/people")).toEqual({ kind: "workspace", pathname: "/settings/people" });
  });

  it("matches Batch 3 connect, doc-detail, topics, reports, tags, archive, and activity-log routes", () => {
    expect(matchCloudWebRoute("/connect", "?code=7f3a9c2104be")).toEqual({ kind: "connect", code: "7F3A9C2104BE" });
    expect(matchCloudWebRoute("/activity-log")).toEqual({ kind: "activity-log" });
    expect(matchCloudWebRoute("/p/OFF-24")).toEqual({ kind: "doc-detail", ref: "OFF-24", org: null });
    expect(matchCloudWebRoute("/me/p/LIN-3")).toEqual({ kind: "doc-detail", ref: "LIN-3", org: null });
    expect(matchCloudWebRoute("/zalify/p/OFF-24")).toEqual({ kind: "doc-detail", ref: "OFF-24", org: "zalify" });
    expect(matchCloudWebRoute("/zalify/topics")).toEqual({ kind: "topics", org: "zalify" });
    expect(matchCloudWebRoute("/zalify/topics/top-1")).toEqual({ kind: "topic-detail", org: "zalify", id: "top-1" });
    expect(matchCloudWebRoute("/me/reports")).toEqual({ kind: "reports", org: null, team: null });
    expect(matchCloudWebRoute("/zalify/offdesk/reports")).toEqual({ kind: "reports", org: "zalify", team: "offdesk" });
    expect(matchCloudWebRoute("/me/tags")).toEqual({ kind: "tags", org: null, team: null });
    expect(matchCloudWebRoute("/zalify/offdesk/tags")).toEqual({ kind: "tags", org: "zalify", team: "offdesk" });
    expect(matchCloudWebRoute("/me/archive")).toEqual({ kind: "archive", org: null, team: null });
    expect(matchCloudWebRoute("/zalify/offdesk/archive")).toEqual({ kind: "archive", org: "zalify", team: "offdesk" });
    expect(matchCloudWebRoute("/zalify/offdesk/design-systems")).toEqual({ kind: "design-systems", org: "zalify", team: "offdesk" });
    expect(matchCloudWebRoute("/zalify/offdesk/design-systems/ds-1")).toEqual({ kind: "design-system-detail", org: "zalify", team: "offdesk", id: "ds-1" });
    expect(matchCloudWebRoute("/agents/hub%3Ab1%3Am1%3Aclaude")).toEqual({ kind: "agent-detail", key: "hub:b1:m1:claude" });
    expect(isSettingsCloudWebRoute(matchCloudWebRoute("/account"))).toBe(true);
    expect(isSettingsCloudWebRoute(matchCloudWebRoute("/zalify/offdesk/design-systems"))).toBe(true);
    expect(isSettingsCloudWebRoute(matchCloudWebRoute("/zalify/topics"))).toBe(false);
  });
});
