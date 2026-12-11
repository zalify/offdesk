import { describe, expect, it } from "vitest";
import { extractWireframeArtboardsFromMarkdown } from "./canvasArtifacts";

describe("extractWireframeArtboardsFromMarkdown", () => {
  it("returns empty array for plain Markdown with no HTML/SVG blocks", () => {
    const md = "# Spec\n\n- item 1\n- item 2\n\n```ts\nconst x = 1;\n```";
    expect(extractWireframeArtboardsFromMarkdown(md, "Spec")).toEqual([]);
  });

  it("extracts multiple fenced HTML and SVG wireframe artboards with metadata", () => {
    const md = [
      "# Mobile & Desktop Wireframes",
      '```html title="Home Mobile" size="390x844"',
      "<main><h1>Mobile Home</h1></main>",
      "```",
      "```svg",
      '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" /></svg>',
      "```",
    ].join("\n\n");

    const boards = extractWireframeArtboardsFromMarkdown(md, "Landing");
    expect(boards).toHaveLength(2);
    expect(boards[0].label).toBe("Home Mobile");
    expect(boards[0].viewport).toBe("mobile");
    expect(boards[0].dimensions).toBe("390 × 844");
    expect(boards[0].srcDoc).toContain("<!DOCTYPE html>");
    expect(boards[0].srcDoc).toContain("<h1>Mobile Home</h1>");

    expect(boards[1].kind).toBe("svg");
    expect(boards[1].srcDoc).toContain("<circle");
  });

  it("handles raw standalone HTML documents directly", () => {
    const html = "<!DOCTYPE html><html><head><title>Login</title></head><body><form></form></body></html>";
    const boards = extractWireframeArtboardsFromMarkdown(html, "Fallback");
    expect(boards).toHaveLength(1);
    expect(boards[0].label).toBe("Login");
    expect(boards[0].srcDoc).toBe(html);
  });
});
