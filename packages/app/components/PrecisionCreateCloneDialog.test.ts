import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const DIALOG_SRC = readFileSync(
  resolve(__dirname, "./PrecisionCreateCloneDialog.web.tsx"),
  "utf8",
);
const BRIDGE_SRC = readFileSync(
  resolve(__dirname, "./PrecisionLiveBridge.web.tsx"),
  "utf8",
);
const HUB_STATE_SRC = readFileSync(
  resolve(__dirname, "../lib/usePrecisionHubState.ts"),
  "utf8",
);

describe("Unified structured Clone (分身) architecture", () => {
  it("exposes both blank and context-carrying clone modes via ODK-UI primitives", () => {
    expect(DIALOG_SRC).toContain("全新空白分身");
    expect(DIALOG_SRC).toContain("带上下文分身");
    expect(DIALOG_SRC).toContain("precision-clone-mode-blank");
    expect(DIALOG_SRC).toContain("precision-clone-mode-context");
    expect(DIALOG_SRC).not.toMatch(/<(?:button|input|textarea|select)\b/);
  });

  it("creates structured agent_sessions (never legacy PTY startSideChat/startAgentRun) for clones", () => {
    expect(BRIDGE_SRC).toContain("PrecisionCreateCloneDialog");
    expect(BRIDGE_SRC).toContain("openCreateCloneDialog");
    expect(BRIDGE_SRC).not.toContain("startSideChat(");
    expect(BRIDGE_SRC).toContain("分身说做完了，等你确认");
    expect(BRIDGE_SRC).not.toContain("支线说做完了，等你确认");

    // startAgentSession must create structured sessions via createBotSession
    const startBlock = HUB_STATE_SRC.slice(
      HUB_STATE_SRC.indexOf("const startAgentSession = useCallback("),
      HUB_STATE_SRC.indexOf("const handoffThreadToAgent = useCallback("),
    );
    expect(startBlock).toContain("createBotSession(");
    expect(startBlock).not.toContain("startAgentRun(");

    // deleteThread and renameThread must handle structured agent_sessions cleanly
    const deleteBlock = HUB_STATE_SRC.slice(
      HUB_STATE_SRC.indexOf("const deleteThread = useCallback("),
      HUB_STATE_SRC.indexOf("const deleteThread = useCallback(") + 3200,
    );
    expect(deleteBlock).toContain("deleteBotSession(");
    const renameBlock = HUB_STATE_SRC.slice(
      HUB_STATE_SRC.indexOf("const renameThread = useCallback("),
      HUB_STATE_SRC.indexOf("const deleteThread = useCallback("),
    );
    expect(renameBlock).toContain("renameBotSession(");
  });
});
