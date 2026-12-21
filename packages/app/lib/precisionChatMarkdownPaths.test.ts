import { describe, expect, it } from "vitest";
import {
  extractBareFileName,
  extractClickableDirPath,
  extractLocalMediaRefs,
  linkifyFilePathsInHtml,
  localFileMediaKind,
  renderSafeMarkdownHtml,
} from "./precisionChatMarkdown";

const render = (md: string) => renderSafeMarkdownHtml(md, { linkifyFilePaths: true });

// OFF-188: the reply from the report, as the agent wrote it.
const BATCH5_REPLY = [
  "第 5 批迁移做完了，截图文件在 `/Users/zourenyuan/Offdesk/outputs/popup-migrate/batch5/`：",
  "",
  "- `snowoutfit-phone.jpg`：手机端",
  "- `snowoutfit-desktop.jpg`：桌面端",
].join("\n");
const BATCH5 = "/Users/zourenyuan/Offdesk/outputs/popup-migrate/batch5/";

describe("directory paths in chat (OFF-188)", () => {
  it("links the batch5 folder and resolves the bare file names after it", () => {
    const html = render(BATCH5_REPLY);
    expect(html).toContain(
      `<a href="file://${BATCH5}" class="odk-file-link" data-file-path="${BATCH5}"><code>${BATCH5}</code></a>`,
    );
    for (const name of ["snowoutfit-phone.jpg", "snowoutfit-desktop.jpg"]) {
      expect(html).toContain(
        `<a href="file://${BATCH5}${name}" class="odk-file-link" data-file-path="${BATCH5}${name}" data-file-media="image"><code>${name}</code></a>`,
      );
    }
    expect(extractLocalMediaRefs(html)).toEqual([
      { path: `${BATCH5}snowoutfit-phone.jpg`, kind: "image", machineId: null },
      { path: `${BATCH5}snowoutfit-desktop.jpg`, kind: "image", machineId: null },
    ]);
  });

  it("links a folder in prose and the last folder named wins for later names", () => {
    const html = render(
      "先看 /Users/me/out/a/ 里的 `one.png`，再看 `/tmp/b/` 里的 `two.pdf`。",
    );
    expect(html).toContain('data-file-path="/Users/me/out/a/">/Users/me/out/a/</a>');
    expect(html).toContain('data-file-path="/Users/me/out/a/one.png" data-file-media="image"');
    expect(html).toContain('data-file-path="/tmp/b/two.pdf"><code>two.pdf</code>');
  });

  it("leaves bare file names alone when no folder came before", () => {
    const html = render("改了 `snowoutfit-phone.jpg` 和 `package.json`，然后看 `/Users/me/out/`。");
    expect(html).not.toContain("snowoutfit-phone.jpg\" class");
    expect(html).toContain("<code>snowoutfit-phone.jpg</code>");
    expect(html).not.toContain('data-file-path="/Users/me/out/package.json"');
  });

  it("keeps routes, short paths and non-file names out", () => {
    expect(extractClickableDirPath("/api/v1/users/")).toBeNull();
    expect(extractClickableDirPath("/v1/things/", { inCode: true })).toBeNull();
    expect(extractClickableDirPath("/foo/bar/")).toBeNull();
    expect(extractClickableDirPath("/foo/")).toBeNull();
    expect(extractClickableDirPath("/Users/foo")).toBeNull();
    expect(extractClickableDirPath("https://example.com/a/b/")).toBeNull();
    expect(render("调用 /api/v1/users/ 接口")).not.toContain("odk-file-link");
    expect(render("目录 /Users/foo 不链接")).not.toContain("odk-file-link");
    // Bare names need a known file extension: domains, versions and calls stay text.
    expect(extractBareFileName("example.com")).toBeNull();
    expect(extractBareFileName("1.2")).toBeNull();
    expect(extractBareFileName("foo.bar")).toBeNull();
    expect(extractBareFileName("a b.png")).toBeNull();
    expect(extractBareFileName("dir/a.png")).toBeNull();
    expect(extractBareFileName("截图-1.png")).toBe("截图-1.png");
  });

  it("accepts folders with enough certainty", () => {
    expect(extractClickableDirPath("/Users/me/out/")).toBe("/Users/me/out/");
    expect(extractClickableDirPath("/tmp/build/")).toBe("/tmp/build/");
    expect(extractClickableDirPath("/a/b/c/")).toBe("/a/b/c/");
    expect(extractClickableDirPath("~/Downloads/shots/")).toBe("~/Downloads/shots/");
    expect(extractClickableDirPath("/tmp/", { inCode: true })).toBe("/tmp/");
    expect(extractClickableDirPath("/src/components/", { inCode: true })).toBe(
      "/src/components/",
    );
    // An extensionless absolute path in a code span, under a user/data root
    expect(extractClickableDirPath("/Users/me/out/batch5", { inCode: true })).toBe(
      "/Users/me/out/batch5/",
    );
    expect(extractClickableDirPath("/Users/me/out/batch5")).toBeNull();
    expect(extractClickableDirPath("/usr/local/bin/node", { inCode: true })).toBeNull();
    expect(extractClickableDirPath("/Users/me/repo/Makefile", { inCode: true })).toBeNull();
  });

  it("turns local images into thumbnail links and tags media links", () => {
    const html = render(
      "![首页截图](/Users/me/shots/home.png)\n\n![](file://f64fdd3d-5a11-4f04-82c7-8e8f7bc91212/Users/me/a.jpg)\n\n[录屏](file:///Users/me/rec.mp4) ![远程](https://example.com/x.png)",
    );
    expect(html).toContain(
      '<a href="file:///Users/me/shots/home.png" class="odk-file-link" data-file-path="/Users/me/shots/home.png" data-file-media="image">首页截图</a>',
    );
    expect(html).toContain('<img src="https://example.com/x.png" alt="远程">');
    expect(extractLocalMediaRefs(html)).toEqual([
      { path: "/Users/me/shots/home.png", kind: "image", machineId: null },
      {
        path: "/Users/me/a.jpg",
        kind: "image",
        machineId: "f64fdd3d-5a11-4f04-82c7-8e8f7bc91212",
      },
      { path: "/Users/me/rec.mp4", kind: "video", machineId: null },
    ]);
  });

  it("counts a markdown link to a folder as the folder for later names", () => {
    const out = linkifyFilePathsInHtml(
      '<p><a href="file:///Users/me/out/">输出</a> 里的 <code>x.webp</code></p>',
    );
    expect(out).toContain('data-file-path="/Users/me/out/x.webp" data-file-media="image"');
  });

  it("classifies media by extension", () => {
    expect(localFileMediaKind("/a/b.JPG")).toBe("image");
    expect(localFileMediaKind("/a/b.mov")).toBe("video");
    expect(localFileMediaKind("/a/b.pdf")).toBeNull();
  });
});
