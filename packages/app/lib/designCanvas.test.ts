import { describe, expect, it } from "vitest";
import { canvasBoardPaths, metaCanvasSize, orderCanvasBoards, showsCanvasItself } from "./designCanvas";

const files = (...paths: string[]) => paths.map((path) => ({ path }));

describe("a design canvas the app shows itself", () => {
  it("takes the HTML files under project/ as artboards, not the design system's", () => {
    expect(
      canvasBoardPaths(
        files(
          "project/canvas.json",
          "project/Phone.html",
          "project/Desktop.html",
          "project/screens/10.html",
          "project/screens/2.html",
          "project/ds/kit/Button.html",
          "project/logo.svg",
        ),
      ),
    ).toEqual(["Desktop.html", "Phone.html", "screens/2.html", "screens/10.html"]);
  });

  it("shows plain artboards itself and leaves Design Components to the editor", () => {
    expect(showsCanvasItself(files("project/canvas.json", "project/Main.html"))).toBe(true);
    expect(showsCanvasItself(files("project/Main.html", "project/Card.dc.html"))).toBe(false);
    expect(showsCanvasItself(files("project/canvas.json"))).toBe(false);
  });

  it("puts boards where the index says, in its order, then the ones it leaves out", () => {
    const index = JSON.stringify({
      title: " Vault in chat ",
      boards: {
        "Desktop.html": { x: 0, y: 0, w: 1200, h: 800, title: "桌面" },
        "Phone.html": { x: 1280, y: 0, w: 390, h: 800 },
        "Gone.html": { x: 0, y: 0, w: 10, h: 10 },
      },
      order: ["Phone.html", "Gone.html", "Desktop.html"],
    });
    const canvas = orderCanvasBoards(index, ["Desktop.html", "Fold.html", "Phone.html"]);
    expect(canvas.title).toBe("Vault in chat");
    expect(canvas.boards.map((b) => b.name)).toEqual(["Phone.html", "Desktop.html", "Fold.html"]);
    expect(canvas.boards[1]).toMatchObject({ x: 0, w: 1200, h: 800, title: "桌面" });
    expect(canvas.boards[2]).toMatchObject({ x: undefined, w: undefined, title: null });
  });

  it("reads the size an artboard asks for itself", () => {
    expect(metaCanvasSize('<head><meta name="canvas-size" content="390x844"></head>')).toEqual({ w: 390, h: 844 });
    expect(metaCanvasSize("<meta content=' 1200 x 700 ' name='canvas-size'>")).toEqual({ w: 1200, h: 700 });
    expect(metaCanvasSize('<meta name="viewport" content="390x844">')).toBeNull();
    expect(metaCanvasSize('<meta name="canvas-size" content="9x99999">')).toBeNull();
  });

  it("still shows the artboards when the index is missing or half-written", () => {
    expect(orderCanvasBoards(null, ["A.html"]).boards.map((b) => b.name)).toEqual(["A.html"]);
    expect(orderCanvasBoards('{"boards": {', ["A.html", "B.html"]).boards).toHaveLength(2);
  });
});
