import { describe, expect, it } from "vitest";
import {
  orgLogoSettingKey,
  parseWorkspaceLogosFromSettings,
  resolveOrgLogoSrc,
  resolveSpaceLogoSrc,
  spaceLogoSettingKey,
} from "./workspaceLogos";
import { deriveActiveOrgMeta, deriveUnifiedSpaces } from "./unifiedSpaces";

describe("workspaceLogos resolution & local backup parsing", () => {
  const localDataA = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
  const cloudUrlA = "https://offdesk.so/api/logos/org/org_1/0123456789abcdef.webp";
  const cloudUrlB = "https://offdesk.so/api/logos/org/org_1/fedcba9876543210.webp";

  it("parses Hub user_settings JSON entries and legacy data URLs cleanly", () => {
    const map = parseWorkspaceLogosFromSettings({
      [orgLogoSettingKey("org_1")]: JSON.stringify({
        dataUrl: localDataA,
        cloudUrl: cloudUrlA,
        updatedAt: 1000,
      }),
      [spaceLogoSettingKey({ id: "cloud:team_1", cloudListId: "team_1", localSpaceId: null })]:
        localDataA,
      unrelated_setting: "hello",
    });

    expect(map.orgs.org_1?.dataUrl).toBe(localDataA);
    expect(map.orgs.org_1?.cloudUrl).toBe(cloudUrlA);
    expect(map.spaces.team_1?.dataUrl).toBe(localDataA);
  });

  it("prefers instant local backup when Cloud URL matches, switches to newer Cloud URL, and falls back offline", () => {
    const backups = parseWorkspaceLogosFromSettings({
      [orgLogoSettingKey("org_1")]: JSON.stringify({
        dataUrl: localDataA,
        cloudUrl: cloudUrlA,
        updatedAt: 1000,
      }),
    });

    // Matching Cloud URL -> instant local dataUrl backup
    expect(
      resolveOrgLogoSrc({ orgId: "org_1", cloudLogo: cloudUrlA, backups }),
    ).toBe(localDataA);

    // Newer Cloud URL uploaded elsewhere -> returns new Cloud URL
    expect(
      resolveOrgLogoSrc({ orgId: "org_1", cloudLogo: cloudUrlB, backups }),
    ).toBe(cloudUrlB);

    // Offline / no Cloud URL -> falls back to local Hub backup
    expect(
      resolveOrgLogoSrc({ orgId: "org_1", cloudLogo: null, backups }),
    ).toBe(localDataA);
  });

  it("resolves Space logos across Cloud URLs, Hub settings backup, and local space.icon", () => {
    const spaceCloudUrl = "https://offdesk.so/api/logos/team/team_1/0123456789abcdef.png";
    const backups = parseWorkspaceLogosFromSettings({
      [spaceLogoSettingKey({ id: "sp-1", cloudListId: "team_1", localSpaceId: "sp-1" })]:
        JSON.stringify({
          dataUrl: localDataA,
          cloudUrl: spaceCloudUrl,
          updatedAt: 2000,
        }),
    });

    expect(
      resolveSpaceLogoSrc({
        space: { id: "sp-1", localSpaceId: "sp-1", cloudListId: "team_1", logo: spaceCloudUrl },
        backups,
      }),
    ).toBe(localDataA);

    expect(
      resolveSpaceLogoSrc({
        space: { id: "sp-2", localSpaceId: "sp-2", cloudListId: null, logo: localDataA },
        backups,
      }),
    ).toBe(localDataA);
  });

  it("derives Cloud org & space logos through deriveUnifiedSpaces and deriveActiveOrgMeta", () => {
    const cloudLists = [
      {
        id: "team_1",
        orgSlug: "zalify",
        key: "ZAL",
        name: "Zalify",
        kind: "team" as const,
        openCount: 5,
        logo: "https://offdesk.so/api/logos/team/team_1/0123456789abcdef.webp",
        org: {
          id: "org_1",
          name: "Zalify",
          slug: "zalify",
          logo: cloudUrlA,
        },
      },
    ];

    const spaces = deriveUnifiedSpaces([], cloudLists);
    expect(spaces[0]?.logo).toBe(
      "https://offdesk.so/api/logos/team/team_1/0123456789abcdef.webp",
    );
    expect(spaces[0]?.orgLogo).toBe(cloudUrlA);

    const orgMeta = deriveActiveOrgMeta({ cloudLists, isZh: true });
    expect(orgMeta).toEqual({
      id: "org_1",
      name: "Zalify",
      slug: "zalify",
      cloudLogo: cloudUrlA,
    });
  });
});
