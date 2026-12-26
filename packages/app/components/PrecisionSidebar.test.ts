import { describe, expect, it } from "vitest";
import type { ImInboxRow } from "@/lib/imInboxModel";
import { glanceRows } from "./PrecisionSidebar.web";

const row = (id: string, lastActivityMs: number, extra: Partial<ImInboxRow> = {}) =>
  ({ id, kind: "thread", needsApproval: false, working: false, lastActivityMs, ...extra }) as ImInboxRow;

describe("glanceRows", () => {
  it("keeps who waits, then who works, the newest first", () => {
    const rows = [
      row("idle", 9),
      row("old-work", 1, { working: true }),
      row("work", 5, { working: true }),
      row("asks", 2, { needsApproval: true }),
      row("asks-late", 3, { needsApproval: true, working: true }),
      row("group", 8, { kind: "group", working: true }),
    ];
    expect(glanceRows(rows).map((r) => r.id)).toEqual(["asks-late", "asks", "work", "old-work"]);
  });
});
