import { describe, expect, it } from "vitest";
import {
  linkifyTaskRefsInMarkdown,
  parseOpenArtifactHref,
} from "./precisionChatMarkdown";
import {
  getOpenArtifactTypeMeta,
  OPEN_ARTIFACT_TYPES,
} from "./openArtifactsApi";

describe("Open Artifacts deep links & type catalog", () => {
  it("parses explicit odk://open-artifact/<id> hrefs and rejects invalid values", () => {
    expect(parseOpenArtifactHref("odk://open-artifact/oa_abc12345")).toBe(
      "oa_abc12345",
    );
    expect(parseOpenArtifactHref("odk://item/12")).toBeNull();
    expect(parseOpenArtifactHref("https://example.com/oa_abc12345")).toBeNull();
    expect(parseOpenArtifactHref("odk://open-artifact/../bad")).toBeNull();
  });

  it("linkifies bare odk://open-artifact/<id> URIs while skipping code spans", () => {
    const input =
      "已生成 PPT：odk://open-artifact/oa_9876543210，命令 `odk://open-artifact/oa_ignore123` 保留。";
    const out = linkifyTaskRefsInMarkdown(input);
    expect(out).toContain(
      "[Open Artifact · oa_98765432](odk://open-artifact/oa_9876543210)",
    );
    expect(out).toContain("`odk://open-artifact/oa_ignore123`");
  });

  it("includes all 9 Open Artifacts types with bilingual labels", () => {
    expect(OPEN_ARTIFACT_TYPES).toHaveLength(9);
    for (const id of [
      "slides",
      "design",
      "design-system",
      "whiteboard",
      "sheets",
      "data",
      "docs",
      "motion",
      "page",
    ] as const) {
      const meta = getOpenArtifactTypeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.labelEn.length).toBeGreaterThan(0);
      expect(meta.labelZh.length).toBeGreaterThan(0);
    }
  });
});
