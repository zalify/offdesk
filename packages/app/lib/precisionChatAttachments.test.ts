import { describe, expect, it } from "vitest";

import {
  extractAllAttachments,
  isImageAttachmentPath,
  sentAttachmentName,
  sentAttachmentPreviewItems,
} from "./precisionChatAttachments";

describe("sent attachments", () => {
  const path = "/tmp/odk-mxuhq9wl-Screenshot_2026-12-19-22-07.jpg";

  it("shows the name the person picked, without the upload prefix", () => {
    expect(sentAttachmentName(path)).toBe("Screenshot_2026-12-19-22-07.jpg");
    expect(sentAttachmentName("/Users/me/notes.md")).toBe("notes.md");
  });

  it("knows images by their extension", () => {
    expect(isImageAttachmentPath(path)).toBe(true);
    expect(isImageAttachmentPath("/tmp/odk-abcde-report.PDF")).toBe(false);
  });

  it("opens each attachment of a message by its path", () => {
    const { paths } = extractAllAttachments(`娃 [Attached image: ${path}]`);
    expect(sentAttachmentPreviewItems(paths)).toMatchObject([
      { id: path, url: path, name: "Screenshot_2026-12-19-22-07.jpg" },
    ]);
  });
});
