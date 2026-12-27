import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SECOND_BRAIN_CONFIG,
  type ConsultProgressEvent,
  type SecondBrainConfig,
} from "@/lib/consultApi";
import {
  ingestConsultProgress,
  resetConsultProgressStore,
} from "@/lib/consultProgressStore";
import {
  buildSecondBrainConfigFromForm,
  isSecondBrainFormDirty,
  secondBrainConfigToFormState,
  SecondBrainSettingsCard,
} from "./SecondBrainSettingsCard.web";
import {
  ConsultStatusPill,
  formatConsultPillHeadline,
  shouldRenderConsultStatusPill,
} from "./ConsultStatusPill.web";

describe("SecondBrainSettingsCard helpers", () => {
  it("converts config to form state and back cleanly with unlimited caps", () => {
    const cfg: SecondBrainConfig = {
      mode: "manual",
      sensitivity: "balanced",
      preferred: [
        { engine: "codex", model: "gpt-6.3-astra" },
        { engine: "claude" },
      ],
      effort: "xhigh",
      allow_fallback: false,
      max_per_task: 0,
      daily_limit: 0,
    };

    const form = secondBrainConfigToFormState(cfg);
    expect(form).toEqual({
      mode: "manual",
      sensitivity: "balanced",
      effort: "xhigh",
      preferredText: "codex:gpt-6.3-astra, claude",
      allowFallback: false,
    });

    expect(buildSecondBrainConfigFromForm(form)).toEqual(cfg);
    expect(isSecondBrainFormDirty(form, cfg)).toBe(false);
  });

  it("clears legacy numeric limits when saving from the simplified card", () => {
    const legacySaved: SecondBrainConfig = {
      mode: "auto",
      effort: "high",
      preferred: [],
      allow_fallback: true,
      max_per_task: 1,
      daily_limit: 20,
    };
    const form = secondBrainConfigToFormState(legacySaved);
    const built = buildSecondBrainConfigFromForm(form);
    expect(built.max_per_task).toBe(0);
    expect(built.daily_limit).toBe(0);
  });

  it("detects dirty state accurately and ignores trivial whitespace", () => {
    const saved: SecondBrainConfig = {
      ...DEFAULT_SECOND_BRAIN_CONFIG,
      preferred: [{ engine: "codex", model: "gpt-6.3-astra" }],
    };
    const sameForm = {
      ...secondBrainConfigToFormState(saved),
      preferredText: "  codex:gpt-6.3-astra  ",
    };
    expect(isSecondBrainFormDirty(sameForm, saved)).toBe(false);

    const changedForm = { ...sameForm, effort: "xhigh" as const };
    expect(isSecondBrainFormDirty(changedForm, saved)).toBe(true);

    const changedSensitivity = {
      ...sameForm,
      sensitivity: "conservative" as const,
    };
    expect(isSecondBrainFormDirty(changedSensitivity, saved)).toBe(true);
  });

  it("renders initial loading card markup without throwing", () => {
    const html = renderToStaticMarkup(
      React.createElement(SecondBrainSettingsCard, { isZh: true }),
    );
    expect(html).toContain("second-brain-settings-card");
    expect(html).toContain("第二大脑");
  });
});

describe("ConsultStatusPill", () => {
  beforeEach(() => {
    resetConsultProgressStore();
  });

  const baseEvent: ConsultProgressEvent = {
    type: "consult_progress",
    request_id: "req-100",
    terminal_id: "term-1",
    bot_id: "bot-1",
    phase: "started",
    engine: "codex",
    model: "gpt-6.3-astra",
    effort: "high",
    duration_ms: 0,
    recommendation: null,
    blind_spots_count: 0,
    skip_reason: null,
    error: null,
  };

  it("stays 100% quiet for skipped events and empty state", () => {
    expect(shouldRenderConsultStatusPill(null)).toBe(false);
    expect(
      shouldRenderConsultStatusPill({ ...baseEvent, phase: "skipped" }),
    ).toBe(false);

    ingestConsultProgress({
      ...baseEvent,
      phase: "skipped",
      skip_reason: "simple_task",
    });
    const html = renderToStaticMarkup(
      React.createElement(ConsultStatusPill, {
        terminalId: "term-1",
        botId: "bot-1",
        isZh: true,
      }),
    );
    expect(html).toBe("");
  });

  it("renders started, completed, and failed capsules cleanly", () => {
    expect(formatConsultPillHeadline(baseEvent, true)).toBe(
      "正在邀请 Codex · High 一起思考…",
    );

    ingestConsultProgress(baseEvent);
    const startedHtml = renderToStaticMarkup(
      React.createElement(ConsultStatusPill, {
        terminalId: "term-1",
        botId: "bot-1",
        isZh: true,
        eventOverride: baseEvent,
      }),
    );
    expect(startedHtml).toContain('data-phase="started"');
    expect(startedHtml).toContain("正在邀请 Codex · High 一起思考…");

    const completed: ConsultProgressEvent = {
      ...baseEvent,
      phase: "completed",
      duration_ms: 38_000,
      blind_spots_count: 3,
      recommendation: "Watch for race condition on reconnect.",
    };
    expect(formatConsultPillHeadline(completed, true)).toBe(
      "已与 Codex 联合思考 · 38s · 3 个盲点",
    );
    ingestConsultProgress(completed);
    const completedHtml = renderToStaticMarkup(
      React.createElement(ConsultStatusPill, {
        terminalId: "term-1",
        botId: "bot-1",
        isZh: true,
        eventOverride: completed,
      }),
    );
    expect(completedHtml).toContain('data-phase="completed"');
    expect(completedHtml).toContain("已与 Codex 联合思考 · 38s · 3 个盲点");

    const failed: ConsultProgressEvent = {
      ...baseEvent,
      request_id: "req-101",
      phase: "failed",
      error: "Provider timeout",
    };
    ingestConsultProgress(failed);
    const failedHtml = renderToStaticMarkup(
      React.createElement(ConsultStatusPill, {
        terminalId: "term-1",
        botId: "bot-1",
        isZh: true,
        eventOverride: failed,
      }),
    );
    expect(failedHtml).toContain('data-phase="failed"');
    expect(failedHtml).toContain("Provider timeout");
  });
});
