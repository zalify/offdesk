import { describe, expect, it, vi } from "vitest";
import { CloudWebApiError, createCloudWebClient } from "./cloudWebApi";

describe("createCloudWebClient", () => {
  it("uses credentials: include for cookie sessions and parses /api/me cleanly", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://cloud.acme.internal/api/me");
      expect(init?.credentials).toBe("include");
      return new Response(
        JSON.stringify({ user: { id: "u1", name: "Lin", email: "lin@acme.io" }, accountId: "acc1" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const client = createCloudWebClient({ apiOrigin: "https://cloud.acme.internal", fetchImpl: fetchMock });
    const me = await client.getMe();
    expect(me?.user.email).toBe("lin@acme.io");
    expect(me?.accountId).toBe("acc1");
  });

  it("returns null on 401 from /api/me and throws CloudWebApiError on other failures", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith("/api/me")) {
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      }
      return new Response(JSON.stringify({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Wrong password" }), { status: 400 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    expect(await client.getMe()).toBeNull();
    await expect(client.signInEmail({ email: "a@b.com", password: "bad" })).rejects.toMatchObject({
      name: "CloudWebApiError",
      status: 400,
      code: "INVALID_EMAIL_OR_PASSWORD",
    } satisfies Partial<CloudWebApiError>);
  });

  it("posts waitlist signups, redeems invitations, and lists teams/tasks/needs-you", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({ url: String(url), method: init?.method, body: typeof init?.body === "string" ? init.body : undefined });
      if (String(url).endsWith("/api/waitlist")) {
        return new Response(JSON.stringify({ ok: true, already: false }), { status: 200 });
      }
      if (String(url).endsWith("/api/access")) {
        return new Response(JSON.stringify({ account: { id: "acc-1", enabled: true } }), { status: 200 });
      }
      if (String(url).endsWith("/api/teams")) {
        return new Response(JSON.stringify({ teams: [{ id: "t1", name: "Launch", slug: "launch" }] }), { status: 200 });
      }
      if (String(url).includes("/api/tasks")) {
        return new Response(JSON.stringify([{ id: "tk1", ref: "OFF-24", title: "Ship site", status: "in-progress" }]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    expect(await client.submitWaitlist({ email: "hi@offdesk.so", lang: "zh" })).toEqual({ ok: true, already: false });
    expect(await client.redeemInvitation("abc")).toEqual({ account: { id: "acc-1", enabled: true } });
    expect(await client.listTeams()).toHaveLength(1);
    expect(await client.listTasks("t1")).toHaveLength(1);
    expect(await client.listNeedsYou()).toEqual([]);
    expect(calls[0].method).toBe("POST");
  });

  it("supports password reset, OAuth consent, team invitations, public docs/canvases, and app-release", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const s = String(url);
      if (s.includes("/oauth2/public-client")) return new Response(JSON.stringify({ client_name: "Claude Code" }), { status: 200 });
      if (s.includes("/oauth2/consent")) return new Response(JSON.stringify({ redirect: true, url: "http://127.0.0.1/cb" }), { status: 200 });
      if (s.includes("/get-invitation")) {
        return new Response(
          JSON.stringify({ organizationId: "org1", organizationName: "Northstar", inviterEmail: "lin@northstar.studio", email: "maya@northstar.studio" }),
          { status: 200 },
        );
      }
      if (s.includes("/api/public/docs/")) {
        return new Response(JSON.stringify({ title: "Brief", text: "# Hi", updatedAt: "2026-12-18T00:00:00Z", images: [] }), { status: 200 });
      }
      if (s.includes("/api/public/canvases/")) {
        return new Response(JSON.stringify({ id: "c1", title: "Hero Concepts", artboards: [] }), { status: 200 });
      }
      if (s.includes("/api/app-release")) {
        return new Response(JSON.stringify({ version: "0.51.0", tag: "v0.51.0", releasedAt: null, releaseUrl: "", iosTestFlightUrl: "", fallback: false, files: {} }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    expect((await client.getOAuthPublicClient("claude")).client_name).toBe("Claude Code");
    expect((await client.respondOAuthConsent(true)).redirect).toBe(true);
    expect((await client.getTeamInvitation("inv-1")).organizationName).toBe("Northstar");
    await client.acceptTeamInvitation("inv-1");
    await client.rejectTeamInvitation("inv-1");
    await client.requestPasswordReset({ email: "a@b.com" });
    await client.resetPassword({ token: "t1", newPassword: "password123" });
    expect((await client.getPublicDoc("tok")).title).toBe("Brief");
    expect((await client.getPublicCanvas("ctok")).title).toBe("Hero Concepts");
    expect((await client.getUnifiedAppRelease()).version).toBe("0.51.0");
  });

  it("supports Batch 2 invites, notifications (405 PUT fallback), API keys, org & team admin endpoints", async () => {
    const methods: Array<{ method?: string; url: string }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const s = String(url);
      methods.push({ method: init?.method, url: s });
      if (s.endsWith("/api/invites") && init?.method === "GET") {
        return new Response(JSON.stringify({ limit: 3, slots: [{ slot: 1, state: "available" }] }), { status: 200 });
      }
      if (s.endsWith("/api/invites") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "i1", slot: 1, shareText: "Join Offdesk", expiresAt: "2026-12-25T00:00:00Z" }), { status: 200 });
      }
      if (s.endsWith("/api/settings/notifications") && init?.method === "PATCH") {
        return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405 });
      }
      if (s.endsWith("/api/settings/notifications") && init?.method === "PUT") {
        return new Response(JSON.stringify({ notifyAssigned: false, timeZone: "Asia/Shanghai" }), { status: 200 });
      }
      if (s.endsWith("/api/settings/api-keys") && init?.method === "GET") {
        return new Response(JSON.stringify({ keys: [{ id: "k1", name: "CI", prefix: "odk_1234", createdAt: "2026-12-18T00:00:00Z" }] }), { status: 200 });
      }
      if (s.endsWith("/api/settings/api-keys") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "k2", name: "Local", prefix: "odk_5678", createdAt: "2026-12-18T00:00:00Z", key: "odk_5678_secret" }), { status: 200 });
      }
      if (s.endsWith("/api/orgs/zalify")) {
        return new Response(JSON.stringify({ org: { id: "o1", name: "Zalify", slug: "zalify", role: "owner", members: 5 }, teams: [] }), { status: 200 });
      }
      if (s.endsWith("/api/orgs/zalify/members")) {
        return new Response(JSON.stringify({ members: [{ userId: "u1", name: "Lin", email: "lin@zalify.com", role: "owner", teams: [] }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    expect((await client.listInvites()).limit).toBe(3);
    expect((await client.createInvite(1)).shareText).toBe("Join Offdesk");
    await client.revokeInvite("i1");
    expect((await client.saveNotificationSettings({ notifyAssigned: false })).timeZone).toBe("Asia/Shanghai");
    expect(await client.listApiKeys()).toHaveLength(1);
    expect((await client.createApiKey("Local")).key).toBe("odk_5678_secret");
    expect((await client.getOrg("zalify")).org.name).toBe("Zalify");
    expect(await client.listOrgMembers("zalify")).toHaveLength(1);
    expect(methods.some((m) => m.method === "PUT" && m.url.endsWith("/api/settings/notifications"))).toBe(true);
  });
});
