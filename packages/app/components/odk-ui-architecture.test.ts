// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const COMPONENTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(COMPONENTS_DIR, "..");
const APP_ROUTES_DIR = path.join(APP_ROOT, "app");
const UI_DIR = path.join(COMPONENTS_DIR, "ui");
const ODK_UI_DIR = path.join(COMPONENTS_DIR, "odk-ui");

/**
 * Recursively collect every web-rendered `.tsx` file under `packages/app/components/`
 * (excluding `ui/`, `odk-ui/`, `*.native.tsx`, and test files) and `packages/app/app/`.
 */
function collectGuardedFiles(
  dir: string,
  relPrefix: string,
  excludeTopDirs: readonly string[] = [],
): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (relPrefix === "" && excludeTopDirs.includes(entry.name)) {
        continue;
      }
      results.push(...collectGuardedFiles(fullPath, relPath, excludeTopDirs));
    } else if (
      entry.name.endsWith(".tsx") &&
      !entry.name.endsWith(".native.tsx") &&
      !entry.name.endsWith(".test.tsx")
    ) {
      results.push(relPath);
    }
  }
  return results.sort();
}

const GUARDED_COMPONENT_FILES = collectGuardedFiles(COMPONENTS_DIR, "", [
  "ui",
  "odk-ui",
]);
const GUARDED_ROUTE_FILES = collectGuardedFiles(APP_ROUTES_DIR, "app");
const ALL_GUARDED_FILES = [
  ...GUARDED_COMPONENT_FILES.map((file) => ({
    label: `components/${file}`,
    fullPath: path.join(COMPONENTS_DIR, file),
  })),
  ...GUARDED_ROUTE_FILES.map((file) => ({
    label: file,
    fullPath: path.join(APP_ROOT, file),
  })),
];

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
    expect(fs.existsSync(path.join(ODK_UI_DIR, "brand.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "controls.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "surfaces.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "overlays.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ODK_UI_DIR, "patterns.tsx"))).toBe(true);
  });

  it("removes legacy Direction B Primitives files", () => {
    expect(fs.existsSync(path.join(COMPONENTS_DIR, "Primitives.web.tsx"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(COMPONENTS_DIR, "Primitives.css"))).toBe(
      false,
    );
  });

  it("recursively guards all feature components and Expo Router screens", () => {
    expect(GUARDED_COMPONENT_FILES.length).toBeGreaterThan(25);
    expect(GUARDED_COMPONENT_FILES).toContain("drafts/TagEditor.web.tsx");
    expect(GUARDED_COMPONENT_FILES).toContain("draftdb/DatabaseTable.web.tsx");
    expect(GUARDED_COMPONENT_FILES).toContain("DraftArtifactPreview.web.tsx");
    expect(GUARDED_COMPONENT_FILES).toContain("ConnectionRoutesPanel.tsx");
    expect(GUARDED_COMPONENT_FILES).toContain("HubPickerPanel.tsx");
    expect(GUARDED_ROUTE_FILES).toContain("app/login.tsx");
    expect(GUARDED_ROUTE_FILES).toContain("app/_layout.tsx");
  });

  it("forbids raw <button>/<input>/<textarea>/<select> tags in all web components and routes", () => {
    const violations: string[] = [];
    const rawControlPattern = /<(button|input|textarea|select)(\s|>|\/)/g;
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      const matches = src.match(rawControlPattern);
      if (matches && matches.length > 0) {
        violations.push(`${file.label}: ${matches.join(", ")}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids bypassing odk-ui via direct imports from components/ui", () => {
    const violations: string[] = [];
    const directUiImport =
      /from\s+["'](?:\.\.?\/ui(?:\/[^"']*)?|@\/components\/ui(?:\/[^"']*)?)["']/;
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      if (directUiImport.test(src)) {
        violations.push(file.label);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids hand-rolled `fixed inset-0` modal/drawer backdrops in all web components and routes", () => {
    const violations: string[] = [];
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      if (src.includes("fixed inset-0")) {
        violations.push(file.label);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids bare self-closing <SelectValue /> (Base UI renders raw value/UUID without explicit label)", () => {
    const violations: string[] = [];
    const bareSelectValue = /<SelectValue\b[^>]*\/>/g;
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      const matches = src.match(bareSelectValue);
      if (matches && matches.length > 0) {
        violations.push(`${file.label}: ${matches.join(", ")}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids legacy Primitives imports across all web components and routes", () => {
    const violations: string[] = [];
    const legacyPrimitivesImport = /Primitives\.(web|css)/;
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      if (legacyPrimitivesImport.test(src)) {
        violations.push(file.label);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids Dialog useEffect hooks from depending on raw polled objects/arrays alongside open (use useDialogOpenSeed instead)", () => {
    const dialogFiles = GUARDED_COMPONENT_FILES.filter((rel) =>
      /Dialog.*\.web\.tsx$/i.test(path.basename(rel)),
    );
    const unstablePropRe =
      /\b(agent|agents|thread|threads|bot|bots|task|tasks|draft|drafts|activeAtt|selectableAgents|selectableMachines|recentCwds)\b/;
    const effectDepsRe = /useEffect\s*\([\s\S]*?\},\s*\[([^\]]*)\]\s*\)/g;
    const violations: string[] = [];

    for (const rel of dialogFiles) {
      const src = fs.readFileSync(path.join(COMPONENTS_DIR, rel), "utf8");
      for (const match of src.matchAll(effectDepsRe)) {
        const deps = match[1] ?? "";
        if (!/\bopen\b/.test(deps)) continue;
        // Strip property accesses like `agent?.id` so primitive IDs are allowed,
        // while bare object/array references like `agent` or `selectableMachines` fail.
        const bareDeps = deps
          .split(",")
          .map((d: string) => d.trim())
          .filter((d: string) => !d.includes(".") && !d.includes("?."));
        const bad = bareDeps.filter((d: string) => unstablePropRe.test(d));
        if (bad.length > 0) {
          violations.push(
            `${rel}: useEffect depends on [${bad.join(", ")}] alongside open (use useDialogOpenSeed or primitive IDs)`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
