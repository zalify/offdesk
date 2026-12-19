import { describe, expect, it } from "vitest";
import { cloudHostLabel, resolveCloudEndpoints } from "./cloudEndpoints";

describe("resolveCloudEndpoints", () => {
  it("defaults to Offdesk's Cloud and website", () => {
    expect(resolveCloudEndpoints({})).toEqual({
      cloudUrl: "https://app.offdesk.so",
      siteUrl: "https://offdesk.so",
    });
  });

  it("takes a private deployment's build env, and the page's runtime over it", () => {
    expect(
      resolveCloudEndpoints({
        env: { VITE_OFFDESK_CLOUD_URL: "cloud.acme.internal/", VITE_OFFDESK_SITE_URL: "https://acme.dev" },
      }),
    ).toEqual({ cloudUrl: "https://cloud.acme.internal", siteUrl: "https://acme.dev" });
    expect(
      resolveCloudEndpoints({
        env: { VITE_OFFDESK_CLOUD_URL: "https://cloud.acme.internal" },
        runtime: { cloudUrl: "http://10.0.0.5:8787" },
      }).cloudUrl,
    ).toBe("http://10.0.0.5:8787");
    expect(resolveCloudEndpoints({ env: { VITE_OFFDESK_CLOUD_URL: "  " } }).cloudUrl).toBe(
      "https://app.offdesk.so",
    );
  });
});

describe("cloudHostLabel", () => {
  it("shows the Cloud the page talks to", () => {
    expect(cloudHostLabel("https://cloud.acme.internal:8443")).toBe("cloud.acme.internal:8443");
    expect(cloudHostLabel("")).toBe("app.offdesk.so");
    expect(cloudHostLabel(null)).toBe("app.offdesk.so");
  });
});
