import { describe, expect, it } from "vitest";

import {
  countCloudOrgs,
  distinctOrgs,
  showsOrgLayer,
  spaceSwitcherCopy,
  spaceTriggerCaption,
  topLevelName,
} from "./orgLayer";

const zalify = { id: "o1", name: "Zalify", slug: "zalify" };
const acme = { id: "o2", name: "Acme", slug: "acme" };

describe("org layer", () => {
  it("hides with no org or one org, shows with two", () => {
    expect(showsOrgLayer(0)).toBe(false);
    expect(showsOrgLayer(1)).toBe(false);
    expect(showsOrgLayer(2)).toBe(true);
    expect(showsOrgLayer(3)).toBe(true);
  });

  it("counts each org once, leaving personal lists out", () => {
    const lists = [
      { kind: "personal", org: null },
      { kind: "team", org: zalify },
      { kind: "team", org: zalify },
    ];
    expect(countCloudOrgs(lists)).toBe(1);
    expect(showsOrgLayer(countCloudOrgs(lists))).toBe(false);
    expect(countCloudOrgs([...lists, { kind: "team", org: acme }])).toBe(2);
    expect(showsOrgLayer(countCloudOrgs([...lists, { kind: "team", org: acme }]))).toBe(true);
    expect(countCloudOrgs([])).toBe(0);
  });

  it("keeps the orgs in first-seen order", () => {
    expect(distinctOrgs([{ org: acme }, { org: null }, { org: zalify }, { org: acme }])).toEqual([acme, zalify]);
  });

  it("names the top level after the person, not an org, with one org", () => {
    expect(topLevelName({ orgLayer: false, orgName: "Zalify", userName: "Ryan", isZh: true })).toBe("Ryan");
    expect(topLevelName({ orgLayer: false, orgName: "Zalify", userName: null, isZh: true })).toBe("我的 Space");
    expect(topLevelName({ orgLayer: false, orgName: "Zalify", userName: " ", isZh: false })).toBe("My Spaces");
    expect(topLevelName({ orgLayer: true, orgName: "Zalify", userName: "Ryan", isZh: true })).toBe("Zalify");
  });

  it("never says 组织 / Org in the switcher with one org", () => {
    for (const isZh of [true, false]) {
      const words = Object.values(spaceSwitcherCopy(false, isZh)).filter(Boolean).join(" ");
      expect(words).not.toMatch(/组织|Org/);
      expect(spaceSwitcherCopy(false, isZh).orgHeading).toBeNull();
      expect(spaceTriggerCaption({ orgLayer: false, topName: "Ryan", kind: "cloud", isZh })).not.toContain("Ryan");
    }
  });

  it("names the org in the switcher with two orgs", () => {
    expect(spaceSwitcherCopy(true, true).orgHeading).toBe("组织（Org）");
    expect(spaceTriggerCaption({ orgLayer: true, topName: "Zalify", kind: "cloud", isZh: true })).toBe(
      "Zalify · 云端空间",
    );
  });
});
