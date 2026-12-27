import { describe, expect, it } from "vitest";
import { CloudWebApiError } from "./cloudWebApi";
import {
  ensureRemoteAccess,
  remoteAccessRetryMs,
  type RemoteAccessDeps,
  type RemoteAction,
  type RemoteStatus,
} from "./remoteAccess";

const URL = "https://acme.relay.offdesk.cloud";
const ready: RemoteStatus = { state: "active", local_enabled: true, verified: true, url: URL };

/** A Hub whose `cloud <action>` answers come from `answers`, in the order asked. */
function hub(
  answers: Partial<Record<RemoteAction, Array<RemoteStatus | Error>>>,
  overrides: Partial<RemoteAccessDeps> = {},
) {
  const calls: string[] = [];
  const deps: RemoteAccessDeps = {
    run: async (action) => {
      calls.push(action);
      const next = answers[action]?.shift();
      if (!next) throw new Error(`unexpected cloud ${action}`);
      if (next instanceof Error) throw next;
      return next;
    },
    hasAccess: async () => true,
    approve: async (code) => {
      calls.push(`approve ${code}`);
    },
    wait: async () => {},
    checks: 3,
    ...overrides,
  };
  return { deps, calls };
}

describe("ensureRemoteAccess", () => {
  it("only reads a connection that is ready", async () => {
    const { deps, calls } = hub({ status: [ready] });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "ready", url: URL });
    expect(calls).toEqual(["status"]);
  });

  it("registers a new Hub with the account, turns the relay on and checks it", async () => {
    const { deps, calls } = hub({
      status: [{ state: "unregistered" }, { state: "provisioning", local_enabled: false }],
      login: [{ state: "pending", user_code: "ABCDEF012345" }],
      "login-status": [{ state: "approved" }],
      enable: [{ state: "active", local_enabled: true, verified: false }],
      check: [new Error("Managed connection provisioning is not complete"), ready],
    });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "ready", url: URL });
    expect(calls).toEqual([
      "status",
      "login",
      "approve ABCDEF012345",
      "login-status",
      "status",
      "enable",
      "check",
      "check",
    ]);
  });

  it("signs in again when the Cloud doesn't know the Hub registered here", async () => {
    const { deps, calls } = hub({
      status: [new Error("Managed access was denied"), ready],
      login: [{ state: "approved" }],
    });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "ready", url: URL });
    expect(calls).toEqual(["status", "login", "status"]);
  });

  it("leaves an account without access alone", async () => {
    const { deps, calls } = hub({ status: [{ state: "unregistered" }] }, { hasAccess: async () => false });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "no-access" });
    expect(calls).toEqual(["status"]);
  });

  it("says so when the account's Hub is another computer", async () => {
    const { deps } = hub(
      { status: [{ state: "unregistered" }], login: [{ state: "pending", user_code: "ABCDEF012345" }] },
      {
        approve: async () => {
          throw new CloudWebApiError("one_hub_per_account", 409, "one_hub_per_account");
        },
      },
    );
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "other-computer" });
  });

  it("keeps a connection the person turned off, off", async () => {
    const { deps, calls } = hub({ status: [{ state: "revoked", local_enabled: false }] });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "off" });
    expect(calls).toEqual(["status"]);
  });

  it("turns it back on when asked to", async () => {
    const { deps, calls } = hub({
      status: [{ state: "revoked", local_enabled: false }],
      enable: [{ state: "active", local_enabled: true, verified: false }],
      check: [ready],
    });
    expect(await ensureRemoteAccess(deps, { force: true })).toEqual({ state: "ready", url: URL });
    expect(calls).toEqual(["status", "enable", "check"]);
  });

  it("looks once at a connection that is on but not verified", async () => {
    const { deps, calls } = hub({
      status: [{ state: "active", local_enabled: true, verified: false }],
      check: [new Error("Remote access through Offdesk is currently unavailable")],
    });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "verifying" });
    expect(calls).toEqual(["status", "check"]);
  });

  it("gives up checking a new connection after its tries", async () => {
    const { deps, calls } = hub({
      status: [{ state: "active", local_enabled: false }],
      enable: [{ state: "active", local_enabled: true, verified: false }],
      check: [new Error("not yet"), new Error("not yet"), new Error("not yet")],
    });
    expect(await ensureRemoteAccess(deps)).toEqual({ state: "verifying" });
    expect(calls.filter((call) => call === "check")).toHaveLength(3);
  });

  it("reports what the Hub said when turning it on fails", async () => {
    const { deps } = hub({
      status: [{ state: "active", local_enabled: false }],
      enable: [new Error("Start this Hub before enabling a managed connection")],
    });
    expect(await ensureRemoteAccess(deps)).toEqual({
      state: "failed",
      message: "Start this Hub before enabling a managed connection",
    });
  });
});

describe("remoteAccessRetryMs", () => {
  it("leaves settled states alone", () => {
    expect(remoteAccessRetryMs(undefined, 0)).toBe(false);
    expect(remoteAccessRetryMs({ state: "ready", url: URL }, 1)).toBe(false);
    expect(remoteAccessRetryMs({ state: "off" }, 1)).toBe(false);
    expect(remoteAccessRetryMs({ state: "no-access" }, 1)).toBe(false);
    expect(remoteAccessRetryMs({ state: "other-computer" }, 1)).toBe(false);
  });

  it("checks an unverified connection again soon", () => {
    expect(remoteAccessRetryMs({ state: "verifying" }, 5)).toBe(30_000);
  });

  it("retries a failure less and less often, up to half an hour", () => {
    const failed = { state: "failed", message: "offline" } as const;
    expect(remoteAccessRetryMs(failed, 1)).toBe(60_000);
    expect(remoteAccessRetryMs(failed, 2)).toBe(120_000);
    expect(remoteAccessRetryMs(failed, 20)).toBe(30 * 60_000);
  });
});
