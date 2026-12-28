import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AGENT_AVATARS, buildAnimatedAgentAvatarParts } from "@/lib/agentAvatars";
import { AgentPortrait, resolveAgentPortraitMood } from "./AgentPortrait.web";

const SAMPLE_CUSTOM_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("resolveAgentPortraitMood", () => {
  it("returns thinking for working or waking agents", () => {
    expect(resolveAgentPortraitMood({ status: "working" })).toBe("thinking");
    expect(resolveAgentPortraitMood({ status: "idle", sleepState: "waking" })).toBe("thinking");
  });

  it("returns approval for waiting status or positive waitingCount and prioritizes approval over working", () => {
    expect(resolveAgentPortraitMood({ status: "waiting" })).toBe("approval");
    expect(resolveAgentPortraitMood({ status: "idle", waitingCount: 2 })).toBe("approval");
    expect(
      resolveAgentPortraitMood({ status: "working", sleepState: "waking", waitingCount: 1 }),
    ).toBe("approval");
  });

  it("returns idle by default when inactive", () => {
    expect(resolveAgentPortraitMood({})).toBe("idle");
    expect(resolveAgentPortraitMood({ status: "idle", waitingCount: 0 })).toBe("idle");
    expect(resolveAgentPortraitMood({ status: "offline", sleepState: "hibernated" })).toBe("idle");
  });

  it("forces static in preview mode unless an explicit mood override is supplied", () => {
    expect(
      resolveAgentPortraitMood({ status: "working" }, { isPreview: true }),
    ).toBe("static");
    expect(
      resolveAgentPortraitMood({ status: "waiting", waitingCount: 3 }, { isPreview: true }),
    ).toBe("static");
    expect(
      resolveAgentPortraitMood({ status: "idle" }, { isPreview: true, mood: "thinking" }),
    ).toBe("thinking");
  });

  it("honors explicit mood overrides", () => {
    expect(resolveAgentPortraitMood({ status: "working" }, { mood: "idle" })).toBe("idle");
    expect(resolveAgentPortraitMood({ status: "idle" }, { mood: "approval" })).toBe("approval");
    expect(resolveAgentPortraitMood({ status: "waiting" }, { mood: "static" })).toBe("static");
  });
});

describe("buildAnimatedAgentAvatarParts", () => {
  const NO_CIRCULAR_EYE_IDS = new Set(["support", "hr"]);
  const SINGLE_EYE_IDS = new Set(["design", "marketing"]);

  it("separates the stationary desk bar and preserves valid SVG markup for all 20 built-in avatars", () => {
    expect(AGENT_AVATARS).toHaveLength(20);

    for (const avatar of AGENT_AVATARS) {
      const parts = buildAnimatedAgentAvatarParts(avatar.body);

      // Every built-in avatar keeps the bottom desk bar in `desk` and removes it from `headAndProp`
      expect(parts.desk, `${avatar.id} desk`).toBe(
        '<rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>',
      );
      expect(parts.headAndProp, `${avatar.id} headAndProp should not duplicate desk`).not.toContain(
        'y="52"',
      );

      // Stripping added classes and re-attaching the desk reproduces the exact original body
      const reconstructed =
        parts.headAndProp
          .replace(/ class="odk-avatar-(?:eye|pupil)"/g, "") + parts.desk;
      expect(reconstructed, `${avatar.id} round-trip`).toBe(avatar.body);

      const eyeCount = (parts.headAndProp.match(/class="odk-avatar-eye"/g) ?? []).length;
      const pupilCount = (parts.headAndProp.match(/class="odk-avatar-pupil"/g) ?? []).length;

      if (NO_CIRCULAR_EYE_IDS.has(avatar.id)) {
        expect(eyeCount, `${avatar.id} eyes`).toBe(0);
        expect(pupilCount, `${avatar.id} pupils`).toBe(0);
      } else if (SINGLE_EYE_IDS.has(avatar.id)) {
        expect(eyeCount, `${avatar.id} eyes`).toBe(1);
        expect(pupilCount, `${avatar.id} pupils`).toBe(1);
      } else {
        expect(eyeCount, `${avatar.id} eyes`).toBe(2);
        expect(pupilCount, `${avatar.id} pupils`).toBe(2);
      }
    }
  });

  it("never mis-tags prop circles above the face (writing nib, security keyhole, finance coin, etc.)", () => {
    const withProps = ["writing", "qa", "security", "finance", "translate", "research", "schedule", "night"];
    for (const id of withProps) {
      const avatar = AGENT_AVATARS.find((a) => a.id === id);
      expect(avatar).toBeDefined();
      const parts = buildAnimatedAgentAvatarParts(avatar!.body);
      expect((parts.headAndProp.match(/class="odk-avatar-eye"/g) ?? []).length, id).toBe(2);
      expect((parts.headAndProp.match(/class="odk-avatar-pupil"/g) ?? []).length, id).toBe(2);
    }
  });
});

