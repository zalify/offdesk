import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DraftInfo } from "@/lib/api";
import { DraftArtifactStage } from "./DraftArtifactStage.web";

const draft = {
  id: "27cacdca-1111",
  title: "极力飞商务中心",
  content: "<!DOCTYPE html><html><body>hi</body></html>",
  status: "active",
  user_id: "u1",
  pinned: false,
  archived: false,
  tags: [],
  created_at: 1,
  updated_at: 2,
} as unknown as DraftInfo;

function header(props: { compact?: boolean; content?: string }): string[] {
  const html = renderToStaticMarkup(
    createElement(DraftArtifactStage, {
      draft: { ...draft, content: props.content ?? draft.content },
      isZh: true,
      expanded: false,
      compact: props.compact,
      onToggleExpanded: () => {},
      onClose: () => {},
      onOpenInArtifacts: () => {},
      onDraftDeleted: () => {},
    }),
  );
  return [...html.matchAll(/data-testid="draft-artifact-stage-([a-z-]+)"/g)].map((m) => m[1]);
}

describe("DraftArtifactStage header", () => {
  it("keeps comments, ⋯, expand and close beside the chat", () => {
    const ids = header({});
    for (const id of ["comments-btn", "more", "expand", "close"]) expect(ids).toContain(id);
    // Everything else opens from ⋯
    for (const id of ["open-full", "copy", "delete", "export"]) expect(ids).not.toContain(id);
  });

  it("on a phone keeps only the view switch, ⋯ and close", () => {
    const ids = header({ compact: true, content: "# 文档" });
    for (const id of ["preview", "edit", "source", "more", "close"]) expect(ids).toContain(id);
    for (const id of ["comments-btn", "expand"]) expect(ids).not.toContain(id);
  });
});
