import { describe, expect, it } from "vitest";
import { buildPublicArtifactPage, sharesAsPublicPage } from "./openArtifactPublicPage";

const PNG = "data:image/png;base64,AAAA";

describe("buildPublicArtifactPage", () => {
  it("puts the page's uploads into it", async () => {
    const html = `<!doctype html><html><head><style>.a{background:url(/_blob/b2)}</style></head><body><img src="/_blob/b1"><img src="https://example.com/x.png"></body></html>`;
    const asked: string[] = [];
    const built = await buildPublicArtifactPage(html, async (id) => {
      asked.push(id);
      return PNG;
    });
    expect(asked.sort()).toEqual(["b1", "b2"]);
    expect(built.content).toContain(`<img src="${PNG}">`);
    expect(built.content).toContain(`url(${PNG})`);
    expect(built.content).toContain("https://example.com/x.png");
    expect(built.content).not.toContain("/_blob/");
    expect(built.missingImages).toEqual([]);
  });

  it("names the uploads it couldn't read and leaves them as they were", async () => {
    const built = await buildPublicArtifactPage(`<body><img src="/_blob/gone"></body>`, async () => null);
    expect(built.missingImages).toEqual(["gone"]);
    expect(built.content).toContain("/_blob/gone");
  });

  it("makes calls to the agent do nothing, before any script of the page", async () => {
    const built = await buildPublicArtifactPage(
      `<!doctype html><html><head><script>window.offdesk.notify("hi")</script></head><body></body></html>`,
      async () => null,
    );
    expect(built.content.indexOf("window.offdesk=window.offdesk||")).toBeLessThan(built.content.indexOf('notify("hi")'));
    expect(built.content).not.toContain("postMessage");
    const bare = await buildPublicArtifactPage("<p>hello</p>", async () => null);
    expect(bare.content.startsWith("<script>window.offdesk=")).toBe(true);
  });
});

describe("sharesAsPublicPage", () => {
  it("is the page type only", () => {
    expect(sharesAsPublicPage("page")).toBe(true);
    expect(sharesAsPublicPage("slides")).toBe(false);
    expect(sharesAsPublicPage(undefined)).toBe(false);
  });
});
