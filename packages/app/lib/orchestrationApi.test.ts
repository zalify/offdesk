import { describe, expect, it } from "vitest";
import {
  buildReplyPayload,
  canConfirmPhase,
  formatWaitingDuration,
  goalSpecSections,
  KNOWN_NEEDS_YOU_KINDS,
  needsYouKindLabel,
  orchestrationPhaseLabel,
  sortNeedsYouOldestFirst,
  type GoalSpec,
  type NeedsYouItem,
} from "./orchestrationApi";

describe("orchestrationApi helpers", () => {
  it("sorts NeedsYou items oldest-first without mutating input", () => {
    const items: NeedsYouItem[] = [
      {
        id: "b",
        kind: "run_request",
        title: "newer",
        waiting_since_ms: 2000,
      },
      {
        id: "a",
        kind: "orchestration_question",
        title: "older",
        waiting_since_ms: 1000,
      },
    ];
    const sorted = sortNeedsYouOldestFirst(items);
    expect(sorted.map((i) => i.id)).toEqual(["a", "b"]);
    expect(items.map((i) => i.id)).toEqual(["b", "a"]);
  });

  it("formats waiting durations cleanly", () => {
    expect(formatWaitingDuration(10_000, 10_000)).toBe("0s");
    expect(formatWaitingDuration(10_000, 45_000)).toBe("35s");
    expect(formatWaitingDuration(0, 180_000)).toBe("3m");
    expect(formatWaitingDuration(0, 7_200_000)).toBe("2h");
  });

  it("labels all four NeedsYou kinds", () => {
    expect(needsYouKindLabel("run_request")).toBe("run");
    expect(needsYouKindLabel("terminal_confirmation")).toBe("confirm");
    expect(needsYouKindLabel("bot_question")).toBe("bot");
    expect(needsYouKindLabel("orchestration_question")).toBe("orch");
  });

  it("builds reply payloads for run requests, confirmations, and orchestration questions", () => {
    const runItem: NeedsYouItem = {
      id: "run_request:req-1",
      kind: "run_request",
      title: "worker-1",
      run_id: "run-1",
      request_id: "req-1",
      machine_id: "m-1",
      terminal_id: "t-1",
      waiting_since_ms: 1000,
    };
    expect(
      buildReplyPayload(runItem, { optionId: "opt-yes", deviceId: "dev-1" }),
    ).toEqual({
      kind: "run_request",
      run_id: "run-1",
      request_id: "req-1",
      machine_id: "m-1",
      terminal_id: "t-1",
      option_id: "opt-yes",
      device_id: "dev-1",
    });

    const orchItem: NeedsYouItem = {
      id: "orchestration_question:mail-9",
      kind: "orchestration_question",
      title: "implementer (question)",
      orchestration_id: "orch-1",
      mail_id: "mail-9",
      waiting_since_ms: 1000,
    };
    expect(buildReplyPayload(orchItem, { text: "Proceed with option A" })).toEqual({
      kind: "orchestration_question",
      mail_id: "mail-9",
      text: "Proceed with option A",
    });
  });

  it("enforces Goal Room phase confirmation gate and formats spec sections", () => {
    expect(canConfirmPhase("aligning")).toBe(true);
    expect(canConfirmPhase("review")).toBe(true);
    expect(canConfirmPhase("running")).toBe(false);
    expect(canConfirmPhase("done")).toBe(false);
    expect(canConfirmPhase("cancelled")).toBe(false);
    expect(canConfirmPhase(undefined)).toBe(false);

    expect(orchestrationPhaseLabel("aligning")).toBe("Aligning");
    expect(orchestrationPhaseLabel("review")).toBe("Review");
    expect(orchestrationPhaseLabel(undefined)).toBe("Running");

    expect(goalSpecSections(null)).toEqual([]);
    const spec: GoalSpec = {
      outcome: "Ship Goal Room",
      acceptance_criteria: ["Dual pane", "Confirm gate"],
      scope: ["Hub", "Web"],
      boundaries: ["Backwards compatible"],
      non_goals: ["Mobile"],
      decisions: ["SQLite JSON column"],
      open_questions: [],
    };
    const sections = goalSpecSections(spec);
    expect(sections).toHaveLength(6);
    expect(sections[0]).toEqual({
      key: "acceptance_criteria",
      label: "Acceptance Criteria",
      items: ["Dual pane", "Confirm gate"],
    });
    expect(sections[5].items).toEqual([]);
  });

  it("builds reply payloads for proposed Bot rules and SOULs", () => {
    const base = { title: "经理", waiting_since_ms: 1, bot_id: "bot-1", terminal_id: "t1", machine_id: "m1" };
    const rule: NeedsYouItem = { ...base, id: "bot_rule:r1", kind: "bot_rule", rule_id: "r1" };
    expect(buildReplyPayload(rule, { optionId: "confirm" })).toEqual({
      kind: "bot_rule",
      terminal_id: "t1",
      machine_id: "m1",
      rule_id: "r1",
      bot_id: "bot-1",
      option_id: "confirm",
    });
    const soul: NeedsYouItem = { ...base, id: "bot_soul:bot-1", kind: "bot_soul" };
    const payload = buildReplyPayload(soul, { optionId: "accept" });
    expect(payload).toMatchObject({ kind: "bot_soul", bot_id: "bot-1", option_id: "accept" });
    expect(payload.rule_id).toBeUndefined();
    expect(KNOWN_NEEDS_YOU_KINDS).toContain("bot_rule");
    expect(KNOWN_NEEDS_YOU_KINDS).toContain("bot_soul");
  });
});
