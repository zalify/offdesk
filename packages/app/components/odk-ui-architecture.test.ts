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

  it("renders HTML through odk-ui HtmlContent, not an inline dangerouslySetInnerHTML object (React 19 resets the DOM on every render)", () => {
    const violations: string[] = [];
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      if (/dangerouslySetInnerHTML=\{\{/.test(src)) {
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

  it("renders every inline banner through odk-ui NoticeBanner (text never squeezed on phones)", () => {
    const violations: string[] = [];
    // A banner is anything tagged data-testid="…banner"; the tag must sit on <NoticeBanner>, or on
    // <ListNotice>, which is one within a list.
    const bannerTestId = /<(\w+)\b[^>]*?data-testid=\{?["'`][^"'`]*banner["'`]/gs;
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      for (const m of src.matchAll(bannerTestId)) {
        if (!["NoticeBanner", "ListNotice"].includes(m[1])) violations.push(`${file.label}: <${m[1]}>`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids hand-rolled tinted banners (text beside actions squeezes on phones)", () => {
    const violations: string[] = [];
    // A tinted, bordered box laid out as `justify-between` (text left, buttons right) is a
    // banner: on a phone its text collapses into a narrow column. Use <NoticeBanner>, whose
    // actions wrap onto their own row, with <NoticeBannerAction> buttons.
    const className = /className=["'`]([^"'`]*)["'`]/g;
    const tinted = /\bbg-(?:danger|brand|success|warning|destructive|amber-\d+)\//;
    for (const file of ALL_GUARDED_FILES) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      for (const m of src.matchAll(className)) {
        const cls = m[1];
        if (
          /\bjustify-between\b/.test(cls) &&
          /\brounded-(?:md|lg|xl)\b/.test(cls) &&
          /\bborder\b/.test(cls) &&
          tinted.test(cls)
        ) {
          violations.push(`${file.label}: "${cls}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("lays out every Settings card through SectionCard, by the card's width (foldables squeeze sm:/md: rows)", () => {
    // On a foldable the Settings nav takes a third of the screen, so a card is ~450px wide
    // while `sm:` / `md:` already match. SectionCard owns header / body / footer; content
    // inside it uses container variants (`@md:`, `@lg:`).
    const violations: string[] = [];
    const settingsCardFiles = [
      "PrecisionAppearancePanel.web.tsx",
      "PrecisionCloudConnectPanel.web.tsx",
      "PrecisionDesktopUpdateCard.web.tsx",
      "PrecisionLocalSpaceSettings.web.tsx",
      "PrecisionMcpServersView.web.tsx",
      "PrecisionPairMobileCard.web.tsx",
      "PrecisionPreferredName.web.tsx",
      "PrecisionUiUpdateCard.web.tsx",
      "cloud/CloudWebOrgViews.web.tsx",
      "cloud/CloudWebSettingsViews.web.tsx",
      "cloud/CloudWebSpaceImSync.web.tsx",
    ];
    for (const file of [...settingsCardFiles, "PrecisionWorkbench.web.tsx", "PrecisionFeedback.web.tsx"]) {
      const src: string = fs.readFileSync(path.join(COMPONENTS_DIR, file), "utf8");
      for (const m of src.matchAll(/<CardFrame(?:Header|Title|Description|Footer)\b/g)) {
        violations.push(`${file}: ${m[0]}> (use <SectionCard>)`);
      }
    }
    for (const file of settingsCardFiles) {
      const src: string = fs.readFileSync(path.join(COMPONENTS_DIR, file), "utf8");
      for (const m of src.matchAll(/(?<![\w@-])(?:max-)?(?:sm|md|lg|xl|2xl):[\w[-]+/g)) {
        violations.push(`${file}: ${m[0]} (use a container variant such as @md:)`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps centered Settings pages at full width (mx-auto max-w-* without w-full shrinks to content in a flex column)", () => {
    const violations: string[] = [];
    for (const file of ["cloud/CloudWebOrgViews.web.tsx", "cloud/CloudWebSettingsViews.web.tsx"]) {
      const src: string = fs.readFileSync(path.join(COMPONENTS_DIR, file), "utf8");
      for (const [, classes] of src.matchAll(/className="([^"]*)"/g)) {
        const names = classes.split(/\s+/);
        if (names.includes("mx-auto") && names.some((n) => n.startsWith("max-w-")) && !names.includes("w-full")) {
          violations.push(`${file}: ${classes}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("shows agent-made HTML only through ArtifactFrame (srcDoc and remote frames stay white in the paired iOS app)", () => {
    // Frames of a trusted editor or of the browser-only Cloud pages, not agent HTML in the app
    const allowed = new Set([
      "components/ArtifactFrame.web.tsx",
      "components/OpenArtifactStage.web.tsx",
      "components/cloud/CloudWebSpecialtyViews.web.tsx",
    ]);
    const violations = ALL_GUARDED_FILES.filter(
      (file) =>
        !allowed.has(file.label) &&
        /<iframe\s*\n/.test(fs.readFileSync(file.fullPath, "utf8")),
    ).map((file) => file.label);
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

  it("forbids Dialog form-reset useEffects that depend on unstable live-synced object/array props (use useDialogOpenInit instead)", () => {
    const violations: string[] = [];
    const dialogFiles = ALL_GUARDED_FILES.filter((f) =>
      /Dialog[^/]*\.tsx$/i.test(f.label),
    );
    const effectDepsPattern =
      /useEffect\s*\([\s\S]*?,\s*\[([^\]]*)\]\s*\)/g;
    const unstableEntityDep =
      /\b(agent|agents|selectableAgents|thread|threads|task|tasks|record|lists|spaces)\b/;

    for (const file of dialogFiles) {
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      let match: RegExpExecArray | null;
      effectDepsPattern.lastIndex = 0;
      while ((match = effectDepsPattern.exec(src)) !== null) {
        const deps = match[1] ?? "";
        const body = match[0];
        if (unstableEntityDep.test(deps) && /\bset[A-Z]\w*\s*\(/.test(body)) {
          violations.push(`${file.label}: useEffect deps [${deps.trim()}]`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("builds page header rows from odk-ui/layout (ListHeader, DetailBar), not by hand", () => {
    const byHand = ALL_GUARDED_FILES.filter((file) =>
      (fs.readFileSync(file.fullPath, "utf8") as string).includes("h-[52px]"),
    ).map((file) => file.label);
    expect(byHand).toEqual([]);
  });

  it("asks through useConfirmDelete / ConfirmDialog before deleting, never on the first press", () => {
    // onClick={() => void deleteX(id)} and onClick={() => remove.mutate(x)}
    const deletesOnPress =
      /onClick=\{(?:async )?\(\w*\) =>\s*(?:\{\s*)?(?:void |await )?(?:\w+\.)*(?:handle)?(?:[dD]elete|[dD]estroy|[fF]orget|[rR]evoke|[rR]emove(?!Shot|File|Attachment|Tag\b))\w*(?:\.mutate)?\(/g;
    const allowed = new Set([
      // A tag taken off a draft, added back the same way
      "components/drafts/TagEditor.web.tsx",
      // Asks in place: its popover closes on a press outside, a dialog would go with it
      "components/draftdb/ShareControl.web.tsx",
    ]);
    const violations: string[] = [];
    for (const file of ALL_GUARDED_FILES) {
      if (allowed.has(file.label)) continue;
      const src: string = fs.readFileSync(file.fullPath, "utf8");
      for (const match of src.matchAll(deletesOnPress)) {
        violations.push(`${file.label}: ${match[0].replace(/\s+/g, " ")}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("enforces TanStack Query for core server hooks and Zustand for unified client stores", () => {
    const queryBackedFiles = [
      path.join(APP_ROOT, "lib/usePrecisionHubState.ts"),
      path.join(APP_ROOT, "lib/usePrecisionRemoteFiles.ts"),
      path.join(COMPONENTS_DIR, "PrecisionAgentDossierPanel.web.tsx"),
    ];
    for (const filePath of queryBackedFiles) {
      const src: string = fs.readFileSync(filePath, "utf8");
      expect(src).toContain("@tanstack/react-query");
      expect(src).toContain("odkQueryClient");
    }

    const zustandStores = [
      path.join(APP_ROOT, "lib/odkUiStore.ts"),
      path.join(APP_ROOT, "lib/agentAvatarPrefs.ts"),
      path.join(APP_ROOT, "lib/taskAiEnrich.ts"),
    ];
    for (const filePath of zustandStores) {
      const src: string = fs.readFileSync(filePath, "utf8");
      expect(src).toContain('from "zustand"');
      expect(src).not.toContain("useSyncExternalStore");
    }
  });
});
