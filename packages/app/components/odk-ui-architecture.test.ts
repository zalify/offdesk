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

/**
 * Recursively collect every `.web.tsx` file under `packages/app/components/`,
 * excluding only the two design-system primitive layers (`ui/` and `odk-ui/`).
 * Every feature screen and subdirectory (`drafts/`, `draftdb/`, etc.) is guarded.
 */
function collectGuardedWebComponentFiles(dir: string, relPrefix = ""): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (relPrefix === "" && (entry.name === "ui" || entry.name === "odk-ui")) {
        continue;
      }
      results.push(...collectGuardedWebComponentFiles(fullPath, relPath));
    } else if (entry.name.endsWith(".web.tsx")) {
      results.push(relPath);
    }
  }
  return results.sort();
}

const GUARDED_WEB_FILES = collectGuardedWebComponentFiles(COMPONENTS_DIR);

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

  it("recursively guards all feature web components including subdirectories (drafts/, draftdb/, etc.)", () => {
    expect(GUARDED_WEB_FILES.length).toBeGreaterThan(25);
    expect(GUARDED_WEB_FILES).toContain("drafts/TagEditor.web.tsx");
    expect(GUARDED_WEB_FILES).toContain("draftdb/DatabaseTable.web.tsx");
    expect(GUARDED_WEB_FILES).toContain("DraftArtifactPreview.web.tsx");
  });

  it("forbids raw <button>/<input>/<textarea>/<select> tags in all web component files", () => {
    const violations: string[] = [];
    const rawControlPattern = /<(button|input|textarea|select)(\s|>|\/)/g;
    for (const file of GUARDED_WEB_FILES) {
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

  it("forbids bypassing odk-ui via direct imports from components/ui", () => {
    const violations: string[] = [];
    const directUiImport =
      /from\s+["'](?:\.\.?\/ui(?:\/[^"']*)?|@\/components\/ui(?:\/[^"']*)?)["']/;
    for (const file of GUARDED_WEB_FILES) {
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

  it("forbids hand-rolled `fixed inset-0` modal/drawer backdrops in all web component files", () => {
    const violations: string[] = [];
    for (const file of GUARDED_WEB_FILES) {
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
    const bareSelectValue = /<SelectValue\b[^>]*\/>/g;
    for (const file of GUARDED_WEB_FILES) {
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
