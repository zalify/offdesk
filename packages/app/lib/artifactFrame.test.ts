// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactFrame } from "../components/ArtifactFrame.web";
import {
  ARTIFACT_FRAME_HTML,
  ARTIFACT_FRAME_READY,
  hostedSandbox,
  inlineSandbox,
  usesArtifactFrameHost,
  hasScripts,
  sandboxWithoutScripts,
  withoutScripts,
} from "./artifactFrame";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

function inShell(userAgent: string, protocol: string, tauri = true) {
  vi.stubGlobal("window", { location: { protocol }, ...(tauri ? { __TAURI_INTERNALS__: {} } : {}) });
  vi.stubGlobal("navigator", { userAgent, platform: "", maxTouchPoints: 0 });
}

const render = (props: { html?: string; src?: string; sandbox: string }) =>
  renderToStaticMarkup(createElement(ArtifactFrame, { title: "Board", ...props }));

afterEach(() => vi.unstubAllGlobals());

describe("usesArtifactFrameHost", () => {
  it("is only for the iOS app on its bundled UI", () => {
    inShell(IPHONE, "tauri:");
    expect(usesArtifactFrameHost()).toBe(true);
    inShell(IPHONE, "https:"); // a Hub's own page in the app: nothing is blocked there
    expect(usesArtifactFrameHost()).toBe(false);
    inShell(IPHONE, "https:", false);
    expect(usesArtifactFrameHost()).toBe(false);
    inShell(MAC, "tauri:");
    expect(usesArtifactFrameHost()).toBe(false);
  });

  it("is never for Android, where a frame's scripts can reach the app's commands", () => {
    inShell(ANDROID, "http:");
    expect(usesArtifactFrameHost()).toBe(false);
    inShell(ANDROID, "tauri:");
    expect(usesArtifactFrameHost()).toBe(false);
  });
});

describe("the sandbox", () => {
  it("never gives inline HTML the app's origin", () => {
    for (const asked of ["allow-scripts allow-same-origin", "allow-same-origin", " allow-same-origin  allow-forms "]) {
      expect(inlineSandbox(asked)).not.toContain("allow-same-origin");
      expect(hostedSandbox(asked)).not.toContain("allow-same-origin");
    }
    expect(hostedSandbox("")).toBe("allow-scripts");
    expect(hostedSandbox("allow-scripts allow-forms")).toBe("allow-scripts allow-forms");
  });

  it("holds in the rendered frame, in the app and outside it", () => {
    inShell(IPHONE, "tauri:");
    for (const board of [{ html: "<p>Hi</p>" }, { src: "https://boards.example.com/a.html" }]) {
      const hosted = render({ ...board, sandbox: "allow-scripts allow-same-origin" });
      expect(hosted).toContain('src="/artifact-frame.html"');
      expect(hosted).toContain('sandbox="allow-scripts"');
      expect(hosted).not.toContain("boards.example.com");
      expect(hosted).not.toContain("srcDoc");
    }
    inShell(MAC, "tauri:");
    const inline = render({ html: "<p>Hi</p>", sandbox: "allow-scripts allow-same-origin" });
    expect(inline).toContain("srcDoc=");
    expect(inline).toContain('sandbox="allow-scripts"');
  });
});

describe("withoutScripts", () => {
  it("puts the policy before anything of the page, after its doctype", () => {
    expect(withoutScripts("<!doctype html><script>x()</script>")).toMatch(
      /^<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'none'[^>]*><script>/,
    );
    expect(withoutScripts("<script>x()</script>")).toMatch(/^<meta http-equiv/);
  });
});

describe("public/artifact-frame.html", () => {
  const page: string = fs.readFileSync(new URL("../public/artifact-frame.html", import.meta.url), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1];

  function open() {
    const listeners = new Set<(event: unknown) => void>();
    const written: string[] = [];
    const parent = { postMessage: vi.fn() };
    const win = {
      parent,
      addEventListener: (_: string, fn: (event: unknown) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (event: unknown) => void) => listeners.delete(fn),
    };
    const doc = { open: () => {}, write: (html: string) => written.push(html), close: () => {} };
    new Function("window", "document", script)(win, doc);
    const post = (source: unknown, data: unknown) => [...listeners].forEach((fn) => fn({ source, data }));
    return { parent, written, post };
  }

  it("has the plain <head> the UI release script stamps", () => {
    expect(page).toContain("<head>");
  });

  it("takes one page, and only from the page that framed it", () => {
    const { parent, written, post } = open();
    expect(parent.postMessage).toHaveBeenCalledWith({ type: ARTIFACT_FRAME_READY }, "*");
    post({}, { type: ARTIFACT_FRAME_HTML, html: "from elsewhere" });
    post(parent, { type: "other", html: "wrong type" });
    post(parent, null);
    expect(written).toEqual([]);
    post(parent, { type: ARTIFACT_FRAME_HTML, html: "<p>first</p>" });
    post(parent, { type: ARTIFACT_FRAME_HTML, html: "<p>second</p>" });
    expect(written).toEqual(["<p>first</p>"]);
  });
});

describe("pages in the Android app", () => {
  it("never run scripts in a frame", () => {
    expect(sandboxWithoutScripts("allow-scripts allow-forms")).toBe("allow-forms");
    expect(sandboxWithoutScripts("allow-scripts")).toBe("");
  });

  it("are offered in full only when they have scripts", () => {
    expect(hasScripts('<p>a</p><script src="a.js"></script>')).toBe(true);
    expect(hasScripts('<button class="x" onclick="go()">Go</button>')).toBe(true);
    expect(hasScripts("<p>One script, once = 'a'</p><style>.on{color:red}</style>")).toBe(false);
  });
});
