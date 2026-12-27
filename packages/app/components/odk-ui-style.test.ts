// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Keeps hand-made looks from coming back. The look of the app is in `odk-ui` and in the tokens of
 * `global.css` (see `docs/STYLEGUIDE.md`); a screen that writes its own size, corner, colour or
 * shadow drifts from every other screen.
 *
 * Old code still has such classes. Their number per file is in `odk-ui-style-baseline.json`, and
 * it may only go down: a file may not gain one, and a new file starts at none.
 *
 * - Failing with "more than before": use the token or the odk-ui part the message names. A real
 *   exception gets `style-ok: <why>` in a comment on the same line.
 * - Failing with "fewer than recorded": you removed some. Record it with
 *   `STYLE_BASELINE=lower pnpm exec vitest run packages/app/components/odk-ui-style.test.ts`
 *   (it only ever lowers numbers).
 */

declare const process: { env: Record<string, string | undefined> };

const COMPONENTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(COMPONENTS_DIR, "..");
const BASELINE_FILE = path.join(COMPONENTS_DIR, "odk-ui-style-baseline.json");

const RULES = {
  "font-size": {
    find: /\btext-\[(?:length:)?[^\]]*(?:px|rem|em|var\(--odk-text)[^\]]*\]/g,
    instead: "text-page / text-row / text-body / text-sub / text-tiny (they follow the screen's density), or text-xs for a control's label",
  },
  radius: {
    find: /\brounded(?:-[trbl]{1,2})?-\[[^\]]+\]/g,
    instead: "rounded-lg (a control), rounded-xl (a panel), rounded-2xl (a tray), rounded-full",
  },
  colour: {
    find: /\b(?:bg|text|border|ring|fill|stroke|from|to|via|shadow|outline|decoration)-\[(?:#|rgb|hsl|oklch|color:)[^\]]*\]/g,
    instead: "a token (bg-background, bg-frame, text-muted-foreground, border-border, text-destructive-foreground …)",
  },
  shadow: {
    find: /\bshadow-(?:md|lg|xl|2xl|\[)[^\s"'`]*/g,
    instead: "CardPanel / SectionCard for a card, the odk-ui popup parts for what floats",
  },
} as const;
type Rule = keyof typeof RULES;
type Counts = Partial<Record<Rule, number>>;

function collect(dir: string, rel: string, skip: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!skip.includes(next)) out.push(...collect(path.join(dir, entry.name), next, skip));
    } else if (
      entry.name.endsWith(".tsx") &&
      !entry.name.endsWith(".native.tsx") &&
      !entry.name.endsWith(".test.tsx")
    ) {
      out.push(next);
    }
  }
  return out.sort();
}

/** Everything that draws on the web, but Coss's own files. */
const FILES = [
  ...collect(COMPONENTS_DIR, "components", ["components/ui"]),
  ...collect(path.join(APP_ROOT, "app"), "app"),
];

function count(file: string): Counts {
  const lines = fs
    .readFileSync(path.join(APP_ROOT, file), "utf8")
    .split("\n")
    .filter((line: string) => !line.includes("style-ok:"));
  const counts: Counts = {};
  for (const rule of Object.keys(RULES) as Rule[]) {
    let n = 0;
    for (const line of lines) n += line.match(RULES[rule].find)?.length ?? 0;
    if (n > 0) counts[rule] = n;
  }
  return counts;
}

const now: Record<string, Counts> = {};
for (const file of FILES) {
  const counts = count(file);
  if (Object.keys(counts).length > 0) now[file] = counts;
}

const recorded: Record<string, Counts> = JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8"));

if (process.env.STYLE_BASELINE === "lower") {
  const next: Record<string, Counts> = {};
  for (const file of Object.keys(recorded).sort()) {
    const counts: Counts = {};
    for (const rule of Object.keys(RULES) as Rule[]) {
      const n = Math.min(recorded[file]?.[rule] ?? 0, now[file]?.[rule] ?? 0);
      if (n > 0) counts[rule] = n;
    }
    if (Object.keys(counts).length > 0) next[file] = counts;
  }
  fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(next, null, 2)}\n`);
  for (const file of Object.keys(recorded)) delete recorded[file];
  Object.assign(recorded, next);
}

describe("ODK UI style: one look, from odk-ui and the tokens", () => {
  it("adds no hand-written font size, corner, colour or heavy shadow", () => {
    const more: string[] = [];
    for (const [file, counts] of Object.entries(now)) {
      for (const rule of Object.keys(counts) as Rule[]) {
        const before = recorded[file]?.[rule] ?? 0;
        const n = counts[rule] ?? 0;
        if (n > before) {
          more.push(`${file}: ${n} hand-written ${rule} (${before} before). Use ${RULES[rule].instead}.`);
        }
      }
    }
    expect(more, "more than before; see the top of odk-ui-style.test.ts").toEqual([]);
  });

  it("records what was cleaned up, so it stays clean", () => {
    const fewer: string[] = [];
    for (const [file, counts] of Object.entries(recorded)) {
      for (const rule of Object.keys(counts) as Rule[]) {
        const n = now[file]?.[rule] ?? 0;
        if (n < (counts[rule] ?? 0)) fewer.push(`${file}: ${rule} ${counts[rule]} -> ${n}`);
      }
    }
    expect(
      fewer,
      "fewer than recorded: run STYLE_BASELINE=lower pnpm exec vitest run packages/app/components/odk-ui-style.test.ts",
    ).toEqual([]);
  });

  it("leaves the canvas and the tray to odk-ui (ListPane, CardFrame, ListSection, ListRows)", () => {
    const offenders = FILES.filter(
      (file) =>
        !file.startsWith("components/odk-ui/") &&
        /\bbg-(?:frame|canvas)\b/.test(fs.readFileSync(path.join(APP_ROOT, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("switches text size by token, not by asking the density in a screen", () => {
    // `touch ? "text-[15px]" : "text-[13px]"` is what the tokens replace
    const offenders = FILES.filter((file) =>
      /\btouch\s*\?\s*"[^"]*\btext-(?:page|row|body|sub|tiny)\b[^"]*"\s*:\s*"[^"]*\btext-(?:page|row|body|sub|tiny)\b/.test(
        fs.readFileSync(path.join(APP_ROOT, file), "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("has the five text sizes and the two grounds in global.css", () => {
    const css = fs.readFileSync(path.join(APP_ROOT, "global.css"), "utf8");
    for (const name of ["page", "row", "body", "sub", "tiny"]) {
      expect(css).toContain(`--text-${name}: var(--odk-text-${name})`);
    }
    expect(css).toContain("--color-canvas: var(--canvas)");
    expect(css).toContain("--color-frame: var(--frame)");
  });
});
