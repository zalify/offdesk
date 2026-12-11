import { describe, expect, it, vi } from "vitest";
// @ts-ignore Vitest runs in Node; app tsconfig omits @types/node.
import { readFileSync } from "node:fs";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  useColorScheme: () => "light",
}));

import type { CloudTaskItem } from "@offdesk/shared";
import {
  MARK_DEFAULT_BRAND_HEX,
  MARK_LOWER_ARC,
  MARK_UPPER_ARC,
} from "../lib/brandMark";
import {
  createLocalTaskRefStore,
  createMemoryStorage,
} from "../lib/localTaskRefs";
import {
  UI_MODE_STORAGE_KEY,
  bindCloudTaskToLocalSession,
  createLocalSessionRecord,
  promoteLocalSessionToCloud,
  resolveRelayStatus,
  resolveUiMode,
  seedDefaultLocalSessions,
} from "./PrecisionLiveBridge.web";

describe("resolveUiMode", () => {
  it("defaults to precision when neither URL nor storage requests legacy", () => {
    expect(resolveUiMode("", null)).toBe("precision");
    expect(resolveUiMode("?foo=bar", null)).toBe("precision");
    expect(resolveUiMode("", "precision")).toBe("precision");
    expect(resolveUiMode("", "unknown")).toBe("precision");
  });

  it("returns legacy for ?legacy=1, ?legacy=true, or ?ui=legacy", () => {
    expect(resolveUiMode("?legacy=1", null)).toBe("legacy");
    expect(resolveUiMode("legacy=1", null)).toBe("legacy");
    expect(resolveUiMode("?legacy=true", null)).toBe("legacy");
    expect(resolveUiMode("?ui=legacy", null)).toBe("legacy");
    expect(resolveUiMode("?foo=1&ui=LEGACY", null)).toBe("legacy");
  });

  it("returns legacy when storedMode is legacy unless overridden by ?ui=precision or ?legacy=0", () => {
    expect(UI_MODE_STORAGE_KEY).toBe("offdesk:ui-mode");
    expect(resolveUiMode("", "legacy")).toBe("legacy");
    expect(resolveUiMode("?foo=bar", "legacy")).toBe("legacy");
    expect(resolveUiMode("?ui=precision", "legacy")).toBe("precision");
    expect(resolveUiMode("?legacy=0", "legacy")).toBe("precision");
    expect(resolveUiMode("?legacy=false", "legacy")).toBe("precision");
  });
});

