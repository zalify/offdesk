// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const COMPONENTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(COMPONENTS_DIR, "ui");
const ODK_UI_DIR = path.join(COMPONENTS_DIR, "odk-ui");

const ODK_SCREEN_FILES: string[] = [
  ...(fs.readdirSync(COMPONENTS_DIR) as string[]).filter((f: string) =>
    /^Precision.*\.web\.tsx$/.test(f),
  ),
  "CloudMultiListView.web.tsx",
  "TaskDocStage.web.tsx",
  "LiveCanvasStage.web.tsx",
].sort();

describe("ODK UI architecture boundary (Coss UI -> odk-ui -> screens)", () => {
  it("contains the official Coss UI primitives in components/ui/", () => {
    const uiFiles = (fs.readdirSync(UI_DIR) as string[]).filter((f: string) =>
      f.endsWith(".tsx"),
    );
    expect(uiFiles.length).toBeGreaterThanOrEqual(50);
    for (const required of [
      "button.tsx",
      "input.tsx",
      "textarea.tsx",
      "dialog.tsx",
      "menu.tsx",
      "popover.tsx",
      "tabs.tsx",
      "switch.tsx",
      "badge.tsx",
      "frame.tsx",
      "segmented-control.tsx",
      "sheet.tsx",
    ]) {
      expect(uiFiles).toContain(required);
    }
  });

  it("exposes the odk-ui design system barrel in components/odk-ui/", () => {
    expect(fs.existsSync(path.join(ODK_UI_DIR, "index.ts"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "controls.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "surfaces.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "overlays.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "patterns.tsx"))).toBe(true);
  });

  it("forbids raw <button>/<input>/<textarea>/<select> tags in all ODK screen files", () => {
    const violations: string[] = [];
    const rawControlPattern = /<(button|input|textarea|select)(\s|>|\/)/g;
    for (const file of ODK_SCREEN_FILES) {
      const src: string = fs.readFileSync(
        path.join(COMPONENTS_DIR, file),
        "utf8",
      );
      const matches = src.match(rawControlPattern);
      if (matches && matches.length > 0) {
        violations.push(`${file}: ${matches.join(", ")}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids bypassing odk-ui via direct imports from ./ui or @/components/ui", () => {
    const violations: string[] = [];
    const directUiImport =
      /from\s+["'](?:\.\/ui(?:\/[^"']*)?|@\/components\/ui(?:\/[^"']*)?)["']/;
    for (const file of ODK_SCREEN_FILES) {
      const src: string = fs.readFileSync(
        path.join(COMPONENTS_DIR, file),
        "utf8",
      );
      if (directUiImport.test(src)) {
        violations.push(file);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids hand-rolled `fixed inset-0` modal/drawer backdrops in ODK screen files", () => {
    const violations: string[] = [];
    for (const file of ODK_SCREEN_FILES) {
      const src: string = fs.readFileSync(
        path.join(COMPONENTS_DIR, file),
        "utf8",
      );
      if (src.includes("fixed inset-0")) {
        violations.push(file);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids bare self-closing <SelectValue /> (Base UI renders raw value/UUID without explicit label)", () => {
    const violations: string[] = [];
    const webFiles = (fs.readdirSync(COMPONENTS_DIR) as string[]).filter(
      (f: string) => f.endsWith(".web.tsx"),
    );
    const bareSelectValue = /<SelectValue\b[^>]*\/>/g;
    for (const file of webFiles) {
      const src: string = fs.readFileSync(
        path.join(COMPONENTS_DIR, file),
        "utf8",
      );
      const matches = src.match(bareSelectValue);
      if (matches && matches.length > 0) {
        violations.push(`${file}: ${matches.join(", ")}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
