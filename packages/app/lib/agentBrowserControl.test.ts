import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentBrowserInfo, BrowserStateSnapshot } from "@offdesk/shared";

const control = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  controlAgentBrowser: control,
}));

import { browserViewOnTake, changeAgentBrowserControl } from "./agentBrowserControl";
import { useOdkUiStore } from "./odkUiStore";
import { odkQueryClient, odkQueryKeys } from "./queryClient";

const browser: AgentBrowserInfo = {
  id: "b1",
  machine_id: "m1",
  url: "https://example.com",
  title: "Example",
  controller: "agent",
  view: "desktop",
};

describe("agent browser control", () => {
  beforeEach(() => {
    control.mockReset();
    useOdkUiStore.setState({ agentBrowserView: null });
    odkQueryClient.setQueryData(odkQueryKeys.hubBootstrap(), {
      snapshot_seq: 1,
      agent_browsers: [browser],
    } as unknown as BrowserStateSnapshot);
  });

  it("asks for the phone page on a phone only, unless the person picked one", () => {
    expect(browserViewOnTake(null, 411)).toBe("mobile");
    expect(browserViewOnTake(null, 1440)).toBe("desktop");
    expect(browserViewOnTake("desktop", 411)).toBe("desktop");
    expect(browserViewOnTake("mobile", 1440)).toBe("mobile");
  });

  it("shows the hub's answer without waiting for an event", async () => {
    useOdkUiStore.getState().setAgentBrowserView("mobile");
    control.mockResolvedValue({
      ...browser,
      machine_id: undefined,
      controller: "human",
      controller_device_id: "phone",
    });
    await changeAgentBrowserControl("m1", "b1", "phone", "take");
    expect(control).toHaveBeenCalledWith("m1", "b1", {
      action: "take",
      device_id: "phone",
      view: "mobile",
    });
    const snapshot = odkQueryClient.getQueryData<BrowserStateSnapshot>(
      odkQueryKeys.hubBootstrap(),
    );
    expect(snapshot?.agent_browsers).toHaveLength(1);
    expect(snapshot?.agent_browsers?.[0]).toMatchObject({
      machine_id: "m1",
      controller: "human",
      controller_device_id: "phone",
    });
  });
});
