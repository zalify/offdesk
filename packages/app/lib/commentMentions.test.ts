import { describe, expect, it } from "vitest";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  agentsToHandTo,
  commentMentionBeingTyped,
  commentMentionCandidates,
  filterMentionMembers,
  highlightMentionsInHtml,
  memberMentionHandle,
  mentionableMembers,
  mentionedAgents,
  waitingBotsNotice,
  withCloudBots,
} from "./commentMentions";

const AGENTS: PrecisionAgentMember[] = [
  { id: "b1", terminalId: "t1", machineId: "m1", name: "ODK开发", handle: "odk", status: "idle" },
  { id: "b2", terminalId: "t2", machineId: "m1", name: "ODK PM", handle: "odk-pm", status: "working" },
];

const MEMBERS = mentionableMembers(
  [
    { id: "u1", userId: "u1", name: "Ryan Zou", handle: "ryan" },
    { id: "u2", userId: "u2", name: "Ada Lovelace", handle: "ada.l" },
    { id: "u3", userId: "u3", name: "No Handle", handle: null, username: "nohandle" },
    { id: "u4", userId: "u4", name: "Old Cloud", username: "OldCloud" },
  ],
  "u1",
);

describe("member handles", () => {
  it("uses the server handle, else the username on older Clouds", () => {
    expect(memberMentionHandle({ handle: "Ada.L" })).toBe("ada.l");
    expect(memberMentionHandle({ username: "Leo" })).toBe("leo");
    // The server says this one has no handle (an ambiguous email local part)
    expect(memberMentionHandle({ handle: null, username: "x" })).toBeNull();
  });

  it("leaves out the signed-in user and members without a handle", () => {
    expect(MEMBERS.map((m) => m.handle)).toEqual(["ada.l", "oldcloud"]);
  });

  it("filters by handle or a word of the name", () => {
    expect(filterMentionMembers(MEMBERS, "love").map((m) => m.handle)).toEqual(["ada.l"]);
    expect(filterMentionMembers(MEMBERS, "old").map((m) => m.handle)).toEqual(["oldcloud"]);
    expect(filterMentionMembers(MEMBERS, "zzz")).toEqual([]);
    // One letter only matches the start of a handle or a word
    expect(filterMentionMembers(MEMBERS, "o").map((m) => m.handle)).toEqual(["oldcloud"]);
    expect(filterMentionMembers(MEMBERS, "ov").map((m) => m.handle)).toEqual(["ada.l"]);
  });
});

describe("candidates", () => {
  it("offers Bots then teammates", () => {
    const all = commentMentionCandidates({ query: "", agents: AGENTS, members: MEMBERS });
    expect(all.map((c) => `${c.kind}:${c.handle}`)).toEqual([
      "agent:odk-pm",
      "agent:odk",
      "member:ada.l",
      "member:oldcloud",
    ]);
    const pm = commentMentionCandidates({ query: "pm", agents: AGENTS, members: MEMBERS });
    expect(pm.map((c) => c.handle)).toEqual(["odk-pm"]);
  });
});

describe("mentionedAgents", () => {
  it("finds each Bot once, longest handle first", () => {
    expect(mentionedAgents("@odk-pm 看看，@odk 也来 @odk", AGENTS).map((a) => a.id)).toEqual([
      "b2",
      "b1",
    ]);
  });

  it("ignores emails, longer words and code", () => {
    expect(mentionedAgents("mail me@odk.com or @odkx", AGENTS)).toEqual([]);
    expect(mentionedAgents("`@odk` and\n```\n@odk-pm\n```", AGENTS)).toEqual([]);
  });

  it("works right after CJK punctuation", () => {
    expect(mentionedAgents("请（@odk）处理", AGENTS).map((a) => a.id)).toEqual(["b1"]);
  });
});

describe("highlightMentionsInHtml", () => {
  it("wraps known handles outside tags, links and code", () => {
    const html =
      '<p>hi @ada.l and @odk, not @bob</p><p><code>@odk</code> <a href="x">@odk</a></p>';
    expect(highlightMentionsInHtml(html, ["ada.l", "odk"])).toBe(
      '<p>hi <span class="odk-mention">@ada.l</span> and <span class="odk-mention">@odk</span>, not @bob</p><p><code>@odk</code> <a href="x">@odk</a></p>',
    );
  });

  it("keeps a sentence's full stop outside the mention", () => {
    expect(highlightMentionsInHtml("<p>thanks @ryan.</p>", ["ryan"])).toBe(
      '<p>thanks <span class="odk-mention">@ryan</span>.</p>',
    );
  });

  it("returns the html unchanged with no handles", () => {
    expect(highlightMentionsInHtml("<p>@odk</p>", [])).toBe("<p>@odk</p>");
  });
});

describe("commentMentionBeingTyped", () => {
  it("starts after a space, the start or CJK punctuation, not in an email", () => {
    expect(commentMentionBeingTyped("@")).toEqual({ query: "", start: 0, end: 1 });
    expect(commentMentionBeingTyped("修一下，@cha")).toEqual({ query: "cha", start: 4, end: 8 });
    expect(commentMentionBeingTyped("请 @odk 看", 6)).toEqual({ query: "odk", start: 2, end: 6 });
    expect(commentMentionBeingTyped("me@odk")).toBeNull();
    expect(commentMentionBeingTyped("@odk 看")).toBeNull();
  });
});

describe("Bots Cloud hands a task to (OFF-227)", () => {
  const cloud = (handle: string, online = true) => ({
    id: `c-${handle}`,
    name: handle.toUpperCase(),
    handle,
    machine: "studio",
    online,
  });

  it("offers the ones only Cloud knows of after this Hub's own", () => {
    const all = withCloudBots(AGENTS, [cloud("odk"), cloud("ops", false)]);
    expect(all.map((a) => [a.id, a.status])).toEqual([
      ["b1", "idle"],
      ["b2", "working"],
      ["cloud:c-ops", "offline"],
    ]);
  });

  it("leaves the app only the ones Cloud didn't hand it to", () => {
    const ids = (handedTo?: ReturnType<typeof cloud>[]) =>
      agentsToHandTo("@odk @odk-pm go", AGENTS, handedTo).map((a) => a.id);
    // A Cloud or Hub from before this hands over none
    expect(ids()).toEqual(["b1", "b2"]);
    expect(ids([cloud("odk")])).toEqual(["b2"]);
    expect(ids([cloud("odk"), cloud("odk-pm", false)])).toEqual([]);
  });

  it("says who starts later", () => {
    expect(waitingBotsNotice([cloud("odk")], true)).toBeNull();
    expect(waitingBotsNotice([cloud("odk"), cloud("ops", false)], true)).toContain("OPS");
  });
});
