import { describe, expect, it } from "vitest";

import {
  attachFilename,
  attachMessageFits,
  buildAttachMessage,
  defaultImageText,
  imageMimeFromPath,
  splitAttachMessage,
  validateAssistantImage,
} from "./assistantAttach";

describe("assistant attachments", () => {
  it("builds one line: text, then a marker per image", () => {
    expect(buildAttachMessage("看看", ["/tmp/a.png", "/tmp/b.png"])).toBe(
      "看看 [Attached image: /tmp/a.png] [Attached image: /tmp/b.png]",
    );
    expect(buildAttachMessage("  hi ", [])).toBe("hi");
    expect(buildAttachMessage("", ["/tmp/a.png"])).toContain("[Attached image: /tmp/a.png]");
  });

  it("words an image-only send by the image count", () => {
    expect(defaultImageText(1)).toBe("请看这张图片：");
    expect(defaultImageText(3)).toBe("请看这 3 张图片：");
    expect(buildAttachMessage("", ["/tmp/a.png"])).toBe("请看这张图片： [Attached image: /tmp/a.png]");
    expect(buildAttachMessage("", ["/tmp/a.png", "/tmp/b.png"])).toMatch(/^请看这 2 张图片： /);
    expect(splitAttachMessage(buildAttachMessage("", ["/tmp/a.png", "/tmp/b.png"]))).toEqual({
      text: "",
      paths: ["/tmp/a.png", "/tmp/b.png"],
    });
  });

  it("survives the hub's one-line sanitizer and splits back", () => {
    const msg = buildAttachMessage("看看", ["/tmp/a b.png"]);
    expect(msg).not.toMatch(/[\r\n\t]/);
    expect(splitAttachMessage(msg)).toEqual({ text: "看看", paths: ["/tmp/a b.png"] });
    expect(splitAttachMessage(buildAttachMessage("", ["/tmp/a.png"]))).toEqual({ text: "", paths: ["/tmp/a.png"] });
  });

  it("validates type and size in Chinese", () => {
    expect(validateAssistantImage({ size: 10, type: "image/png" })).toBeNull();
    expect(validateAssistantImage({ size: 10, type: "application/pdf" })).toContain("只支持");
    expect(validateAssistantImage({ size: 0, type: "image/png" })).toContain("空");
    expect(validateAssistantImage({ size: 11 * 1024 * 1024, type: "image/png" })).toContain("10 MB");
  });

  it("makes path-safe filenames", () => {
    const name = attachFilename({ name: "my [shot] 1.png", type: "image/png" }, 1);
    expect(name).toMatch(/^assistant-[a-z0-9]+-my-shot-1\.png$/);
    expect(attachFilename({ name: "image.png", type: "image/jpeg" }, 2)).toMatch(/pasted-image-2\.jpg$/);
  });

  it("checks the 2000 character cap and maps extensions", () => {
    expect(attachMessageFits("x".repeat(100), ["/tmp/a.png"])).toBe(true);
    expect(attachMessageFits("x".repeat(2000), ["/tmp/a.png"])).toBe(false);
    expect(imageMimeFromPath("/tmp/a.JPG")).toBe("image/jpeg");
  });
});
