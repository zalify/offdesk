import { describe, expect, it } from "vitest";
import { cloudAttachmentIdFromSrc, cloudImageIdsInHtml, placeCloudImages } from "./cloudMarkdownImages";
import { renderSafeMarkdownHtml } from "./precisionChatMarkdown";

const CLOUD = "https://app.offdesk.so";
const HOME = "2d60a659-b612-42e5-a4c5-33295eda3662";
const LAST = "258916ba-3ba0-47d9-b5c2-f5f823628d46";
const html = renderSafeMarkdownHtml(
  `**Home**\n\n![Zalify "home"](/api/attachments/${HOME})\n\n![Last](${CLOUD}/api/attachments/${LAST})\n\n![Again](/api/attachments/${HOME})`,
  { simplifyLinks: true },
);

describe("images uploaded to Cloud in a task's text", () => {
  it("finds each one once in the rendered Markdown", () => {
    expect(cloudImageIdsInHtml(html, CLOUD)).toEqual([HOME, LAST]);
  });

  it("shows the downloaded copies, never the Cloud address", () => {
    const out = placeCloudImages(html, CLOUD, (id) => `blob:${id}`, false);
    expect(out).toContain(`<img src="blob:${HOME}" alt="Zalify &quot;home&quot;" data-cloud-image="${HOME}">`);
    expect(out).toContain(`src="blob:${LAST}"`);
    expect(out).not.toContain("/api/attachments/");
  });

  it("says so while one downloads or when it can't be loaded", () => {
    const out = placeCloudImages(html, CLOUD, (id) => (id === LAST ? "failed" : undefined), true);
    expect(out).not.toContain("<img");
    expect(out).toContain("图片加载中…");
    expect(out).toContain("Last · 图片加载失败");
  });

  it("leaves other sites' images alone, so the token never goes there", () => {
    for (const src of [
      `https://evil.test/api/attachments/${HOME}`,
      `${CLOUD}.evil.test/api/attachments/${HOME}`,
      `//evil.test/api/attachments/${HOME}`,
      `/api/attachments/../me`,
      "https://example.com/a.png",
    ]) {
      expect(cloudAttachmentIdFromSrc(src, CLOUD)).toBeNull();
    }
    const other = `<p><img src="https://evil.test/api/attachments/${HOME}" alt="x"></p>`;
    expect(placeCloudImages(other, CLOUD, () => "blob:1", false)).toBe(other);
  });
});
