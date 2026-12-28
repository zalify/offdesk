// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The shell returns early while signed out or without access. A hook below those returns
 * runs on some renders only, so the page crashed the moment someone got in (entered an
 * invitation code): "Rendered more hooks than during the previous render".
 */
describe("CloudWebShell", () => {
  it("calls every hook before its first early return", () => {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "CloudWebShell.web.tsx");
    const lines = (fs.readFileSync(file, "utf8") as string).split("\n");
    const start = lines.findIndex((line) => /^export function CloudWebShell\(/.test(line));
    const firstReturn = lines.findIndex((line, i) => i > start && /^  if \(.*\) \{?$|^  if \(.*\) return/.test(line) && /route\.kind|booting|!me/.test(line));
    expect(start).toBeGreaterThan(-1);
    expect(firstReturn).toBeGreaterThan(start);
    const late = lines
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line, n }) => n > firstReturn && /^  (?:const|let) [^=]*= use[A-Z]\w*[(<]|^  use[A-Z]\w*\(/.test(line))
      .map(({ line, n }) => `${n}: ${line.trim()}`);
    expect(late).toEqual([]);
  });
});
