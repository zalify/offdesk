import { describe, expect, it } from "vitest";
import type { AgentSessionInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import type { TerminalBot } from "./terminalBotsApi";
import {
  botOwnsThreadId,
  collectDormantPtyTerminalIds,
  dormantPtyTerminalIdForBot,
  isStructuredBot,
  resolveBotActiveThreadId,
} from "./botRuntimeMode";
import {
  deriveAgentMembers,
  stabilizeAgentMembers,
} from "./precisionLiveDerivations";
import { buildLiveItemsFromSnapshot } from "./usePrecisionHubState";
import { buildImInboxRows } from "./imInboxModel";
import {
  filterPullDownResults,
  resolveRecentMobileItems,
} from "./mobilePullDown";
import { resolveAgentThreadId } from "./stackedChatStack";
import {
  collectAgentThreads,
  resolveAgentPrimaryThread,
} from "@/components/PrecisionPixelOffice.web";
import { buildBotSessionTabs } from "@/components/PrecisionBotSessionTabs.web";
import { isTerminalBackedThread } from "@/components/PrecisionLiveBridge.web";

function makeBot(overrides: Partial<TerminalBot> = {}): TerminalBot {
  return {
    id: "bot-1",
    space_id: "sp-1",
    terminal_id: "term-pty-1",
    machine_id: "m1",
    name: "Nova",
    handle: "nova",
    role: "Lead Engineer",
    engine: "claude",
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_100_000,
    machine_online: true,
    reachable: false,
    sleep_state: "active",
    ...overrides,
  };
}

function makeStructuredSession(
  overrides: Partial<AgentSessionInfo> = {},
): AgentSessionInfo {
  return {
    id: "sess-struct-1",
    machine_id: "m1",
    agent_kind: "claude",
    cwd: "/work/webmux",
    title: "Nova",
    status: "idle",
    auto_run: true,
    acp_session_id: "claude-conv-99",
    current_model_id: "claude-opus-5-5::high",
    last_event_seq: 12,
    created_at_ms: 1_700_000_200_000,
    ...overrides,
  };
}

function makeThread(
  overrides: Partial<LocalAgentTaskRecord> = {},
): LocalAgentTaskRecord {
  return {
    id: "sess-struct-1",
    ref: "ODK-1",
    title: "Nova",
    cwd: "/work/webmux",
    machineId: "m1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_700_000_200_000,
    updatedAt: 1_700_000_300_000,
    ...overrides,
  };
}

describe("botRuntimeMode core helpers", () => {
  it("resolves structured session ID as active thread and identifies dormant PTY twin", () => {
    const structuredBot = makeBot({
      runtime_mode: "structured",
      structured_session_id: "sess-struct-1",
      terminal_id: "term-pty-1",
    });
    expect(isStructuredBot(structuredBot)).toBe(true);
    expect(resolveBotActiveThreadId(structuredBot)).toBe("sess-struct-1");
    expect(dormantPtyTerminalIdForBot(structuredBot)).toBe("term-pty-1");
    expect(collectDormantPtyTerminalIds([structuredBot])).toEqual(
      new Set(["term-pty-1"]),
    );
    expect(botOwnsThreadId(structuredBot, "sess-struct-1")).toBe(true);
    expect(botOwnsThreadId(structuredBot, "term-pty-1")).toBe(true);

    const legacyPtyBot = makeBot({
      runtime_mode: undefined,
      structured_session_id: undefined,
      terminal_id: "term-pty-1",
    });
    expect(isStructuredBot(legacyPtyBot)).toBe(false);
    expect(resolveBotActiveThreadId(legacyPtyBot)).toBe("term-pty-1");
    expect(dormantPtyTerminalIdForBot(legacyPtyBot)).toBeNull();
  });
});

describe("deriveAgentMembers with structured runtime mode", () => {
  it("defensively defaults missing runtime_mode to pty and structured_session_id to null", () => {
    const members = deriveAgentMembers([makeBot({ reachable: true })], [], []);
    expect(members).toHaveLength(1);
    expect(members[0]?.runtimeMode).toBe("pty");
    expect(members[0]?.structuredSessionId).toBeNull();
    expect(members[0]?.terminalId).toBe("term-pty-1");
  });

  it("binds structured Bot primary thread to structuredSessionId, drops dormant PTY twin, and reflects agent_session status", () => {
    const bot = makeBot({
      runtime_mode: "structured",
      structured_session_id: "sess-struct-1",
      terminal_id: "term-pty-1",
      reachable: false,
      sessions: [
        { terminal_id: "term-pty-1", created_at: 100 },
        { terminal_id: "term-sub-2", task_ref: "OFF-99", created_at: 200 },
      ],
    });
    const sessions = [makeStructuredSession({ status: "asked" })];
    const members = deriveAgentMembers([bot], [], [], sessions);
    expect(members).toHaveLength(1);
    const m = members[0]!;
    expect(m.runtimeMode).toBe("structured");
    expect(m.structuredSessionId).toBe("sess-struct-1");
    expect(m.terminalId).toBe("sess-struct-1");
    expect(m.sessionIds).toEqual(["sess-struct-1", "term-sub-2"]);
    expect(m.status).toBe("waiting");
    expect(m.waitingCount).toBe(1);
    expect(m.sessionStatuses?.["sess-struct-1"]).toBe("waiting");

    // Idle structured session without PTY terminal stays online/idle, never offline
    const idleMembers = deriveAgentMembers(
      [bot],
      [],
      [],
      [makeStructuredSession({ status: "idle" })],
    );
    expect(idleMembers[0]?.status).toBe("idle");

    // stabilizeAgentMembers detects runtimeMode changes
    const ptyMembers = deriveAgentMembers(
      [makeBot({ runtime_mode: "pty", structured_session_id: null, reachable: true })],
      [],
      [],
      [],
    );
    const stabilized = stabilizeAgentMembers(ptyMembers, idleMembers);
    expect(stabilized[0]).not.toBe(ptyMembers[0]);
    expect(stabilized[0]?.runtimeMode).toBe("structured");
  });
});

describe("Seamless deduplication across Hub state, Inbox, Pull-Down Tray, Stacked Peek, and Tabs", () => {
  it("buildLiveItemsFromSnapshot suppresses dormant PTY twin and inherits Bot spaceId/lastAt on structured session", () => {
    const bot = makeBot({
      runtime_mode: "structured",
      structured_session_id: "sess-struct-1",
      terminal_id: "term-pty-1",
      space_id: "sp-core",
      last_at: 1_700_000_500_000,
    });
    const { liveItems, lastActivityByTerminalId } = buildLiveItemsFromSnapshot({
      snapshot: {
        agent_sessions: [makeStructuredSession()],
        terminals: [
          {
            id: "term-pty-1",
            machine_id: "m1",
            title: "claude",
            cwd: "/work/webmux",
            cols: 120,
            rows: 36,
            reachable: true,
          },
          {
            id: "term-unrelated",
            machine_id: "m1",
            title: "Standalone Chat",
            cwd: "/work/other",
            cols: 120,
            rows: 36,
            reachable: true,
          },
        ],
        agent_runs: [],
        workspace_groups: [],
        side_chats: [],
      },
      bots: [bot],
    });

    const ids = liveItems.map((i) => i.id);
    expect(ids).toContain("sess-struct-1");
    expect(ids).toContain("term-unrelated");
    expect(ids).not.toContain("term-pty-1");

    const boundItem = liveItems.find((i) => i.id === "sess-struct-1");
    expect(boundItem?.spaceId).toBe("sp-core");
    expect(lastActivityByTerminalId.get("sess-struct-1")).toBe(1_700_000_500_000);
  });

  it("buildImInboxRows produces ONE unified Bot row with zero dormant PTY or standalone agent_session duplicates", () => {
    const bot = makeBot({
      runtime_mode: "structured",
      structured_session_id: "sess-struct-1",
      terminal_id: "term-pty-1",
      unread: true,
      last_text: "Ready to ship Wave 3",
      last_role: "assistant",
      last_at: 1_700_000_600_000,
    });
    const [agent] = deriveAgentMembers([bot], [], [], [makeStructuredSession()]);
    const threads: LocalAgentTaskRecord[] = [
      makeThread({ id: "sess-struct-1", title: "claude" }),
      // Even if a stale dormant PTY thread lingers transiently, inbox deduplicates it
      makeThread({ id: "term-pty-1", ref: "ODK-2", title: "Old PTY" }),
      makeThread({ id: "sess-standalone", ref: "ODK-3", title: "Ad-hoc Structured" }),
    ];

    // Also test with a manually-constructed agent where terminalId is still the old PTY id
    const manualAgent = {
      ...agent!,
      terminalId: "term-pty-1",
    };

    for (const candidate of [agent!, manualAgent]) {
      const rows = buildImInboxRows({
        threads,
        agents: [candidate],
        pinnedThreadIds: [],
        isZh: true,
      });
      const novaRows = rows.filter(
        (r) => r.agent?.id === "bot-1" || r.id === "sess-struct-1" || r.id === "term-pty-1",
      );
      expect(novaRows).toHaveLength(1);
      expect(novaRows[0]?.id).toBe("sess-struct-1");
      expect(novaRows[0]?.title).toBe("Nova");
      expect(novaRows[0]?.primary).toBe(true);
      expect(novaRows[0]?.unread).toBe(true);
      expect(rows.some((r) => r.id === "sess-standalone")).toBe(true);
    }
  });

  it("resolves structured Bot across Pull-Down Tray, Stacked Peek, Pixel Office, Session Tabs, and isTerminalBackedThread", () => {
    const bot = makeBot({
      runtime_mode: "structured",
      structured_session_id: "sess-struct-1",
      terminal_id: "term-pty-1",
    });
    const [agent] = deriveAgentMembers([bot], [], [], [makeStructuredSession()]);
    const manualAgent = { ...agent!, terminalId: "term-pty-1" };

    const structuredThread = makeThread({ id: "sess-struct-1", title: "Nova" });
    const dormantPtyThread = makeThread({ id: "term-pty-1", ref: "ODK-2", title: "Nova" });
    const threads = [dormantPtyThread, structuredThread];

    // Desktop/Mobile primary thread resolution
    expect(resolveAgentPrimaryThread(manualAgent, threads)?.id).toBe("sess-struct-1");
    expect(collectAgentThreads(manualAgent, threads).map((t) => t.id)).toEqual([
      "sess-struct-1",
    ]);

    // Stacked Peek Drawer resolution
    expect(resolveAgentThreadId(manualAgent, threads)).toBe("sess-struct-1");

    // Bot Session Tabs exclude dormant PTY twin
    const tabs = buildBotSessionTabs({
      agent: manualAgent,
      bot,
      threads,
      isZh: true,
    });
    expect(tabs.map((t) => t.terminalId)).toEqual(["sess-struct-1"]);
    expect(tabs[0]?.isPrimary).toBe(true);

    // Pull-Down Tray recents & search deduplication
    const recents = resolveRecentMobileItems({
      stored: [{ kind: "thread", id: "sess-struct-1", at: 100 }],
      agents: [manualAgent],
      threads,
    });
    expect(recents).toHaveLength(1);
    expect(recents[0]?.kind).toBe("agent");

    const search = filterPullDownResults({
      query: "Nova",
      agents: [manualAgent],
      threads,
      botGroups: [],
    });
    expect(search.agents.map((a) => a.id)).toEqual(["bot-1"]);
    expect(search.threads).toEqual([]);

    // Structured Bot thread routes through sendPromptToLiveTerminal (/queue/steer)
    // even before snapshot.agent_sessions has synced so sending never splits into hubChat.
    expect(
      isTerminalBackedThread(
        { id: "sess-struct-1", agentKind: "claude" },
        { terminals: [], agent_sessions: [] },
        [bot],
      ),
    ).toBe(true);
  });
});
