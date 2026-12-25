import { describe, expect, it, vi } from "vitest";
import type { EmbedOutputFile } from "./embedChatApi";
import {
  EmbedOutputBlobCache,
  extractEmbedOutputImageNamesFromHtml,
  extractEmbedOutputLinkNamesFromHtml,
  isEmbedOutputImageFilename,
  parseStandaloneMarkdownImagesLine,
  replaceEmbedOutputImagesInHtml,
  replaceEmbedOutputLinksInHtml,
  resolveEmbedOutputName,
  splitProseWithEmbedOutputImages,
} from "./embedOutputImages";
import { renderSafeMarkdownHtml } from "./precisionChatMarkdown";

const SAMPLE_OUTPUTS: EmbedOutputFile[] = [
  {
    name: "quote-sheet.png",
    size: 42_000,
    modifiedAt: 1000,
    mime: "image/png",
  },
  {
    name: "sub/swatch 1.webp",
    size: 18_500,
    modifiedAt: 2000,
    mime: "image/webp",
  },
  {
    name: "catalog.pdf",
    size: 120_000,
    modifiedAt: 3000,
    mime: "application/pdf",
  },
];

describe("embedOutputImages path matching (ODK-457)", () => {
  it("matches absolute, tilde, relative outputs/, file://, and embed API paths", () => {
    expect(
      resolveEmbedOutputName(
        "/home/chareice/.offdesk/embed/t1/u1/customers/c1/outputs/quote-sheet.png",
        SAMPLE_OUTPUTS,
        { sessionId: "sess_1" },
      ),
    ).toBe("quote-sheet.png");

    expect(
      resolveEmbedOutputName(
        "/home/outputs/workspace/outputs/sub/swatch%201.webp",
        SAMPLE_OUTPUTS,
        { sessionId: "sess_1" },
      ),
    ).toBe("sub/swatch 1.webp");

    expect(
      resolveEmbedOutputName(
        "~/Offdesk/outputs/fresh-render.png",
        SAMPLE_OUTPUTS,
        { sessionId: "sess_1" },
      ),
    ).toBe("fresh-render.png");

    expect(
      resolveEmbedOutputName("outputs/fresh-render.png", SAMPLE_OUTPUTS),
    ).toBe("fresh-render.png");

    expect(
      resolveEmbedOutputName("./outputs/dir/chart.jpg?v=2#top", SAMPLE_OUTPUTS),
    ).toBe("dir/chart.jpg");

    expect(
      resolveEmbedOutputName(
        "file:///home/node/.offdesk/customers/c1/outputs/quote-sheet.png",
        SAMPLE_OUTPUTS,
      ),
    ).toBe("quote-sheet.png");

    expect(
      resolveEmbedOutputName(
        "file://localhost/Users/alice/outputs/sub/swatch%201.webp",
        SAMPLE_OUTPUTS,
      ),
    ).toBe("sub/swatch 1.webp");

    expect(
      resolveEmbedOutputName(
        "file://12345678-1234-1234-1234-123456789abc/home/node/outputs/new.png",
        SAMPLE_OUTPUTS,
      ),
    ).toBe("new.png");

    expect(
      resolveEmbedOutputName(
        "/api/embed/sessions/sess_1/outputs/quote-sheet.png",
        SAMPLE_OUTPUTS,
        { sessionId: "sess_1" },
      ),
    ).toBe("quote-sheet.png");

    expect(
      resolveEmbedOutputName(
        "https://hub.example.com/api/embed/sessions/sess_1/outputs/sub/swatch%201.webp?customerAccessToken=tok",
        SAMPLE_OUTPUTS,
        { sessionId: "sess_1" },
      ),
    ).toBe("sub/swatch 1.webp");

    expect(
      resolveEmbedOutputName("<outputs/my chart.png>", SAMPLE_OUTPUTS),
    ).toBe("my chart.png");
  });

  it("matches by filename or relative path against active session outputsFiles", () => {
    expect(resolveEmbedOutputName("quote-sheet.png", SAMPLE_OUTPUTS)).toBe(
      "quote-sheet.png",
    );
    expect(resolveEmbedOutputName("./quote-sheet.png", SAMPLE_OUTPUTS)).toBe(
      "quote-sheet.png",
    );
    expect(resolveEmbedOutputName("sub/swatch 1.webp", SAMPLE_OUTPUTS)).toBe(
      "sub/swatch 1.webp",
    );
    expect(
      resolveEmbedOutputName("/tmp/scratch/quote-sheet.png", SAMPLE_OUTPUTS),
    ).toBe("quote-sheet.png");
    expect(
      resolveEmbedOutputName(
        "file:///tmp/scratch/sub/swatch%201.webp",
        SAMPLE_OUTPUTS,
      ),
    ).toBe("sub/swatch 1.webp");
  });

  it("rejects external URLs, data/blob URIs, path traversal, and unknown bare filenames", () => {
    for (const src of [
      "",
      "https://cdn.example.com/outputs/quote-sheet.png",
      "https://cdn.example.com/quote-sheet.png",
      "//evil.test/outputs/quote-sheet.png",
      "data:image/png;base64,iVBORw0KGgo=",
      "blob:https://app.offdesk.so/1234",
      "outputs/../secret.png",
      "/home/user/outputs/%2e%2e/secret.png",
      "/api/embed/sessions/sess_1/outputs/..%2Fsecret.png",
      "/api/embed/sessions/other_sess/outputs/not-in-viewed.png",
      "unknown-file.png",
    ]) {
      expect(
        resolveEmbedOutputName(src, SAMPLE_OUTPUTS, { sessionId: "sess_1" }),
      ).toBeNull();
    }
  });
});

