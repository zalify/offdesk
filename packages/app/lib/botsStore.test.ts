import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./terminalBotsApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./terminalBotsApi")>();
  return {
    ...actual,
    listTerminalBots: vi.fn(),
  };
});

import { applyBotSleepStateChanged, getTerminalBotsSnapshot, refreshBots } from "./botsStore";
import { listTerminalBots, type TerminalBot } from "./terminalBotsApi";

const listMock = vi.mocked(listTerminalBots);

function makeBot(patch: Partial<TerminalBot> & { id: string; terminal_id: string }): TerminalBot {
  return {
    space_id: "s1",
    machine_id: "m1",
    name: "ann",
    handle: "ann",
    role: "",
    created_at: 1,
    updated_at: 1,
    reachable: true,
    machine_online: true,
    sleep_state: "active",
    ...patch,
  };
}

describe("botsStore.applyBotSleepStateChanged", () => {
  beforeEach(() => {
    listMock.mockReset();
  });

  it("applies hibernated / waking / active transitions immediately before refresh resolves", async () => {
    const initial = makeBot({ id: "b1", terminal_id: "t1", sleep_state: "active", reachable: true });
    listMock.mockResolvedValueOnce([initial]);
    await refreshBots();

    let resolveHibernateRefresh!: (bots: TerminalBot[]) => void;
    listMock.mockImplementationOnce(
      () =>
        new Promise<TerminalBot[]>((resolve) => {
          resolveHibernateRefresh = resolve;
        }),
    );

    applyBotSleepStateChanged({
      bot_id: "b1",
      sleep_state: "hibernated",
      hibernated_at: 123456,
    });

    expect(getTerminalBotsSnapshot()[0]).toMatchObject({
      id: "b1",
      sleep_state: "hibernated",
      hibernated_at: 123456,
      reachable: false,
    });
    expect(listMock).toHaveBeenCalledTimes(2);

    resolveHibernateRefresh([{ ...initial, sleep_state: "hibernated", hibernated_at: 123456, reachable: false }]);
    await new Promise((r) => setTimeout(r, 0));

    listMock.mockResolvedValueOnce([{ ...initial, sleep_state: "active", hibernated_at: null, reachable: true }]);
    applyBotSleepStateChanged({
      bot_id: "b1",
      sleep_state: "active",
      hibernated_at: null,
    });
    expect(getTerminalBotsSnapshot()[0]).toMatchObject({
      id: "b1",
      sleep_state: "active",
      hibernated_at: null,
      reachable: true,
    });
  });
});
