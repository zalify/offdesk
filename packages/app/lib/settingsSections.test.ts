import { describe, expect, it } from "vitest";

import { settingsSectionForCloudPath, visibleSettingsGroups } from "./settingsSections";

describe("settings sections", () => {
  it("shows only the sign-in and this device while signed out of Cloud", () => {
    expect(visibleSettingsGroups({ signedIn: false, orgCount: 2, hasTeam: true })).toEqual([
      { key: "account", sections: ["account"] },
      { key: "device", sections: ["device", "mcp-servers"] },
      { key: "help", sections: ["feedback"] },
    ]);
  });

  it("adds the org and the Space once there is one", () => {
    const keys = (s: { signedIn: boolean; orgCount: number; hasTeam: boolean }) =>
      visibleSettingsGroups(s).map((g) => g.key);
    expect(keys({ signedIn: true, orgCount: 0, hasTeam: false })).toEqual(["account", "device", "help"]);
    expect(keys({ signedIn: true, orgCount: 2, hasTeam: true })).toEqual([
      "account",
      "org",
      "space",
      "device",
      "help",
    ]);
    // Members first: it's what people come for
    expect(visibleSettingsGroups({ signedIn: true, orgCount: 2, hasTeam: true })[2]?.sections).toEqual([
      "space-members",
      "space",
    ]);
  });

  it("shows 组织 only for someone in two or more orgs", () => {
    const keys = (orgCount: number) =>
      visibleSettingsGroups({ signedIn: true, orgCount, hasTeam: true }).map((g) => g.key);
    expect(keys(0)).toEqual(["account", "space", "device", "help"]);
    expect(keys(1)).toEqual(["account", "space", "device", "help"]);
    expect(keys(2)).toEqual(["account", "org", "space", "device", "help"]);
  });

  it("maps the website's links to pages in Settings", () => {
    expect(settingsSectionForCloudPath("/settings/api-keys")).toBe("api-keys");
    expect(settingsSectionForCloudPath("/invites")).toBe("invites");
    expect(settingsSectionForCloudPath("/zalify/people")).toBe("org-people");
    expect(settingsSectionForCloudPath("/zalify/settings")).toBe("org");
    expect(settingsSectionForCloudPath("/zalify/odk/members?x=1")).toBe("space-members");
    expect(settingsSectionForCloudPath("/zalify/odk/settings")).toBe("space");
    expect(settingsSectionForCloudPath("/feedback")).toBe("feedback");
    expect(settingsSectionForCloudPath("/")).toBeNull();
    expect(settingsSectionForCloudPath("/zalify/odk")).toBeNull();
  });
  it("puts waiting Space invitations first", () => {
    expect(visibleSettingsGroups({ signedIn: true, orgCount: 0, hasTeam: false, invitations: 2 })[0]?.sections[0]).toBe(
      "space-invites",
    );
    expect(visibleSettingsGroups({ signedIn: true, orgCount: 0, hasTeam: false, invitations: 0 })[0]?.sections).not.toContain(
      "space-invites",
    );
  });
  it("shows a Space only on this computer without Cloud", () => {
    expect(
      visibleSettingsGroups({ signedIn: false, orgCount: 0, hasTeam: false, localSpace: true }).map((g) => g.key),
    ).toEqual(["account", "space", "device", "help"]);
  });
});
