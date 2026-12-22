import { describe, expect, it } from "vitest";

import {
  MAX_PROMPT_CHARS,
  chooseChatUploadChunkBytes,
  extractAllAttachments,
  isTooLongForPrompt,
  longTextAsFile,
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

describe("messages too long to paste", () => {
  it("counts characters like the Hub, after trimming", () => {
    expect(isTooLongForPrompt("长".repeat(MAX_PROMPT_CHARS))).toBe(false);
    expect(isTooLongForPrompt(`  ${"x".repeat(MAX_PROMPT_CHARS)}\n\n`)).toBe(false);
    expect(isTooLongForPrompt("x".repeat(MAX_PROMPT_CHARS + 1))).toBe(true);
    // An emoji is two UTF-16 units but one character
    expect(isTooLongForPrompt("😀".repeat(MAX_PROMPT_CHARS))).toBe(false);
  });

  it("turns long text into a Markdown attachment", async () => {
    const file = longTextAsFile("a\nb", new Date("2026-12-20T01:29:00Z"));
    expect(file.name).toBe("pasted-text-202612200129.md");
    expect(file.type).toBe("text/markdown");
    expect(await file.text()).toBe("a\nb");
  });
});

describe("chooseChatUploadChunkBytes", () => {
  it("picks finer chunks for screenshots and medium files, and 2 MiB for large files", () => {
    expect(chooseChatUploadChunkBytes(200 * 1024)).toBe(128 * 1024);
    expect(chooseChatUploadChunkBytes(2 * 1024 * 1024)).toBe(256 * 1024);
    expect(chooseChatUploadChunkBytes(10 * 1024 * 1024)).toBe(512 * 1024);
    expect(chooseChatUploadChunkBytes(40 * 1024 * 1024)).toBe(2 * 1024 * 1024);
  });
});
