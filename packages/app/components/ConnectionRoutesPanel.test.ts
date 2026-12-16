import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/secureTransport", () => {
  const status = {
    endpoint: {
      hub_url: "https://ryanz.hk.relay.offdesk.cloud",
      public_key: "pk-test",
    },
    device_id: "dev-1",
    routes: [
      { kind: "local" as const, hub_url: "http://192.168.1.229:4317" },
      { kind: "remote" as const, hub_url: "https://ryanz.hk.relay.offdesk.cloud" },
      { kind: "remote" as const, hub_url: "https://ryanz.relay.offdesk.cloud" },
      { kind: "remote" as const, hub_url: "https://ryanz.kr.relay.offdesk.cloud" },
    ],
  };
  const report = {
    status,
    discovery_available: true,
    partial: false,
    routes: [
      { kind: "local" as const, hub_url: "http://192.168.1.229:4317", available: false },
      {
        kind: "remote" as const,
        hub_url: "https://ryanz.hk.relay.offdesk.cloud",
        available: true,
        handshake_ms: 407,
      },
      { kind: "remote" as const, hub_url: "https://ryanz.relay.offdesk.cloud", available: true, handshake_ms: 520 },
      { kind: "remote" as const, hub_url: "https://ryanz.kr.relay.offdesk.cloud", available: false },
    ],
  };
  return {
    connectionRoutesSnapshot: () => report,
    subscribeConnectionRoutes: () => () => {},
    refreshConnectionRoutes: async () => report,
    secureConnectionStatus: () => status,
    switchConnectionRoute: async () => {},
    routeLatencyLabel: (route: { available?: boolean; handshake_ms?: number }) =>
      route.available && route.handshake_ms ? `${route.handshake_ms} ms` : null,
  };
});

import { ConnectionRoutesPanel } from "./ConnectionRoutesPanel";

describe("ConnectionRoutesPanel (Coss UI)", () => {
  it("renders sentence-case headings, clean truncated hostnames, latency, and high-contrast Current/Available/Unreachable badges", () => {
    const html = renderToStaticMarkup(createElement(ConnectionRoutesPanel, {}));

    expect(html).toContain('data-testid="connection-routes"');
    expect(html).toContain("Connection method");
    expect(html).toContain("Check again");
    expect(html).toContain("Local network");
    expect(html).toContain("Remote connection");
    // No forced lowercase transform on group titles
    expect(html).not.toContain("text-transform:lowercase");
    expect(html).not.toContain("overflow-wrap:anywhere");

    // Clean hostnames (no scheme clutter / mid-word breaks)
    expect(html).toContain("192.168.1.229:4317");
    expect(html).toContain("ryanz.hk.relay.offdesk.cloud");
    expect(html).toContain("ryanz.relay.offdesk.cloud");
    expect(html).toContain("ryanz.kr.relay.offdesk.cloud");

    // Latency & status badges
    expect(html).toContain("407 ms");
    expect(html).toContain("Current");
    expect(html).toContain("Available");
    expect(html).toContain("Unreachable");
    // Current badge uses high-contrast Coss UI primary variant
    expect(html).toContain("bg-primary text-primary-foreground");
  });
});
