import { describe, expect, it } from "vitest";
import {
  cleanPreferredName,
  defaultPreferredName,
  MAX_PREFERRED_NAME,
  preferredNamePreview,
  PREFERRED_NAME_TIP,
  shouldAskPreferredName,
} from "./preferredName";
import type { HubOnboarding } from "./api";

const onboarding = (patch: Partial<HubOnboarding> = {}): HubOnboarding => ({
  done: { phone: false, session: false, machine: false, remote: false },
  hidden: false,
  tips_seen: [],
  ...patch,
});

describe("preferred name", () => {
  it("is one trimmed line", () => {
    expect(cleanPreferredName("  Ryan \n Zou ")).toBe("Ryan Zou");
    expect(cleanPreferredName("   ")).toBe("");
  });

  it("suggests the Cloud name, then the Hub user's", () => {
    expect(defaultPreferredName("Ryan Zou", "ryan")).toBe("Ryan Zou");
    expect(defaultPreferredName(null, " ryan ")).toBe("ryan");
    expect(defaultPreferredName("", undefined)).toBe("");
    expect([...defaultPreferredName("名".repeat(40), null)]).toHaveLength(MAX_PREFERRED_NAME);
  });

  it("previews a line that uses it, and never says 主人", () => {
    expect(preferredNamePreview("Ryan", true)).toBe("好的，Ryan，我开始处理 OFF-183。");
    expect(preferredNamePreview("", true)).toBe("好的，我开始处理 OFF-183。");
    expect(preferredNamePreview("Ryan", false)).toBe("Sure, Ryan, I'm starting on OFF-183.");
    expect(preferredNamePreview("", true)).not.toContain("主人");
  });

  it("asks only new people who haven't answered", () => {
    expect(shouldAskPreferredName(onboarding(), "")).toBe(true);
    expect(shouldAskPreferredName(undefined, "")).toBe(false);
    expect(shouldAskPreferredName(onboarding(), undefined)).toBe(false);
    expect(shouldAskPreferredName({} as HubOnboarding, "")).toBe(false);
    expect(shouldAskPreferredName(onboarding(), "Ryan")).toBe(false);
    expect(shouldAskPreferredName(onboarding({ tips_seen: [PREFERRED_NAME_TIP] }), "")).toBe(false);
    expect(
      shouldAskPreferredName(
        onboarding({ done: { phone: false, session: true, machine: false, remote: false } }),
        "",
      ),
    ).toBe(false);
  });
});
