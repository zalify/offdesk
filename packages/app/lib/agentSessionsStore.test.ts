import { beforeEach, describe, expect, it } from "vitest";
import type { BrowserStateSnapshot } from "@offdesk/shared";
import type { TerminalBot } from "./terminalBotsApi";
import {
  mergeAgentSessionLinks,
  recordLocalAgentSession,
  removeLocalAgentSession,
} from "./agentSessionsStore";
import { deriveAgentMembers } from "./precisionLiveDerivations";

function makeBot(overrides: Partial<TerminalBot> = {}): TerminalBot {
  return {
    id: "bot-1",
    space_id: null,
    terminal_id: "term-primary",
    machine_id: "mac-1",
    name: "webmux 开发",
    handle: "webmux",
    role: "全栈开发",
    engine: "claude",
    dossier_version: 1,
    is_manager: false,
    keep_awake: false,
    created_at: 1_000,
    updated_at: 1_000,
    cwd: "/srv/webmux",
    reachable: false,
    machine_online: true,
    sleep_state: "active",
    sessions: [],
    ...overrides,
  };
}

function makeLiveTerm(id: string): BrowserStateSnapshot["terminals"][number] {
  return {
    id,
    machine_id: "mac-1",
    title: "Session",
    cwd: "/srv/webmux",
    cols: 120,
    rows: 40,
    reachable: true,
  };
}

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  (globalThis as unknown as { window?: { localStorage: typeof mockStorage } }).window = {
    localStorage: mockStorage,
  };
  return store;
}

describe("mergeAgentSessionLinks", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it("trusts authoritative Hub sessions array and does not resurrect stale localStorage ghost sessions or destroyed primaries", () => {
    recordLocalAgentSession("bot-1", {
      terminal_id: "term-ghost-deleted-elsewhere",
      task_ref: "OFF-99",
      created_at: 2_000,
    });

    const merged = mergeAgentSessionLinks("bot-1", "term-destroyed-primary", [
      {
        terminal_id: "term-live-sub",
        task_ref: null,
        created_at: 3_000,
      },
    ]);

    expect(merged.map((s) => s.terminal_id)).toEqual(["term-live-sub"]);
  });

  it("falls back to localStorage and primary terminal only when Hub omits sessions (legacy Hub)", () => {
    recordLocalAgentSession("bot-legacy", {
      terminal_id: "term-local-sub",
      task_ref: "ODK-5",
      created_at: 2_500,
    });

    const merged = mergeAgentSessionLinks("bot-legacy", "term-primary", undefined);
    expect(merged.map((s) => s.terminal_id)).toEqual([
      "term-local-sub",
      "term-primary",
    ]);

    removeLocalAgentSession("term-local-sub");
    const afterRemove = mergeAgentSessionLinks("bot-legacy", "term-primary", undefined);
    expect(afterRemove.map((s) => s.terminal_id)).toEqual(["term-primary"]);
  });
});

describe("deriveAgentMembers sleep and live session status", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it("classifies hibernated bots on online machines as idle (with sleepState), not offline", () => {
    const members = deriveAgentMembers(
      [
        makeBot({
          id: "bot-sleep",
          sleep_state: "hibernated",
          reachable: false,
          machine_online: true,
          sessions: [{ terminal_id: "term-primary", created_at: 1_000 }],
        }),
      ],
      [],
      [],
    );

    expect(members).toHaveLength(1);
    expect(members[0].status).toBe("idle");
    expect(members[0].sleepState).toBe("hibernated");
    expect(members[0].machineOnline).toBe(true);
  });

  it("classifies waking bots as working and offline-machine or wake_failed bots as offline", () => {
    const members = deriveAgentMembers(
      [
        makeBot({
          id: "bot-waking",
          sleep_state: "waking",
          reachable: false,
          machine_online: true,
        }),
        makeBot({
          id: "bot-machine-off",
          sleep_state: "hibernated",
          reachable: false,
          machine_online: false,
        }),
        makeBot({
          id: "bot-wake-failed",
          sleep_state: "wake_failed",
          reachable: false,
          machine_online: true,
        }),
      ],
      [],
      [],
    );

    expect(members.map((m) => [m.id, m.status])).toEqual([
      ["bot-waking", "working"],
      ["bot-machine-off", "offline"],
      ["bot-wake-failed", "offline"],
    ]);
  });

  it("keeps a bot idle when its primary terminal died but a live sub-session is running, and offline when no session is live", () => {
    const withLiveSub = deriveAgentMembers(
      [
        makeBot({
          id: "bot-live-sub",
          terminal_id: "term-dead-primary",
          sleep_state: "active",
          reachable: false,
          machine_online: true,
          sessions: [{ terminal_id: "term-live-sub", created_at: 2_000 }],
        }),
      ],
      [],
      [makeLiveTerm("term-live-sub")],
    );
    expect(withLiveSub[0].status).toBe("idle");
    expect(withLiveSub[0].sessionIds).toEqual(["term-live-sub"]);

    const withDeadSub = deriveAgentMembers(
      [
        makeBot({
          id: "bot-all-dead",
          terminal_id: "term-dead-primary",
          sleep_state: "active",
          reachable: false,
          machine_online: true,
          sessions: [{ terminal_id: "term-dead-sub", created_at: 2_000 }],
        }),
      ],
      [],
      [],
    );
    expect(withDeadSub[0].status).toBe("offline");
  });
});
