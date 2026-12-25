import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TestProviders } from "@/lib/testProviders";
import { resolveAgentEditSaveOrder } from "./PrecisionAgentDialogs.web";
import {
  matchesArchiveHandleConfirmation,
  PrecisionArchiveBotDialog,
} from "./PrecisionArchiveBotDialog.web";
import { PrecisionForkBotDialog } from "./PrecisionForkBotDialog.web";
import { PrecisionAgentWorkspace } from "./PrecisionAgentWorkspace.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionPixelOffice } from "./PrecisionPixelOffice.web";

const MANAGER_AGENT: PrecisionAgentMember = {
  id: "bot-mgr",
  terminalId: "term-mgr",
  machineId: "mac-1",
  name: "AGY 运营",
  handle: "agy",
  role: "Kitik Space Manager",
  isManager: true,
  status: "idle",
  spaceId: "space-kitik",
};

const WORKER_AGENT: PrecisionAgentMember = {
  id: "bot-worker",
  terminalId: "term-worker",
  machineId: "mac-1",
  name: "Worker Bot",
  handle: "wrk",
  role: "Executor",
  isManager: false,
  status: "idle",
  spaceId: "space-kitik",
};

describe("resolveAgentEditSaveOrder", () => {
  it("only runs profile save when Space did not change", () => {
    expect(
      resolveAgentEditSaveOrder({
        prevIsManager: false,
        nextIsManager: true,
        spaceChanged: false,
      }),
    ).toEqual(["profile"]);
    expect(
      resolveAgentEditSaveOrder({
        prevIsManager: true,
        nextIsManager: false,
        spaceChanged: false,
      }),
    ).toEqual(["profile"]);
  });

  it("moves Space BEFORE promoting to Manager so old Space manager is never stripped", () => {
    expect(
      resolveAgentEditSaveOrder({
        prevIsManager: false,
        nextIsManager: true,
        spaceChanged: true,
      }),
    ).toEqual(["moveSpace", "profile"]);
  });

  it("clears Manager BEFORE moving Space so moving into a Space with a Manager succeeds", () => {
    expect(
      resolveAgentEditSaveOrder({
        prevIsManager: true,
        nextIsManager: false,
        spaceChanged: true,
      }),
    ).toEqual(["profile", "moveSpace"]);
  });

  it("runs profile then moveSpace when Manager status is unchanged", () => {
    expect(
      resolveAgentEditSaveOrder({
        prevIsManager: false,
        nextIsManager: false,
        spaceChanged: true,
      }),
    ).toEqual(["profile", "moveSpace"]);
    expect(
      resolveAgentEditSaveOrder({
        prevIsManager: true,
        nextIsManager: true,
        spaceChanged: true,
      }),
    ).toEqual(["profile", "moveSpace"]);
  });
});

describe("Agent Manager badges", () => {
  it("renders Manager badge in PrecisionAgentWorkspace only when agent.isManager is true", () => {
    const managerHtml = renderToStaticMarkup(
      createElement(
        TestProviders,
        null,
        createElement(PrecisionAgentWorkspace, {
          agent: MANAGER_AGENT,
          agents: [MANAGER_AGENT, WORKER_AGENT],
          threads: [],
          onOpenThread: () => {},
          onStartNewSession: () => {},
        }),
      ),
    );
    expect(managerHtml).toContain("agent-workspace-manager-badge");
    expect(managerHtml).toContain("Manager");

    const workerHtml = renderToStaticMarkup(
      createElement(
        TestProviders,
        null,
        createElement(PrecisionAgentWorkspace, {
          agent: WORKER_AGENT,
          agents: [MANAGER_AGENT, WORKER_AGENT],
          threads: [],
          onOpenThread: () => {},
          onStartNewSession: () => {},
        }),
      ),
    );
    expect(workerHtml).not.toContain("agent-workspace-manager-badge");
  });

  it("renders Manager badge in PrecisionPixelOffice roster only for Manager agents", () => {
    const html = renderToStaticMarkup(
      createElement(
        TestProviders,
        null,
        createElement(PrecisionPixelOffice, {
          agents: [MANAGER_AGENT, WORKER_AGENT],
          threads: [],
          onOpenAgentChat: () => {},
          onOpenAgentWorkspace: () => {},
        }),
      ),
    );
    expect(html).toContain("pixel-office-manager-badge-bot-mgr");
    expect(html).not.toContain("pixel-office-manager-badge-bot-worker");
  });

  it("renders inline rename button on each Agent chat card when onRenameThread is provided", () => {
    const html = renderToStaticMarkup(
      createElement(
        TestProviders,
        null,
        createElement(PrecisionAgentWorkspace, {
          agent: {
            ...WORKER_AGENT,
            terminalId: "term-1",
            sessionIds: ["term-1", "term-2"],
          },
          agents: [WORKER_AGENT],
          threads: [
            {
              id: "term-1",
              ref: "ODK-22",
              title: "自动回复 · New chat",
              cwd: "/home/chareice",
              machineId: "m-1",
              agentKind: "antigravity",
              status: "in-progress",
              createdAt: 1000,
              updatedAt: 2000,
            },
            {
              id: "term-2",
              ref: "ODK-39",
              title: "自动回复 · New chat",
              cwd: "/home/chareice",
              machineId: "m-1",
              agentKind: "antigravity",
              status: "not-started",
              createdAt: 500,
              updatedAt: 1500,
            },
          ],
          onOpenThread: () => {},
          onRenameThread: () => {},
          onStartNewSession: () => {},
        }),
      ),
    );
    expect(html).toContain('data-testid="agent-session-rename-term-1"');
    expect(html).toContain('data-testid="agent-session-rename-term-2"');
  });
});

describe("Safe Bot Archive confirmation & Fork Clone dialog", () => {
  it("matches typed handle with or without leading @ and case-insensitively", () => {
    expect(matchesArchiveHandleConfirmation("bot-6867", "bot-6867")).toBe(true);
    expect(matchesArchiveHandleConfirmation("@bot-6867", "bot-6867")).toBe(true);
    expect(matchesArchiveHandleConfirmation("  @BOT-6867 ", "bot-6867")).toBe(true);
    expect(matchesArchiveHandleConfirmation("wrong", "bot-6867")).toBe(false);
    expect(matchesArchiveHandleConfirmation("", "bot-6867")).toBe(false);
  });

  it("renders PrecisionArchiveBotDialog and PrecisionForkBotDialog components cleanly", () => {
    // Verify exported components & props compile and render cleanly when closed/open
    const closedArchiveHtml = renderToStaticMarkup(
      createElement(
        TestProviders,
        null,
        createElement(PrecisionArchiveBotDialog, {
          open: false,
          onOpenChange: () => {},
          agent: {
            ...WORKER_AGENT,
            handle: "bot-6867",
            embedSessionCount: 3,
            activeRoutineCount: 1,
          },
          onConfirmArchive: async () => {},
        }),
      ),
    );
    expect(closedArchiveHtml).toBe("");

    const closedForkHtml = renderToStaticMarkup(
      createElement(
        TestProviders,
        null,
        createElement(PrecisionForkBotDialog, {
          target: null,
          onOpenChange: () => {},
          onSubmit: async () => {},
        }),
      ),
    );
    expect(closedForkHtml).toBe("");
  });
});
