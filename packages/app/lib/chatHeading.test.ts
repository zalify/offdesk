import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { chatHeading } from "./chatHeading";

const thread = (title: string, more: Partial<LocalAgentTaskRecord> = {}): LocalAgentTaskRecord => ({
  id: "t1",
  ref: "ODK-1",
  title,
  cwd: "/Users/dev/acme",
  machineId: "m1",
  agentKind: "claude",
  status: "in-progress",
  createdAt: 1,
  updatedAt: 1,
  ...more,
});
const agent = {
  id: "dev",
  name: "Acme Dev",
  terminalId: "own",
  sessionIds: ["own", "t1"],
  sessionTaskRefs: {},
};

describe("chatHeading", () => {
  it("names a task, with its number and whose it is under it", () => {
    for (const heading of [
      chatHeading({ thread: thread("ACM-12 · Fix the cart"), agent, isZh: false }),
      chatHeading({ thread: thread("Fix the cart"), agent, displayRef: "ACM-12", isZh: false }),
      chatHeading({
        thread: thread("Fix the cart"),
        agent: { ...agent, sessionTaskRefs: { t1: "ACM-12" } },
        isZh: false,
      }),
    ]) {
      expect(heading).toEqual({
        title: "Fix the cart",
        isPrimary: false,
        taskRef: "ACM-12",
        agentName: "Acme Dev",
        place: null,
      });
    }
  });

  it("gives an agent's own chat the agent's name, whatever its terminal is called", () => {
    for (const title of ["Acme Dev", "agy --conversation 4 ~/p/acme", "", "Main line"]) {
      expect(chatHeading({ thread: thread(title, { id: "own" }), agent, isZh: true })).toEqual({
        title: "Acme Dev",
        isPrimary: true,
        taskRef: null,
        agentName: null,
        place: null,
      });
    }
  });

  it("with no agent, says what runs there and in which folder", () => {
    const heading = (title: string, displayRef?: string) =>
      chatHeading({ thread: thread(title), agent: null, displayRef, isZh: true });
    expect(heading("Fix the cart")).toMatchObject({
      title: "Fix the cart",
      agentName: null,
      place: "Claude Code · acme",
    });
    expect(heading("").title).toBe("新对话");
    // The number is said once
    expect(heading("ACM-12 Fix the cart", "ACM-12").taskRef).toBeNull();
    expect(heading("Fix the cart", "ACM-12").taskRef).toBe("ACM-12");
  });
});