describe("embedOutputImages Markdown splitting & HTML inline replacement", () => {
  const matcher = (src: string) =>
    resolveEmbedOutputName(src, SAMPLE_OUTPUTS, { sessionId: "sess_1" });

  it("splits standalone output image lines while preserving prose, titles, parens, and external images", () => {
    expect(
      parseStandaloneMarkdownImagesLine(
        '![设计稿](/home/node/outputs/design(1).png "最终版")',
      ),
    ).toEqual([
      {
        alt: "设计稿",
        src: "/home/node/outputs/design(1).png",
        title: "最终版",
      },
    ]);

    const prose = [
      "这是效果图：",
      "",
      "![报价单](/home/node/outputs/quote-sheet.png)",
      "![外部图](https://cdn.example.com/banner.png)",
      "",
      "![色卡](<outputs/sub/swatch 1.webp>) ![二图](outputs/extra.png)",
      "",
      "请确认。",
    ].join("\n");

    const segments = splitProseWithEmbedOutputImages(prose, matcher);
    expect(segments).toEqual([
      { kind: "prose", content: "这是效果图：\n" },
      {
        kind: "output-image",
        outputName: "quote-sheet.png",
        alt: "报价单",
        src: "/home/node/outputs/quote-sheet.png",
      },
      {
        kind: "prose",
        content: "![外部图](https://cdn.example.com/banner.png)\n",
      },
      {
        kind: "output-image",
        outputName: "sub/swatch 1.webp",
        alt: "色卡",
        src: "outputs/sub/swatch 1.webp",
      },
      {
        kind: "output-image",
        outputName: "extra.png",
        alt: "二图",
        src: "outputs/extra.png",
      },
      { kind: "prose", content: "\n请确认。" },
    ]);
  });

  it("replaces inline output <img> tags inside tables/lists without breaking markup or touching external images", () => {
    const md = [
      "| 款式 | 预览 |",
      "| --- | --- |",
      "| A款 | ![A款](outputs/quote-sheet.png) |",
      "| B款 | ![B款](outputs/missing.png) |",
      "| 外链 | ![Logo](https://example.com/logo.png) |",
    ].join("\n");
    const html = renderSafeMarkdownHtml(md, { simplifyLinks: true });
    expect(extractEmbedOutputImageNamesFromHtml(html, matcher)).toEqual([
      "quote-sheet.png",
      "missing.png",
    ]);

    const replaced = replaceEmbedOutputImagesInHtml(html, matcher, (name) =>
      name === "quote-sheet.png"
        ? { outputName: name, status: "ready", url: "blob:quote-1" }
        : { outputName: name, status: "error", error: "404" },
    );

    expect(replaced).toContain('src="blob:quote-1"');
    expect(replaced).toContain('data-embed-output="quote-sheet.png"');
    expect(replaced).not.toContain('src="outputs/quote-sheet.png"');
    expect(replaced).not.toContain('src="outputs/missing.png"');
    expect(replaced).toContain("B款 · 图片加载失败");
    expect(replaced).toContain('src="https://example.com/logo.png"');
  });

  it("intercepts session output <a> links (file://, local path, ./outputs, API, bare filename) without leaking host paths (ODK-485)", () => {
    expect(isEmbedOutputImageFilename("BRB2000-01-Matcha-Latte-Set-核价图.png")).toBe(true);
    expect(isEmbedOutputImageFilename("photo.JPG")).toBe(true);
    expect(isEmbedOutputImageFilename("sub/swatch 1.webp")).toBe(true);
    expect(isEmbedOutputImageFilename("catalog.pdf")).toBe(false);
    expect(isEmbedOutputImageFilename("quote.xlsx")).toBe(false);

    const md = [
      "- 核价图：[BRB2000-01-Matcha-Latte-Set-核价图.png](file:///home/chareice/Offdesk/shared/tenant1/customers/c1/outputs/BRB2000-01-Matcha-Latte-Set-核价图.png)",
      "- 本地路径：[报价图](/home/chareice/.offdesk/embed/t1/outputs/quote-sheet.png)",
      "- 相对路径：[色卡](./outputs/sub/swatch%201.webp)",
      "- API 路径：[核价单](/api/embed/sessions/sess_1/outputs/catalog.pdf)",
      "- 裸文件名：[目录 PDF](catalog.pdf)",
      "- 表格文档：[报价明细.xlsx](file:///home/chareice/.offdesk/outputs/报价明细.xlsx)",
      "- 自动链接：<file:///home/chareice/Offdesk/outputs/auto-chart.jpg>",
      "- 外部链接：[官网文档](https://example.com/outputs/quote-sheet.png)",
    ].join("\n");

    const html = renderSafeMarkdownHtml(md, {
      simplifyLinks: true,
      enableKitikLinks: true,
    });

    expect(extractEmbedOutputLinkNamesFromHtml(html, matcher)).toEqual([
      "BRB2000-01-Matcha-Latte-Set-核价图.png",
      "quote-sheet.png",
      "sub/swatch 1.webp",
      "catalog.pdf",
      "报价明细.xlsx",
      "auto-chart.jpg",
    ]);

    const replaced = replaceEmbedOutputLinksInHtml(html, matcher);

    // Every matched output link uses safe #embed-output href & embed-output-link testid
    expect(replaced).toContain('data-testid="embed-output-link"');
    expect(replaced).toContain(
      'data-embed-output="BRB2000-01-Matcha-Latte-Set-核价图.png"',
    );
    expect(replaced).toContain('data-embed-output-action="preview"');
    expect(replaced).toContain(
      'data-embed-label="BRB2000-01-Matcha-Latte-Set-核价图.png"',
    );
    expect(replaced).toContain('data-embed-output="quote-sheet.png"');
    expect(replaced).toContain('data-embed-output="sub/swatch 1.webp"');

    // Non-image outputs receive action="download"
    expect(replaced).toMatch(
      /data-embed-output="catalog\.pdf"\s+data-embed-output-action="download"/,
    );
    expect(replaced).toMatch(
      /data-embed-output="报价明细\.xlsx"\s+data-embed-output-action="download"/,
    );

    // Host paths & file:// URIs must NEVER leak into href, title, or autolink text
    expect(replaced).not.toContain("file://");
    expect(replaced).not.toContain("/home/chareice");
    expect(replaced).not.toContain("/api/embed/sessions/sess_1/outputs/");
    expect(replaced).toContain(">auto-chart.jpg</a>");
    expect(replaced).toContain('href="#embed-output"');

    // External https:// links MUST remain untouched
    expect(replaced).toContain(
      'href="https://example.com/outputs/quote-sheet.png"',
    );
    expect(replaced).toContain(">官网文档</a>");

    // Preformatted code blocks containing <a> tags are never mutated
    const withPre =
      '<pre><code><a href="file:///home/chareice/outputs/quote-sheet.png">raw</a></code></pre>';
    expect(replaceEmbedOutputLinksInHtml(withPre, matcher)).toBe(withPre);
  });
});

