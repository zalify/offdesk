import { expect, it, vi } from "vitest";

const secureFetch = vi.hoisted(() => vi.fn());
vi.mock("./secureTransport", async (original) => ({
  ...(await original<typeof import("./secureTransport")>()),
  isSecureConnection: () => true,
  secureFetch,
}));

import { configure } from "./api";
import { probeHubMachines } from "./usePrecisionHubChat";

it("a paired phone probes its Hub through the encrypted channel, never a plain fetch", async () => {
  const plain = vi.spyOn(globalThis, "fetch");
  configure("https://hub.example.com", "secure-session");
  secureFetch.mockImplementation(
    async () => new Response(JSON.stringify([]), { status: 200 }),
  );
  const probe = await probeHubMachines();
  expect(probe.connected).toBe(true);
  expect(plain).not.toHaveBeenCalled();
  expect(secureFetch).toHaveBeenCalled();
  for (const [method, path] of secureFetch.mock.calls) {
    expect(method).toBe("GET");
    expect(path).toMatch(/^\/api\//);
  }
});
