import { describe, expect, it, vi } from "vitest";
import { CloudWebApiError, createCloudWebClient, type CloudChatChannel } from "./cloudWebApi";
import { IM_PLATFORMS, imErrorText, imSyncState, managesRole } from "./spaceImSync";

const channel: CloudChatChannel = {
  provider: "feishu",
  id: "oc_team",
  name: "Team chat",
  includeComments: true,
  includePm: true,
  disconnected: false,
  error: null,
};
const connection = { provider: "feishu" as const, botName: "Offdesk bot" };

describe("space IM sync", () => {
  it("lists Feishu as ready and keeps a place for the platforms to come", () => {
    expect(IM_PLATFORMS.find((p) => p.id === "feishu")?.state).toBe("ready");
    expect(IM_PLATFORMS.some((p) => p.state === "planned")).toBe(true);
  });

  it("tells where a Space's sync stands", () => {
    expect(imSyncState({ connection: null, channel: null })).toBe("no-app");
    expect(imSyncState({ connection, channel: null })).toBe("no-group");
    expect(imSyncState({ connection, channel })).toBe("syncing");
    expect(imSyncState({ connection, channel: { ...channel, disconnected: true } })).toBe("stopped");
  });

  it("lets only owners and admins manage it", () => {
    expect(managesRole("owner")).toBe(true);
    expect(managesRole("member,admin")).toBe(true);
    expect(managesRole("member")).toBe(false);
    expect(managesRole(null)).toBe(false);
  });

  it("says the server's refusals in the person's language, and keeps Feishu's own words", () => {
    const list = new CloudWebApiError("Choose a member of this task list", 400);
    expect(imErrorText(list, true)).toBe("请选择这个 Space 的成员。");
    expect(imErrorText(list, false)).toBe("Choose a member of this Space");
    const feishu = new CloudWebApiError("Feishu 10014: app secret invalid", 400);
    expect(imErrorText(feishu, true)).toBe("Feishu 10014: app secret invalid");
    expect(imErrorText(new TypeError("Failed to fetch"), true)).toContain("连不上");
  });

  it("reads and saves through the routes the Cloud already has", async () => {
    const calls: Array<[string, string, unknown]> = [];
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push([init?.method ?? "GET", path, init?.body ? JSON.parse(String(init.body)) : undefined]);
      const data = path.endsWith("/groups")
        ? { groups: [{ id: "oc_team", name: "Team chat" }] }
        : path.startsWith("/api/orgs/")
          ? { feishu: null }
          : { connection, channel };
      return new Response(JSON.stringify(data), { status: 200 });
    });
    const client = createCloudWebClient({ apiOrigin: "https://cloud.acme.internal", fetchImpl });

    expect(await client.getOrgFeishu("acme")).toBeNull();
    await client.connectOrgFeishu("acme", { appId: "cli_1", appSecret: "s", domain: "lark" });
    await client.setOrgFeishuEvents("acme", { verificationToken: "v", encryptKey: "" });
    await client.disconnectOrgFeishu("acme");
    expect((await client.getTeamChat("t1")).channel).toEqual(channel);
    expect(await client.listTeamChatGroups("t1")).toEqual([{ id: "oc_team", name: "Team chat" }]);
    expect(await client.connectTeamChat("t1", { includeComments: false })).toEqual(channel);
    await client.listTeamChatPeople("t1");
    await client.linkTeamChatPerson("t1", "ou_1", null);
    await client.disconnectTeamChat("t1");

    expect(calls).toEqual([
      ["GET", "/api/orgs/acme/chat", undefined],
      ["PUT", "/api/orgs/acme/chat/feishu", { appId: "cli_1", appSecret: "s", domain: "lark" }],
      ["PUT", "/api/orgs/acme/chat/feishu/events", { verificationToken: "v", encryptKey: "" }],
      ["DELETE", "/api/orgs/acme/chat/feishu", undefined],
      ["GET", "/api/teams/t1/chat", undefined],
      ["GET", "/api/teams/t1/chat/groups", undefined],
      ["PUT", "/api/teams/t1/chat", { includeComments: false }],
      ["GET", "/api/teams/t1/chat/people", undefined],
      ["PUT", "/api/teams/t1/chat/people/ou_1", { userId: null }],
      ["DELETE", "/api/teams/t1/chat", undefined],
    ]);
  });
});
