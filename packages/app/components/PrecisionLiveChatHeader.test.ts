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
});