describe("session-to-ODK-* binding helpers", () => {
  it("seeds default local ODK-* sessions once and stays idempotent", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });

    const seeded = seedDefaultLocalSessions(store);
    expect(seeded.length).toBeGreaterThan(0);
    expect(seeded[0]?.ref).toBe("ODK-1");

    const secondPass = seedDefaultLocalSessions(store);
    expect(secondPass.length).toBe(seeded.length);
    expect(secondPass.map((r) => r.ref)).toEqual(seeded.map((r) => r.ref));
  });

  it("allocates persistent sequential ODK-* sessions via createLocalSessionRecord", () => {
    const storage = createMemoryStorage();
    const store = createLocalTaskRefStore({ storage });

    const first = createLocalSessionRecord(store, {
      title: "Refactor auth middleware",
      cwd: "~/code/offdesk",
      machineId: "mac-studio-m3",
      agentKind: "Claude Code",
    });
    const second = createLocalSessionRecord(store, {
      title: "   ",
    });

    expect(first.ref).toBe("ODK-1");
    expect(first.title).toBe("Refactor auth middleware");
    expect(first.cwd).toBe("~/code/offdesk");

    expect(second.ref).toBe("ODK-2");
    expect(second.title).toBe("New Agent Session #2");

    // Verify persistence by re-hydrating a fresh store from the same storage
    const rehydrated = createLocalTaskRefStore({ storage });
    expect(rehydrated.getByRef("ODK-1")?.title).toBe("Refactor auth middleware");
    expect(rehydrated.getByRef("ODK-2")?.ref).toBe("ODK-2");
  });

  it("binds Cloud tasks to local ODK-* sessions with cloudBinding and deduplicates repeat opens", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    const cloudTask: CloudTaskItem = {
      id: "task-off-159",
      ref: "OFF-159",
      listKey: "OFF",
      title: "OffDesk workspace shell redesign",
      status: "in-progress",
      agentName: "Claude Code",
      machineName: "mac-studio-m3",
    };

    const bound = bindCloudTaskToLocalSession(store, cloudTask);
    expect(bound.ref).toBe("ODK-1");
    expect(bound.cloudBinding).toEqual({
      listKey: "OFF",
      cloudRef: "OFF-159",
      taskId: "task-off-159",
    });

    // Opening the same Cloud task again reuses the existing record without allocating ODK-2
    const again = bindCloudTaskToLocalSession(store, cloudTask);
    expect(again.id).toBe(bound.id);
    expect(again.ref).toBe("ODK-1");
    expect(store.list()).toHaveLength(1);
  });

  it("reuses existing local ODK-* record when binding a local-only task", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    const created = createLocalSessionRecord(store, {
      sessionId: "task-odk-1",
      title: "Benchmark renderer",
    });

    const localTask: CloudTaskItem = {
      id: "task-odk-1",
      ref: "ODK-1",
      listKey: "ODK",
      title: "Benchmark renderer",
      status: "in-progress",
      isLocalOnly: true,
    };

    const bound = bindCloudTaskToLocalSession(store, localTask);
    expect(bound.id).toBe(created.id);
    expect(bound.ref).toBe("ODK-1");
    expect(bound.cloudBinding).toBeUndefined();
  });

  it("promotes a local ODK-* session to a target Cloud list key", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    const created = createLocalSessionRecord(store, {
      sessionId: "local-1",
      title: "Draft worktree cleanup",
    });

    const localTask: CloudTaskItem = {
      id: created.id,
      ref: created.ref,
      listKey: "ODK",
      title: created.title,
      status: created.status,
      isLocalOnly: true,
    };

    const promoted = promoteLocalSessionToCloud(store, localTask, "off", 204);
    expect(promoted?.ref).toBe("ODK-1");
    expect(promoted?.cloudBinding).toEqual({
      listKey: "OFF",
      cloudRef: "OFF-204",
      taskId: "cloud-off-204",
    });
  });
});

describe("resolveRelayStatus", () => {
  it("defaults to direct Mac Studio when connected and supports overrides", () => {
    expect(resolveRelayStatus(undefined, true)).toEqual({
      machineName: "Mac Studio",
      mode: "direct",
      latencyMs: 12,
    });

    expect(resolveRelayStatus({ connected: false, machineName: "MacBook Pro" })).toEqual({
      machineName: "MacBook Pro",
      mode: "offline",
      latencyMs: null,
    });

    expect(
      resolveRelayStatus({
        connected: true,
        machineName: "linux-dev-01",
        mode: "encrypted",
        latencyMs: 28,
      }),
    ).toEqual({
      machineName: "linux-dev-01",
      mode: "encrypted",
      latencyMs: 28,
    });
  });
});

describe("public brand SVG assets (Offset O Direction A)", () => {
  const readPublic = (rel: string): string =>
    readFileSync(
      decodeURIComponent(new URL(`../public/brand/${rel}`, import.meta.url).pathname),
      "utf8",
    );

  it("mark.svg uses the finalized Offset O arcs with #0F1117 and #4F46E5", () => {
    const svg = readPublic("mark.svg");
    expect(svg).toContain('viewBox="0 0 160 160"');
    expect(svg).toContain(MARK_UPPER_ARC);
    expect(svg).toContain(MARK_LOWER_ARC);
    expect(svg).toContain('fill="#0F1117"');
    expect(svg).toContain(`fill="${MARK_DEFAULT_BRAND_HEX}"`);
  });

  it("wordmark.svg pairs Offset O with Offdesk typography in 180x32 viewBox", () => {
    const svg = readPublic("wordmark.svg");
    expect(svg).toContain('viewBox="0 0 180 32"');
    expect(svg).toContain(MARK_UPPER_ARC);
    expect(svg).toContain(MARK_LOWER_ARC);
    expect(svg).toContain("Offdesk");
  });
});
