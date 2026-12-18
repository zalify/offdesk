import { describe, expect, it, vi } from "vitest";
import {
  parseCloudDeepLink,
  registerInAppCloudLinkDispatcher,
  tryOpenInAppCloudLink,
  type CloudDeepLinkTarget,
} from "./cloudDeepLinks";

describe("parseCloudDeepLink", () => {
  it("parses offdesk.so and app.offdesk.so org page URLs into cloud-page targets", () => {
    expect(parseCloudDeepLink("https://offdesk.so/zalify/p/OFF-180")).toEqual({
      kind: "cloud-page",
      ref: "OFF-180",
      org: "zalify",
      internalPath: "/zalify/p/OFF-180",
      href: "https://offdesk.so/zalify/p/OFF-180",
    });

    expect(
      parseCloudDeepLink("https://app.offdesk.so/zalify/p/OFF-179"),
    ).toEqual({
      kind: "cloud-page",
      ref: "OFF-179",
      org: "zalify",
      internalPath: "/zalify/p/OFF-179",
      href: "https://app.offdesk.so/zalify/p/OFF-179",
    });
  });

  it("parses /p/<ref>, /me/p/<ref>, relative paths, and offdesk:// scheme", () => {
    expect(parseCloudDeepLink("https://app.offdesk.so/p/OFF-180")).toMatchObject({
      kind: "cloud-page",
      ref: "OFF-180",
      org: null,
      internalPath: "/p/OFF-180",
    });

    expect(parseCloudDeepLink("https://offdesk.so/me/p/ME-42")).toMatchObject({
      kind: "cloud-page",
      ref: "ME-42",
      org: null,
      internalPath: "/me/p/ME-42",
    });

    expect(parseCloudDeepLink("/zalify/p/OFF-180")).toMatchObject({
      kind: "cloud-page",
      ref: "OFF-180",
      org: "zalify",
      internalPath: "/zalify/p/OFF-180",
    });

    expect(parseCloudDeepLink("offdesk://zalify/p/OFF-180")).toMatchObject({
      kind: "cloud-page",
      ref: "OFF-180",
      org: "zalify",
      internalPath: "/zalify/p/OFF-180",
    });
  });

  it("supports custom self-hosted Cloud origins via cloudBaseUrl", () => {
    expect(
      parseCloudDeepLink(
        "https://tasks.internal.acme.com/acme/p/ENG-99",
        "https://tasks.internal.acme.com",
      ),
    ).toMatchObject({
      kind: "cloud-page",
      ref: "ENG-99",
      org: "acme",
      internalPath: "/acme/p/ENG-99",
    });

    expect(
      parseCloudDeepLink("https://tasks.internal.acme.com/acme/p/ENG-99"),
    ).toBeNull();
  });

  it("recognizes secondary Cloud routes for Pure-Cloud SPA navigation", () => {
    const parsed = parseCloudDeepLink(
      "https://app.offdesk.so/zalify/topics/topic-123",
    );
    expect(parsed).toMatchObject({
      kind: "cloud-route",
      internalPath: "/zalify/topics/topic-123",
    });
  });

  it("ignores external domains, API paths, downloads, and local file paths", () => {
    expect(parseCloudDeepLink("https://github.com/zalify/offdesk/pull/1101")).toBeNull();
    expect(parseCloudDeepLink("https://offdesk.so/api/canvases/123")).toBeNull();
    expect(parseCloudDeepLink("https://offdesk.so/download")).toBeNull();
    expect(parseCloudDeepLink("/Users/alice/project/README.md")).toBeNull();
    expect(parseCloudDeepLink("file:///Users/alice/project/README.md")).toBeNull();
    expect(parseCloudDeepLink("odk://item/12")).toBeNull();
  });
});

describe("tryOpenInAppCloudLink", () => {
  it("dispatches to the registered handler and returns false when unregistered", () => {
    registerInAppCloudLinkDispatcher(null);
    expect(tryOpenInAppCloudLink("https://offdesk.so/zalify/p/OFF-180")).toBe(
      false,
    );

    const spy = vi.fn<(target: CloudDeepLinkTarget, rawHref: string) => boolean>(() => true);
    registerInAppCloudLinkDispatcher(spy, "https://app.offdesk.so");
    expect(tryOpenInAppCloudLink("https://offdesk.so/zalify/p/OFF-180")).toBe(
      true,
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toMatchObject({
      kind: "cloud-page",
      ref: "OFF-180",
      org: "zalify",
    });

    registerInAppCloudLinkDispatcher(null);
  });
});
