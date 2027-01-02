import { beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  files: new Map<string, string>(),
  reads: [] as string[],
  running: 0,
  most: 0,
  fail: new Set<string>(),
}));
vi.mock("@/lib/openArtifactsApi", () => ({
  readOpenArtifactFileBytes: async (_id: string, path: string) => {
    hub.reads.push(path);
    hub.most = Math.max(hub.most, ++hub.running);
    await new Promise((resolve) => setTimeout(resolve, 0));
    hub.running--;
    if (hub.fail.delete(path)) throw new Error("Connection lost");
    const text = hub.files.get(path);
    // As over the encrypted connection: a text file comes without its hash
    return text === undefined ? null : { bytes: new TextEncoder().encode(text), hash: "" };
  },
}));

import { loadDesignCanvas } from "./designCanvas";
import { odkQueryClient } from "./queryClient";

const listed = () =>
  [...hub.files].map(([path, text]) => ({ path, hash: `h:${text}`, size: text.length, updated_at: 0 }));

beforeEach(() => {
  odkQueryClient.clear();
  hub.files = new Map(Array.from({ length: 39 }, (_, i) => [`project/${i}.html`, `<p>${i}</p>`]));
  hub.reads = [];
  hub.most = 0;
  hub.fail.clear();
});

describe("reading a canvas of many screens", () => {
  it("asks for a few at a time, and again only for the one that changed", async () => {
    expect((await loadDesignCanvas("oa", listed())).boards).toHaveLength(39);
    expect(hub.reads).toHaveLength(39);
    expect(hub.most).toBeLessThanOrEqual(6);

    hub.reads = [];
    hub.files.set("project/7.html", "<p>new</p>");
    const { boards } = await loadDesignCanvas("oa", listed());
    expect(hub.reads).toEqual(["project/7.html"]);
    expect(boards.find((b) => b.name === "7.html")?.html).toBe("<p>new</p>");
  });

  it("goes on after a failed read without asking again for what it has", async () => {
    hub.fail.add("project/38.html");
    await expect(loadDesignCanvas("oa", listed())).rejects.toThrow("Connection lost");
    hub.reads = [];
    expect((await loadDesignCanvas("oa", listed())).boards).toHaveLength(39);
    expect(hub.reads).toEqual(["project/38.html"]);
  });
});
