import { describe, expect, it } from "vitest";

import type { ManagedUpdateOutcome } from "./api";
import { managedUpdateLine } from "./managedUpdate";

const now = 1_800_000_000_000;
const outcome = (patch: Partial<ManagedUpdateOutcome>): ManagedUpdateOutcome => ({
  from: "0.56.1",
  to: "0.57.0",
  source: "auto",
  result: "ok",
  error: null,
  at: now / 1000 - 2 * 3600,
  ...patch,
});

describe("managedUpdateLine", () => {
  it("says nothing before the first update", () => {
    expect(managedUpdateLine(null, { zh: false, now })).toBeNull();
    expect(managedUpdateLine(undefined, { zh: true, now })).toBeNull();
  });

  it("names the versions and when for an update that worked", () => {
    expect(managedUpdateLine(outcome({}), { zh: false, now })).toEqual({ tone: "ok", text: "Automatic update v0.56.1 → v0.57.0 2 hours ago" });
    expect(managedUpdateLine(outcome({}), { zh: true, now })).toEqual({ tone: "ok", text: "上次自动更新：v0.56.1 → v0.57.0，2 小时前" });
  });

  it("gives the reason when the new binaries were rolled back", () => {
    const line = managedUpdateLine(outcome({ result: "rolled_back", error: "Hub v0.57.0 didn't answer within 90 s; back on v0.56.1" }), { zh: false, now });
    expect(line?.tone).toBe("danger");
    expect(line?.text).toBe("Automatic update to v0.57.0 didn't come up and went back to v0.56.1 (2 hours ago): Hub v0.57.0 didn't answer within 90 s; back on v0.56.1");
  });

  it("says a failed download is tried again", () => {
    const line = managedUpdateLine(outcome({ result: "failed", source: "manual", error: "its SHA-256 does not match the release's", at: now / 1000 - 30 }), { zh: true, now });
    expect(line).toEqual({ tone: "danger", text: "手动更新到 v0.57.0 失败（刚刚），下个小时再试：its SHA-256 does not match the release's" });
  });

  it("shows an update under way over the last one", () => {
    expect(managedUpdateLine(outcome({}), { zh: false, now, updating: true })?.text).toBe("Updating the Hub and Node…");
  });
});
