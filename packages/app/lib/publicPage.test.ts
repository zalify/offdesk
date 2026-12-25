import { describe, expect, test, vi } from "vitest";
import { buildPublicPage, endOption, isPublicHubUrl } from "./publicPage";

const PNG = "data:image/png;base64,AAAA";
const load = async (_host: string | null, path: string) => (path.endsWith("gone.png") ? null : PNG);
const page = (content: string, isZh = false, loader: typeof load = load) =>
  buildPublicPage({ title: "Acme <plan>", content }, loader, isZh);
const mainOf = (html: string) => /<main>\n([\s\S]*)<\/main>/.exec(html)![1].trim();

describe("buildPublicPage", () => {
  test("an HTML or SVG draft is a page as it is", async () => {
    const html = "<!doctype html><html><body><script>1</script><p>Acme</p></body></html>";
    expect((await page(html)).content.startsWith(html)).toBe(true);
    expect((await page('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>')).content).toContain("<svg viewBox");
  });

  test("a Markdown draft becomes a page of its own", async () => {
    const { content } = await page("# Plan\n\n| a |\n|---|\n| 1 |\n\n```mermaid\ngraph TD; A-->B\n```\n\n```html\n<b class=\"x\">hi</b>\n```\n");
    expect(content).toContain("<title>Acme &lt;plan&gt;</title>");
    expect(content).toContain("<h1>Plan</h1>");
    expect(content).toContain('<div class="table"><table>');
    expect(content).toContain('<pre class="mermaid">graph TD; A--&gt;B</pre>');
    expect(content).toContain('<iframe sandbox="allow-scripts" srcdoc="&lt;b class=&quot;x&quot;&gt;hi&lt;/b&gt;">');
    expect(content).toContain("mermaid.esm.min.mjs");
    expect((await page("Just text")).content).not.toContain("mermaid.esm");
  });

  test("images on the person's computer are put into the page", async () => {
    const loader = vi.fn(load);
    const { content } = await page(
      '![Home](file://acme-mac/Users/a/My%20Shot.png) ![b](/Users/a/b.png "t") <img width="3" src="file:///Users/a/c.png"> ![web](https://acme.example/x.png)',
      false,
      loader,
    );
    expect(mainOf(content)).toBe(
      `<p><img src="${PNG}" alt="Home"> <img src="${PNG}" alt="b"> <img src="${PNG}" alt=""> <img src="https://acme.example/x.png" alt="web"></p>`,
    );
    expect(loader.mock.calls).toEqual([
      [null, "/Users/a/c.png"],
      ["acme-mac", "/Users/a/My Shot.png"],
      [null, "/Users/a/b.png"],
    ]);
  });

  test("an image that can't be read is left out and named", async () => {
    const out = await page("Before ![Plan](/Users/a/gone.png) after");
    expect(mainOf(out.content)).toBe("<p>Before Plan after</p>");
    expect(out.missingImages).toEqual(["gone.png"]);
  });

  test("paths on the person's disk are not in the page", async () => {
    const { content } = await page("See [the notes](file:///Users/a/notes.md), file://acme-mac/Users/a/log.txt and [site](https://acme.example).");
    expect(mainOf(content)).toBe('<p>See the notes, log.txt and <a href="https://acme.example">site</a>.</p>');
  });

  test("code is left as written, database tables get a note", async () => {
    expect((await page("Text\n```sh\ncat ![x](/Users/a/x.png)\n```\nmore")).content).toContain("cat ![x](/Users/a/x.png)");
    const table = await page("A\n\n![[db:Plan|Board]]\n\nB", true);
    expect(mainOf(table.content)).toBe('<p>A</p>\n\n<p class="note">（表格不在公开页面里）</p>\n<p>B</p>');
  });
});

test("endOption names the end a link was just given", () => {
  const now = Date.parse("2026-12-25T08:00:00Z");
  expect(endOption(null, now)).toBeNull();
  expect(endOption(new Date(now + 7 * 86_400_000 - 5_000).toISOString(), now)).toBe(7);
  expect(endOption(new Date(now + 4 * 86_400_000).toISOString(), now)).toBeUndefined();
});

test("isPublicHubUrl: only an address others can open", () => {
  for (const url of ["https://hub.acme.example", "http://203.0.113.9:4317"]) expect(isPublicHubUrl(url)).toBe(true);
  for (const url of ["", "tauri://localhost", "http://localhost:4317", "http://127.0.0.1:4317", "http://192.168.1.5:4317", "http://10.0.0.2", "http://172.20.1.1", "http://100.101.1.2", "http://acme-mac.local:4317", "http://acme-mac:4317", "https://mac.tail1.ts.net", "http://[::1]:4317"]) {
    expect(isPublicHubUrl(url)).toBe(false);
  }
});
