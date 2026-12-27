// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIALOG_SRC = fs.readFileSync(
  path.resolve(HERE, "./PrecisionCreateCloneDialog.web.tsx"),
  "utf8",
);
const BRIDGE_SRC = fs.readFileSync(
  path.resolve(HERE, "./PrecisionLiveBridge.web.tsx"),
  "utf8",
);
const HUB_STATE_SRC = fs.readFileSync(
  path.resolve(HERE, "../lib/usePrecisionHubState.ts"),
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
