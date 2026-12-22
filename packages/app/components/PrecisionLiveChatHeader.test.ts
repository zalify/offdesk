// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "PrecisionLiveChatHeader.web.tsx"),
  "utf8",
) as string;

describe("PrecisionLiveChatHeader", () => {
  it("renders the chat runtime switch once (in the right-hand action group)", () => {
    const count = SRC.split('data-testid="precision-header-switch-runtime-btn"').length - 1;
    expect(count).toBe(1);
  });

  it("offers a Terminal / Chat switch for the main view when the conversation has a terminal", () => {
    expect(SRC).toContain('data-testid="precision-main-view-switch"');
    expect(SRC).toContain('onSelectMainView("terminal")');
    expect(SRC).toContain('onSelectMainView("chat")');
  });
});

describe("PrecisionLiveChatHeader 重载对话 (OFF-197)", () => {
  it("shows the reload button only when the conversation can be reloaded", () => {
    expect(SRC).toContain('data-testid="precision-header-reload-btn"');
    expect(SRC).toContain("if (!reload.shown) return null;");
  });

  it("disables it while the agent answers or a reload runs, saying why", () => {
    expect(SRC).toContain("disabled={reloadRunning || Boolean(reload.disabledReason)}");
    expect(SRC).toContain("reload.disabledReason ??");
  });
});
