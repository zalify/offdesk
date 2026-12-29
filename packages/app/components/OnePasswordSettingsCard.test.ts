import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  formatCommaSeparatedList,
  isMaskedTokenPlaceholder,
  OnePasswordSettingsCard,
  parseCommaSeparatedList,
} from "./OnePasswordSettingsCard.web";
import { normalizeOnePasswordStatus } from "@/lib/onepasswordApi";

describe("OnePasswordSettingsCard helpers", () => {
  it("normalizes empty or partial API responses safely", () => {
    expect(normalizeOnePasswordStatus({})).toEqual({
      connected: false,
      masked_preview: null,
      allowed_vaults: [],
      allowed_machine_ids: [],
      cached_vaults: [],
      updated_at: null,
    });
    expect(normalizeOnePasswordStatus(null)).toEqual({
      connected: false,
      masked_preview: null,
      allowed_vaults: [],
      allowed_machine_ids: [],
      cached_vaults: [],
      updated_at: null,
    });
  });
  it("parses and deduplicates comma/newline/Chinese-comma separated vault lists", () => {
    expect(
      parseCommaSeparatedList("Shared with Offdesk, Staging，Shared with Offdesk\nProd"),
    ).toEqual(["Shared with Offdesk", "Staging", "Prod"]);
    expect(formatCommaSeparatedList(["A", "B"])).toBe("A, B");
  });

  it("detects masked placeholders to prevent accidental overwrite", () => {
    expect(isMaskedTokenPlaceholder("ops_••••il99")).toBe(true);
    expect(isMaskedTokenPlaceholder("[redacted]")).toBe(true);
    expect(isMaskedTokenPlaceholder("ops_eyJhbGciOiJFUzI1NiJ9")).toBe(false);
  });

  it("renders cleanly on server in Chinese and English", () => {
    const zh = renderToStaticMarkup(
      React.createElement(OnePasswordSettingsCard, { isZh: true }),
    );
    expect(zh).toContain("1Password 浏览器自动登录");
    expect(zh).toContain("Shared with Offdesk");

    const en = renderToStaticMarkup(
      React.createElement(OnePasswordSettingsCard, { isZh: false }),
    );
    expect(en).toContain("1Password Browser Login");
  });
});
