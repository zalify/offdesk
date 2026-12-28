import { describe, expect, it } from "vitest";
// @ts-ignore Vitest runs in Node; app tsconfig omits @types/node.
import { readFileSync } from "node:fs";

import type { CloudTaskItem } from "@offdesk/shared";
import {
  MARK_DEFAULT_BRAND_HEX,
  MARK_DESK_BAR,
  MARK_FLOATING_O,
} from "../lib/brandMark";
import {
  createLocalTaskRefStore,
  createMemoryStorage,
} from "../lib/localTaskRefs";
import {
  bindCloudTaskToLocalSession,
  createLocalSessionRecord,
  formatRewindCheckpointUnavailableReason,
  isTerminalBackedThread,
  promoteLocalSessionToCloud,
  resolveRelayStatus,
  seedDefaultLocalSessions,
  shouldAdvanceHubSnapshotFetchedAt,
} from "./PrecisionLiveBridge.web";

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

describe("public brand SVG assets (Direction C2 Floating O)", () => {
  const readPublic = (rel: string): string =>
    readFileSync(
      decodeURIComponent(new URL(`../public/brand/${rel}`, import.meta.url).pathname),
      "utf8",
    );

  it("mark.svg uses the finalized Direction C2 paths with #71717A and #111318", () => {
    const svg = readPublic("mark.svg");
    expect(svg).toContain('viewBox="0 0 160 160"');
    expect(svg).toContain(MARK_DESK_BAR);
    expect(svg).toContain(MARK_FLOATING_O);
    expect(svg).toContain('fill="#71717A"');
    expect(svg).toContain(`fill="${MARK_DEFAULT_BRAND_HEX}"`);
  });

  it("wordmark.svg pairs Direction C2 mark with Offdesk typography in 180x32 viewBox", () => {
    const svg = readPublic("wordmark.svg");
    expect(svg).toContain('viewBox="0 0 180 32"');
    expect(svg).toContain(MARK_DESK_BAR);
    expect(svg).toContain(MARK_FLOATING_O);
    expect(svg).toContain("Offdesk");
  });
});

describe("isTerminalBackedThread", () => {
  it("routes hibernated Bots (absent from live terminals) to terminal prompt queue instead of legacy agent-sessions", () => {
    const emptySnapshot = { terminals: [], agent_sessions: [] };
    const hibernatedBot = {
      terminal_id: "term-hib-agy",
      archived_at: null,
      sessions: [],
    };
    expect(
      isTerminalBackedThread(
        { id: "term-hib-agy", agentKind: "antigravity" },
        emptySnapshot,
        [hibernatedBot],
      ),
    ).toBe(true);
    expect(
      isTerminalBackedThread(
        { id: "term-hib-agy", agentKind: "antigravity" },
        null,
        [hibernatedBot],
      ),
    ).toBe(true);
  });

  it("routes structured agent_sessions through sendPromptToLiveTerminal for 0ms optimistic send & WS streaming", () => {
    expect(
      isTerminalBackedThread(
        { id: "structured-acp-1", agentKind: "claude" },
        {
          terminals: [],
          agent_sessions: [
            {
              id: "structured-acp-1",
              machine_id: "m1",
              agent_kind: "claude",
              cwd: "/repo",
              title: "ACP",
              status: "idle",
              auto_run: true,
              last_event_seq: 1,
              created_at_ms: 1_000,
            },
          ],
        },
        [],
      ),
    ).toBe(true);
  });
});

describe("shouldAdvanceHubSnapshotFetchedAt", () => {
  const makeSession = (id: string, status: "idle" | "working" = "idle") => ({
    id,
    machine_id: "m1",
    agent_kind: "claude" as const,
    cwd: "/repo",
    title: id,
    status,
    auto_run: true,
    last_event_seq: 1,
    created_at_ms: 1_000,
  });

  it("advances only for genuine Hub snapshot refreshes and NEVER for local WS-patched agent_sessions arrays", () => {
    const localPatched = new WeakSet<readonly ReturnType<typeof makeSession>[]>();
    const initial = [makeSession("sess-a", "idle"), makeSession("sess-b", "idle")];

    // Initial snapshot from Hub advances fetchedAt
    expect(
      shouldAdvanceHubSnapshotFetchedAt({
        prevSessions: undefined,
        nextSessions: initial,
        localPatchedSessions: localPatched,
      }),
    ).toBe(true);

    // Same reference is a no-op
    expect(
      shouldAdvanceHubSnapshotFetchedAt({
        prevSessions: initial,
        nextSessions: initial,
        localPatchedSessions: localPatched,
      }),
    ).toBe(false);

    // Local WS patch for Session A must NOT advance hubSnapshotFetchedAtMs (would clobber Session B!)
    const wsPatchedForA = [makeSession("sess-a", "working"), initial[1]];
    localPatched.add(wsPatchedForA);
    expect(
      shouldAdvanceHubSnapshotFetchedAt({
        prevSessions: initial,
        nextSessions: wsPatchedForA,
        localPatchedSessions: localPatched,
      }),
    ).toBe(false);

    // Genuine fresh Hub snapshot refresh DOES advance hubSnapshotFetchedAtMs
    const freshFromHub = [makeSession("sess-a", "working"), makeSession("sess-b", "idle")];
    expect(
      shouldAdvanceHubSnapshotFetchedAt({
        prevSessions: wsPatchedForA,
        nextSessions: freshFromHub,
        localPatchedSessions: localPatched,
      }),
    ).toBe(true);
  });
});

describe("formatRewindCheckpointUnavailableReason", () => {
  it("maps every backend checkpoint unavailable reason to clear zh/en messages", () => {
    for (const reason of [
      "not_git_repo",
      "git_locked",
      "no_checkpoint",
      "legacy_pty",
      "node_too_old",
      "offline",
      "unknown_reason",
      null,
    ]) {
      const zh = formatRewindCheckpointUnavailableReason(reason, true);
      const en = formatRewindCheckpointUnavailableReason(reason, false);
      expect(zh.length).toBeGreaterThan(5);
      expect(en.length).toBeGreaterThan(5);
    }
    expect(formatRewindCheckpointUnavailableReason("not_git_repo", true)).toContain("Git");
    expect(formatRewindCheckpointUnavailableReason("git_locked", false)).toContain("locked");
    expect(formatRewindCheckpointUnavailableReason("node_too_old", false)).toContain("old");
  });
});
