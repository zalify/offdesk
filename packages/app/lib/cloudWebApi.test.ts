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
});