describe("AgentPortrait SSR rendering", () => {
  it("renders lightweight <img> when idle or in preview (static) mode", () => {
    const idleHtml = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a1", name: "Dev Bot", role: "engineer", status: "idle" },
      }),
    );
    expect(idleHtml).toContain("<img ");
    expect(idleHtml).not.toContain("<svg");
    expect(idleHtml).toContain('data-avatar="dev"');
    expect(idleHtml).toContain('data-mood="idle"');

    const previewHtml = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a1", name: "Dev Bot", role: "engineer", status: "working" },
        preview: "product",
      }),
    );
    expect(previewHtml).toContain("<img ");
    expect(previewHtml).not.toContain("<svg");
    expect(previewHtml).toContain('data-avatar="product"');
    expect(previewHtml).toContain('data-mood="static"');
  });

  it("renders animated inline SVG with Grokbot layers when thinking", () => {
    const html = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a2", name: "Dev Bot", role: "engineer", status: "working" },
      }),
    );
    expect(html).toContain("<svg ");
    expect(html).toContain('viewBox="0 0 64 64"');
    expect(html).toContain('data-avatar="dev"');
    expect(html).toContain('data-mood="thinking"');
    expect(html).toContain("odk-avatar-thinking");
    expect(html).toContain("odk-avatar-head");
    expect(html).toContain("odk-avatar-desk");
    expect(html).toContain("odk-avatar-eye");
    expect(html).toContain("odk-avatar-pupil");
    expect(html.match(/class="odk-avatar-hand"/g)).toHaveLength(2);
    // Nothing goes round it
    expect(html).not.toContain("odk-avatar-ring");
  });

  it("renders animated inline SVG in approval mood when waiting or waitingCount > 0", () => {
    const html = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a3", name: "Ops Bot", role: "ops", status: "idle", waitingCount: 1 },
      }),
    );
    expect(html).toContain("<svg ");
    expect(html).toContain('data-avatar="ops"');
    expect(html).toContain('data-mood="approval"');
    expect(html).toContain("odk-avatar-approval");
    expect(html).toContain("odk-avatar-head");
    expect(html).toContain("odk-avatar-desk");
    expect(html).not.toContain("odk-avatar-ring");
  });

  it("animates custom uploaded avatar images and rings them only while they wait for an answer", () => {
    const thinkingHtml = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a4", name: "Custom Bot", status: "working" },
        previewImageUrl: SAMPLE_CUSTOM_PNG,
        mood: "thinking",
      }),
    );
    expect(thinkingHtml).toContain('data-avatar="custom"');
    expect(thinkingHtml).toContain('data-mood="thinking"');
    expect(thinkingHtml).toContain("<img ");
    expect(thinkingHtml).toContain("odk-avatar-img-thinking");
    expect(thinkingHtml).not.toContain("odk-avatar-ring");

    const approvalHtml = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a4", name: "Custom Bot", status: "waiting" },
        previewImageUrl: SAMPLE_CUSTOM_PNG,
        mood: "approval",
      }),
    );
    expect(approvalHtml).toContain('data-avatar="custom"');
    expect(approvalHtml).toContain('data-mood="approval"');
    expect(approvalHtml).toContain("odk-avatar-img-approval");
  });

  it("draws an Agent of the glass set as a picture with eyes behind the desk, moving by what it does", () => {
    const glass = (mood?: "thinking" | "approval") =>
      renderToStaticMarkup(
        createElement(AgentPortrait, {
          agent: { id: "a5", name: "开发助手", status: "idle" },
          previewSet: "glass",
          mood,
        }),
      );
    const still = glass();
    expect(still).toContain('data-avatar="glass:sphere-blue"');
    expect(still).toContain('data-state="static"');
    expect(still).toContain("odk-glass-desk");
    expect(still.match(/odk-glass-eye/g)).toHaveLength(2);
    expect(still).not.toContain("odk-avatar-head");
    expect(glass("thinking")).toContain('data-state="working"');
    expect(glass("approval")).toContain('data-state="asking"');

    // A picked character, and a picture of the Agent's own over any set
    const picked = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a5", name: "开发助手" },
        previewSet: "glass",
        previewGlass: "clover-violet",
      }),
    );
    expect(picked).toContain('data-avatar="glass:clover-violet"');
    const own = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a5", name: "开发助手" },
        previewSet: "glass",
        previewImageUrl: SAMPLE_CUSTOM_PNG,
      }),
    );
    expect(own).toContain('data-avatar="custom"');
  });

  it("draws an Agent of the bloub set with SSR fallback and maps status/sleepState cleanly", () => {
    const bloub = (
      mood?: "idle" | "thinking" | "approval" | "static",
      sleepState?: string | null,
    ) =>
      renderToStaticMarkup(
        createElement(AgentPortrait, {
          agent: { id: "a6", name: "开发助手", status: "idle", sleepState },
          previewSet: "bloub",
          mood,
        }),
      );
    const still = bloub();
    expect(still).toContain('data-avatar="bloub:cloud"');
    expect(still).toContain('data-bloub-material="flat"');
    expect(still).toContain('data-bloub-color="blue"');
    expect(still).toContain('data-state="static"');
    expect(bloub("thinking")).toContain('data-state="working"');
    expect(bloub("approval")).toContain('data-state="asking"');
    expect(bloub("idle", "hibernated")).toContain('data-state="sleeping"');

    const picked = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a6", name: "开发助手" },
        previewSet: "bloub",
        previewBloub: { shape: "ghost", material: "sticker", color: "purple", expression: "smile" },
      }),
    );
    expect(picked).toContain('data-avatar="bloub:ghost"');
    expect(picked).toContain('data-bloub-material="sticker"');
    expect(picked).toContain('data-bloub-color="purple"');
    expect(picked).toContain('data-bloub-expression="smile"');

    const own = renderToStaticMarkup(
      createElement(AgentPortrait, {
        agent: { id: "a6", name: "开发助手" },
        previewSet: "bloub",
        previewImageUrl: SAMPLE_CUSTOM_PNG,
      }),
    );
    expect(own).toContain('data-avatar="custom"');
  });
});