describe("EmbedOutputBlobCache authenticated fetch, caching & URL.revokeObjectURL cleanup", () => {
  it("fetches with customerAccessToken, deduplicates in-flight calls, and caches results", async () => {
    let resolveFetch!: (val: { blob: Blob; url: string; mime: string }) => void;
    const fetchBlob = vi.fn(
      () =>
        new Promise<{ blob: Blob; url: string; mime: string }>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const revokeUrl = vi.fn();
    const cache = new EmbedOutputBlobCache(fetchBlob, revokeUrl);
    const listener = vi.fn();
    cache.subscribe(listener);

    expect(cache.getState("peer_1", "quote.png")).toEqual({
      outputName: "quote.png",
      status: "loading",
    });

    const p1 = cache.load("peer_1", "quote.png", {
      customerAccessToken: "cust_tok_123",
      modifiedAt: 100,
    });
    const p2 = cache.load("peer_1", "quote.png", {
      customerAccessToken: "cust_tok_123",
      modifiedAt: 100,
    });
    expect(fetchBlob).toHaveBeenCalledTimes(1);
    expect(fetchBlob).toHaveBeenCalledWith("peer_1", "quote.png", {
      customerAccessToken: "cust_tok_123",
    });

    const blob = new Blob(["png"], { type: "image/png" });
    resolveFetch({ blob, url: "blob:peer-quote-v1", mime: "image/png" });
    const [e1, e2] = await Promise.all([p1, p2]);
    expect(e1?.url).toBe("blob:peer-quote-v1");
    expect(e2?.url).toBe("blob:peer-quote-v1");
    expect(listener).toHaveBeenCalledTimes(1);

    // Subsequent load hits cache without re-fetching
    await cache.load("peer_1", "quote.png", {
      customerAccessToken: "cust_tok_123",
      modifiedAt: 100,
    });
    expect(fetchBlob).toHaveBeenCalledTimes(1);
    expect(cache.getState("peer_1", "quote.png")).toMatchObject({
      outputName: "quote.png",
      status: "ready",
      url: "blob:peer-quote-v1",
    });
  });

  it("re-fetches on modifiedAt change and revokes the stale blob URL", async () => {
    const fetchBlob = vi
      .fn()
      .mockResolvedValueOnce({
        blob: new Blob(["v1"]),
        url: "blob:v1",
        mime: "image/png",
      })
      .mockResolvedValueOnce({
        blob: new Blob(["v2"]),
        url: "blob:v2",
        mime: "image/png",
      });
    const revokeUrl = vi.fn();
    const cache = new EmbedOutputBlobCache(fetchBlob, revokeUrl);

    await cache.load("sess_1", "chart.png", { modifiedAt: 1000 });
    expect(cache.get("sess_1", "chart.png")?.url).toBe("blob:v1");

    await cache.load("sess_1", "chart.png", { modifiedAt: 2000 });
    expect(cache.get("sess_1", "chart.png")?.url).toBe("blob:v2");
    expect(revokeUrl).toHaveBeenCalledWith("blob:v1");
  });

  it("records errors, retries on force:true, and revokes all URLs on clear/dispose including late in-flight fetches", async () => {
    let resolveLate!: (val: { blob: Blob; url: string; mime: string }) => void;
    const fetchBlob = vi
      .fn()
      .mockRejectedValueOnce(new Error("403 Forbidden"))
      .mockResolvedValueOnce({
        blob: new Blob(["ok"]),
        url: "blob:recovered",
        mime: "image/png",
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveLate = resolve;
          }),
      );
    const revokeUrl = vi.fn();
    const cache = new EmbedOutputBlobCache(fetchBlob, revokeUrl);

    // First attempt fails -> error state cached until force retry
    const onError = vi.fn();
    await cache.load("sess_1", "a.png", { onError });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(cache.getState("sess_1", "a.png")).toEqual({
      outputName: "a.png",
      status: "error",
      error: "403 Forbidden",
    });

    // Without force, does not spam re-fetch
    await cache.load("sess_1", "a.png");
    expect(fetchBlob).toHaveBeenCalledTimes(1);

    // With force:true, retries and succeeds
    await cache.load("sess_1", "a.png", { force: true });
    expect(cache.getState("sess_1", "a.png")).toMatchObject({
      status: "ready",
      url: "blob:recovered",
    });

    // Start another fetch, then clear/dispose before it finishes
    const latePromise = cache.load("sess_1", "b.png");
    cache.dispose();
    expect(revokeUrl).toHaveBeenCalledWith("blob:recovered");

    // Late fetch resolves after dispose -> immediately revoked, not stored
    resolveLate({
      blob: new Blob(["late"]),
      url: "blob:late-leaked",
      mime: "image/png",
    });
    const lateResult = await latePromise;
    expect(lateResult).toBeNull();
    expect(revokeUrl).toHaveBeenCalledWith("blob:late-leaked");
    expect(cache.get("sess_1", "b.png")).toBeNull();
  });
});
