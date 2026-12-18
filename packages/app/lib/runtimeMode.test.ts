import { describe, expect, it } from "vitest";
import { detectCloudWebApiOrigin, detectRuntimeMode } from "./runtimeMode";

describe("detectRuntimeMode", () => {
  it("defaults to desktop-hub or mobile-hub for local Hub shells", () => {
    expect(detectRuntimeMode({ isDesktop: true, isTauriApp: true, hostname: "localhost" })).toBe("desktop-hub");
    expect(detectRuntimeMode({ isDesktop: false, isTauriApp: false, hostname: "192.168.1.5" })).toBe("mobile-hub");
  });

  it("activates cloud-web on offdesk.so in a regular browser, but not inside Tauri", () => {
    expect(detectRuntimeMode({ isTauriApp: false, isDesktop: false, hostname: "offdesk.so" })).toBe("cloud-web");
    expect(detectRuntimeMode({ isTauriApp: false, isDesktop: false, hostname: "staging.offdesk.so" })).toBe("cloud-web");
    expect(detectRuntimeMode({ isTauriApp: true, isDesktop: true, hostname: "offdesk.so" })).toBe("desktop-hub");
  });

  it("honors build-time env, server-injected global, and URL query override", () => {
    expect(detectRuntimeMode({ envMode: "cloud-web", hostname: "localhost" })).toBe("cloud-web");
    expect(detectRuntimeMode({ globalRuntime: { mode: "cloud-web" }, hostname: "cloud.acme.internal" })).toBe("cloud-web");
    expect(detectRuntimeMode({ search: "?mode=cloud-web", hostname: "localhost", isDesktop: true })).toBe("cloud-web");
  });
});

describe("detectCloudWebApiOrigin", () => {
  it("prefers runtime global over build env over window origin", () => {
    expect(
      detectCloudWebApiOrigin({
        globalRuntime: { apiOrigin: "https://cloud.acme.internal/" },
        envApiOrigin: "https://env.example.com",
        origin: "https://offdesk.so",
      }),
    ).toBe("https://cloud.acme.internal");

    expect(
      detectCloudWebApiOrigin({
        envApiOrigin: "https://env.example.com/api",
        origin: "https://offdesk.so",
      }),
    ).toBe("https://env.example.com");

    expect(detectCloudWebApiOrigin({ origin: "https://offdesk.so" })).toBe("https://offdesk.so");
  });
});
