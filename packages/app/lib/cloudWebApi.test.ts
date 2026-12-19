import { describe, expect, it, vi } from "vitest";
import { CloudWebApiError, createCloudWebClient, signedOAuthQuery } from "./cloudWebApi";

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

  it("sends an MCP client's signed OAuth request back from sign-in, sign-up and consent", async () => {
    const search =
      "?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclaude-code-client-metadata&redirect_uri=http%3A%2F%2Flocalhost%3A63912%2Fcallback" +
      "&state=s1&scope=openid+profile&exp=1797708574&ba_iat=1797707974359&ba_param=ba_iat&ba_param=ba_param&ba_param=client_id" +
      "&ba_param=exp&ba_param=redirect_uri&ba_param=response_type&ba_param=scope&ba_param=state&sig=abc%2Bdef&next=%2Fx";
    const signed = signedOAuthQuery(search);
    expect(signed).toBeDefined();
    const params = new URLSearchParams(signed);
    expect(params.get("sig")).toBe("abc+def");
    expect(params.get("client_id")).toBe("https://claude.ai/oauth/claude-code-client-metadata");
    expect(params.has("next")).toBe(false);
    expect(signedOAuthQuery("?client_id=x&scope=openid")).toBeUndefined();

    const bodies: Record<string, Record<string, unknown>> = {};
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      bodies[new URL(String(url)).pathname] = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ redirect: true, url: "https://offdesk.so/oauth/consent" }), { status: 200 });
    });
    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock, getPageSearch: () => search });
    await client.respondOAuthConsent(true);
    await client.signInEmail({ email: "a@b.com", password: "password123" });
    await client.signUpEmail({ name: "A", email: "a@b.com", password: "password123" });
    await client.signInSocial({ provider: "google", callbackURL: "/", errorCallbackURL: "/sign-in" });
    for (const path of ["/api/auth/oauth2/consent", "/api/auth/sign-in/email", "/api/auth/sign-up/email", "/api/auth/sign-in/social"]) {
      expect(bodies[path]?.oauth_query, path).toBe(signed);
    }
    expect(bodies["/api/auth/oauth2/consent"].accept).toBe(true);

    // An ordinary sign-in carries nothing extra
    const plain = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock, getPageSearch: () => "?next=%2Ftasks" });
    await plain.signInEmail({ email: "a@b.com", password: "password123" });
    expect(bodies["/api/auth/sign-in/email"].oauth_query).toBeUndefined();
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

  it("supports Batch 3 connect, doc/comments/share, topics, reports, tags, archive, and activity-log", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const s = String(url);
      if (s.includes("/api/connect/")) return new Response(JSON.stringify({ code: "7F3A9C2104BE", hubIdentity: "hub-1", expiresAt: "2026-12-18T20:00:00Z" }), { status: 200 });
      if (s.endsWith("/api/connect") && init?.method === "POST") return new Response(JSON.stringify({ hub: { id: "h1", hostname: "mac.local" } }), { status: 200 });
      if (s.endsWith("/api/tasks/OFF-24")) return new Response(JSON.stringify({ id: "tk1", ref: "OFF-24", title: "Release", status: "active", text: "# Hello" }), { status: 200 });
      if (s.endsWith("/api/tasks/tk1/comments") && init?.method === "GET") return new Response(JSON.stringify([{ id: "c1", body: "LGTM", createdAt: "2026-12-18T00:00:00Z", author: { id: "u1", name: "Lin" } }]), { status: 200 });
      if (s.endsWith("/api/tasks/tk1/comments") && init?.method === "POST") return new Response(JSON.stringify({ id: "c2", body: "Ship it", createdAt: "2026-12-18T00:01:00Z", author: { id: "u1", name: "Lin" } }), { status: 200 });
      if (s.includes("/api/topics?")) return new Response(JSON.stringify({ topics: [{ id: "tp1", name: "Launch", overview: null, org: { id: "o1", name: "Zalify", slug: "zalify" }, visibility: "org", progress: { tasks: 4, done: 2, docs: 1 }, canManage: true, path: "/zalify/topics/tp1", archivedAt: null, createdAt: "", updatedAt: "" }] }), { status: 200 });
      if (s.includes("/api/reports")) return new Response(JSON.stringify({ reports: [{ id: "r1", period: "day", title: "Daily", day: "2026-12-18", body: "Done", doc: null, counts: { done: 3 }, createdAt: "" }], next: null }), { status: 200 });
      if (s.includes("/api/tags")) return new Response(JSON.stringify({ tags: [{ name: "urgent", count: 2 }] }), { status: 200 });
      if (s.includes("archived=only")) return new Response(JSON.stringify({ tasks: [{ id: "a1", ref: "OFF-1", name: "Old", status: "done" }], next: null, total: 1 }), { status: 200 });
      if (s.includes("/api/activity-log")) return new Response(JSON.stringify({ activities: [{ id: "act1", kind: "created", via: "mcp", createdAt: "2026-12-18T00:00:00Z", taskId: "tk1", team: null, actor: { id: "u1", name: "Lin" }, agent: { name: "Claude" }, data: { ref: "OFF-24", name: "Release" } }], more: false }), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    expect((await client.getConnectRequest("7F3A9C2104BE")).hubIdentity).toBe("hub-1");
    expect((await client.approveConnect("7F3A9C2104BE")).hub.id).toBe("h1");
    expect((await client.getTask("OFF-24")).ref).toBe("OFF-24");
    expect(await client.listComments("tk1")).toHaveLength(1);
    expect((await client.addComment("tk1", "Ship it")).id).toBe("c2");
    expect(await client.listTopics("zalify")).toHaveLength(1);
    expect((await client.listReports("personal")).reports).toHaveLength(1);
    expect(await client.listTags("personal")).toHaveLength(1);
    expect((await client.listArchived("personal")).tasks).toHaveLength(1);
    expect((await client.listActivityLog({ via: "mcp" })).activities).toHaveLength(1);
  });

  it("supports design-systems CRUD and hub-runs listing", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const s = String(url);
      if (s.endsWith("/design-systems")) {
        return new Response(
          JSON.stringify({ designSystems: [{ id: "ds1", name: "Offdesk Coss", description: null, version: 2, default: true, counts: { colors: 12 } }] }),
          { status: 200 },
        );
      }
      if (s.endsWith("/api/design-systems/ds1")) {
        return new Response(
          JSON.stringify({ id: "ds1", name: "Offdesk Coss", description: null, version: 2, default: true, counts: {}, readme: "# Tokens", tokens: null, components: [] }),
          { status: 200 },
        );
      }
      if (s.includes("/api/hub-runs")) {
        return new Response(JSON.stringify([{ id: "run1", agent: "claude", status: "working", machine: { id: "m1", name: "Mac Studio" } }]), { status: 200 });
      }
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    expect(await client.listDesignSystems("t1")).toHaveLength(1);
    expect((await client.getDesignSystem("ds1")).readme).toBe("# Tokens");
    expect(await client.listHubRuns()).toHaveLength(1);
  });

  it("normalizes real offdesk-cloud nested /api/needs-you, /api/hub-runs?waiting=1, /api/needs-you/tasks, /api/tasks (name), and /api/bridges (connected)", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const s = String(url);
      if (s.endsWith("/api/needs-you")) {
        return new Response(
          JSON.stringify([
            {
              kind: "question",
              at: "2026-12-18T15:00:00Z",
              task: { id: "tk1", ref: "OFF-173", name: "统一开源 UI", status: "in-progress", team: { id: "t1", name: "Offdesk" } },
              run: {
                id: "run-1",
                agent: { id: "a1", name: "ODK开发", machine: "Mac Studio" },
                summary: null,
                request: {
                  id: "req-9",
                  kind: "question",
                  prompt: "选方案 A 还是方案 B？",
                  options: [{ id: "opt-a", label: "方案 A" }, { id: "opt-b", label: "方案 B" }],
                },
              },
            },
            {
              kind: "review",
              at: "2026-12-18T14:00:00Z",
              task: { id: "tk2", ref: "OFF-174", name: "切流方案", status: "in-review", team: null },
              run: {
                id: "run-2",
                agent: { id: "a1", name: "ODK开发", machine: "Mac Studio" },
                summary: "已完成全部 26 个页面迁移与 Chrome 验收。",
                request: null,
              },
            },
          ]),
          { status: 200 },
        );
      }
      if (s.includes("/api/hub-runs?waiting=1")) {
        return new Response(
          JSON.stringify([
            {
              id: "hrun-1",
              agent: "claude",
              label: "Deploy check",
              machine: { id: "m1", name: "MacBook Pro" },
              request: { id: "hreq-1", kind: "approval", prompt: "Run pnpm test?", created_at_ms: 1797606600000 },
            },
          ]),
          { status: 200 },
        );
      }
      if (s.endsWith("/api/needs-you/tasks")) {
        return new Response(
          JSON.stringify([
            { at: "2026-12-18T13:00:00Z", task: { id: "tk3", ref: "OFF-175", name: "审核周报", status: "in-review", team: null } },
          ]),
          { status: 200 },
        );
      }
      if (s.endsWith("/api/tasks")) {
        return new Response(
          JSON.stringify([{ id: "tk1", ref: "OFF-173", name: "统一开源 UI", description: "详情", status: "in-progress" }]),
          { status: 200 },
        );
      }
      if (s.endsWith("/api/bridges")) {
        return new Response(
          JSON.stringify([{ id: "b1", name: "Studio", connected: true, machines: [{ id: "m1", name: "Mac Studio", os: "macos", online: true }] }]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const client = createCloudWebClient({ apiOrigin: "https://offdesk.so", fetchImpl: fetchMock });
    const waiting = await client.listNeedsYou();
    expect(waiting).toHaveLength(4);
    const q = waiting.find((w) => w.source === "agent-question");
    expect(q?.taskRef).toBe("OFF-173");
    expect(q?.taskTitle).toBe("统一开源 UI");
    expect(q?.question).toBe("选方案 A 还是方案 B？");
    expect(q?.options).toHaveLength(2);
    const rev = waiting.find((w) => w.source === "agent-review");
    expect(rev?.summary).toContain("已完成全部 26 个页面迁移");
    const hub = waiting.find((w) => w.source === "hub");
    expect(hub?.question).toBe("Run pnpm test?");
    expect(hub?.computer).toBe("MacBook Pro");

    const tasks = await client.listTasks();
    expect(tasks[0].title).toBe("统一开源 UI");
    const bridges = await client.listBridges();
    expect(bridges[0].online).toBe(true);
  });
});
