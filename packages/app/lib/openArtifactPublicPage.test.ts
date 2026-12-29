import { describe, expect, it } from "vitest";
import { buildPublicArtifactPage, buildPublicDeckPage, sharesAsPublicPage } from "./openArtifactPublicPage";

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

describe("buildPublicDeckPage", () => {
  it("frames every slide at its own size, in order, without running its scripts", () => {
    const page = buildPublicDeckPage(
      'Q3 "plan" <b>',
      [
        { id: "a", html: '<html><body class="x">one & "two"</body></html>', width: 1280, height: 720 },
        { id: "b", html: "<html><body>three</body></html>", width: 1920, height: 1080 },
      ],
      false,
    );
    expect(page).toContain("<title>Q3 &quot;plan&quot; &lt;b&gt;</title>");
    const frames = [...page.matchAll(/<iframe sandbox="" [^>]*width="(\d+)" height="(\d+)" srcdoc="([^"]*)"/g)];
    expect(frames.map((f) => [f[1], f[2]])).toEqual([["1280", "720"], ["1920", "1080"]]);
    // What a browser reads back from the attribute is the slide as it was
    const read = frames[0][3].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    expect(read).toBe('<html><body class="x">one & "two"</body></html>');
    expect(page).toContain("aspect-ratio:1280/720");
    expect(page).toContain('title="Slide 2"');
  });
});

describe("sharesAsPublicPage", () => {
  it("is a page and a deck", () => {
    expect(sharesAsPublicPage("page")).toBe(true);
    expect(sharesAsPublicPage("slides")).toBe(true);
    expect(sharesAsPublicPage("sheets")).toBe(false);
    expect(sharesAsPublicPage(undefined)).toBe(false);
  });
});
