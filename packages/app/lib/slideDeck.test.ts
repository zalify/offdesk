import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { composeSlide, deckSize, pageSize, replaceAssets, resolveDeckPath, slideOrder } from "./slideDeck";
import { drawsLikeWebKit, picturesToPdf, picturesToPptx, usesWebFonts } from "./slideDeckExport";

const PATH = "project/slides/s1.html";
const CSS = "html, body {\n  margin: 0;\n  width: 1280px;\n  height: 720px;\n}\n.slide { padding: 48px; }";
const opts = { path: PATH, styles: new Map([["project/deck.css", CSS]]), shared: ["project/deck.css"], size: { width: 1920, height: 1080 } };

describe("a slide as a page of its own", () => {
  it("puts the deck's styles into a whole page and takes the size from them", () => {
    const slide = composeSlide('<!doctype html><html><head><link rel="stylesheet" href="../deck.css" /></head><body><div class="slide">Hi</div></body></html>', opts);
    expect(slide.html).not.toContain("<link");
    expect(slide.html).toContain("padding: 48px");
    expect([slide.width, slide.height]).toEqual([1280, 720]);
  });

  it("keeps a stylesheet from the web", () => {
    const link = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">';
    const { html } = composeSlide(`<html><head>${link}</head><body></body></html>`, opts);
    expect(html).toContain(link);
    expect(usesWebFonts(html)).toBe(true);
    expect(usesWebFonts("<style>.a{}</style>")).toBe(false);
  });

  it("wraps a single section at the deck's size, without its speaker notes", () => {
    const slide = composeSlide('<section id="s1"><h1>Hi</h1><aside>Notes</aside></section>', opts);
    expect(slide.html).toMatch(/^<!doctype html>/);
    expect(slide.html).toContain("section>aside{display:none}");
    expect([slide.width, slide.height]).toEqual([1920, 1080]);
  });

  it("reads sizes", () => {
    expect(deckSize(undefined)).toEqual({ width: 1920, height: 1080 });
    expect(deckSize("4:3")).toEqual({ width: 1920, height: 1440 });
    expect(deckSize("9:16")).toEqual({ width: 1080, height: 1920 });
    expect(deckSize("nonsense")).toEqual({ width: 1920, height: 1080 });
    expect(pageSize("<style>.slide{max-width:1000px;min-height:500px}</style>")).toEqual({ width: 1280, height: 720 });
    expect(pageSize("<style>.slide{width:1920px;height:1080px}</style>")).toEqual({ width: 1920, height: 1080 });
  });

  it("orders slides by the index, else by number", () => {
    const paths = ["project/slides/s10.html", "project/slides/s2.html", "project/deck.css"];
    expect(slideOrder(["s10", "s2", "gone"], paths)).toEqual(["s10", "s2"]);
    expect(slideOrder(undefined, paths)).toEqual(["s2", "s10"]);
  });

  it("finds files of the artifact only", () => {
    expect(resolveDeckPath(PATH, "../deck.css")).toBe("project/deck.css");
    expect(resolveDeckPath(PATH, "project/img/a%20b.png")).toBe("project/img/a b.png");
    expect(resolveDeckPath(PATH, "/_blob/abc")).toBe("_blob/abc");
    expect(resolveDeckPath(PATH, "../../../etc/passwd")).toBeNull();
    expect(resolveDeckPath(PATH, "https://example.com/a.png")).toBeNull();
  });

  it("replaces pictures in tags and styles, once each, and leaves what can't be loaded", async () => {
    const load = vi.fn(async (ref: string) => (ref === "/_blob/a" ? "data:image/png;base64,AA" : null));
    const out = await replaceAssets(
      `<img alt="x" src="/_blob/a"><div style="background:url('/_blob/a')"></div><img src="https://x.test/b.png"><img src="data:image/gif;base64,R0">`,
      load,
    );
    expect(out).toBe(
      `<img alt="x" src="data:image/png;base64,AA"><div style="background:url(data:image/png;base64,AA)"></div><img src="https://x.test/b.png"><img src="data:image/gif;base64,R0">`,
    );
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("the exported files", () => {
  const picture = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), widthPx: 2560, heightPx: 1440, width: 1280, height: 720 };

  it("makes a PDF with one 16:9 page per slide", () => {
    const pdf = new TextDecoder("latin1").decode(picturesToPdf([picture, picture]));
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("/MediaBox [0 0 960.00 540.00]");
  });

  it("makes a PowerPoint file whose parts all exist", () => {
    const zip = unzipSync(picturesToPptx("A & B", [picture, picture]));
    const names = Object.keys(zip);
    const types = strFromU8(zip["[Content_Types].xml"]);
    for (const [, part] of types.matchAll(/PartName="\/([^"]+)"/g)) expect(names).toContain(part);
    for (const name of names.filter((n) => n.endsWith(".rels"))) {
      const dir = name.replace(/_rels\/[^/]+$/, "");
      for (const [, target] of strFromU8(zip[name]).matchAll(/Target="([^"]+)"/g)) {
        expect(names).toContain(new URL(target, `http://x/${dir}`).pathname.slice(1));
      }
    }
    expect(strFromU8(zip["ppt/presentation.xml"])).toContain('cx="12192000" cy="6858000"');
    expect(strFromU8(zip["docProps/core.xml"])).toContain("A &amp; B");
    expect(zip["ppt/media/image2.jpg"]).toEqual(picture.jpeg);
  });

  it("knows Safari's engine from the others", () => {
    expect(drawsLikeWebKit("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe(true);
    expect(drawsLikeWebKit("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Mobile Safari/537.36")).toBe(false);
    expect(drawsLikeWebKit("Mozilla/5.0 (Windows) AppleWebKit/537.36 Chrome/140 Safari/537.36 Edg/140")).toBe(false);
  });
});
