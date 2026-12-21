// Every shell command the Web UI calls must be granted by one of the shell's
// capabilities (packages/desktop/src-tauri/capabilities). One that isn't is
// refused at runtime with "Command … not allowed by ACL": `hub_port_check`
// was, on every desktop app up to 0.57.1. The shell's own test
// (src-tauri/src/acl_coverage.rs) checks the other half: what it registers is
// declared and granted.

// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAPABILITIES = path.resolve(APP_ROOT, "../desktop/src-tauri/capabilities");

/** Files whose local `invoke` wrapper prefixes a plugin, so their names aren't app commands. */
const PLUGIN_WRAPPERS = new Set(["lib/androidUpdater.ts"]);

function sources(dir: string, rel = ""): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(full, relPath));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) found.push(relPath);
  }
  return found;
}

/** `invoke("name")` / `invoke<T>("name", …)` calls to app commands, by file. */
function invokedCommands(): Map<string, string[]> {
  const byCommand = new Map<string, string[]>();
  for (const file of sources(APP_ROOT)) {
    if (PLUGIN_WRAPPERS.has(file)) continue;
    const text = fs.readFileSync(path.join(APP_ROOT, file), "utf8");
    for (const match of text.matchAll(/\binvoke\s*(?:<[^>]*>)?\(\s*["'`]([a-z][a-z0-9_]*)["'`]/g)) {
      byCommand.set(match[1], [...(byCommand.get(match[1]) ?? []), file]);
    }
  }
  return byCommand;
}

function grantedByCapabilities(): Map<string, string[]> {
  const granted = new Map<string, string[]>();
  for (const platform of fs.readdirSync(CAPABILITIES)) {
    for (const file of fs.readdirSync(path.join(CAPABILITIES, platform))) {
      if (!file.endsWith(".json")) continue;
      const capability = JSON.parse(fs.readFileSync(path.join(CAPABILITIES, platform, file), "utf8")) as {
        identifier: string;
        permissions: (string | { identifier: string })[];
      };
      for (const permission of capability.permissions) {
        const id = typeof permission === "string" ? permission : permission.identifier;
        if (id.includes(":") || !id.startsWith("allow-")) continue;
        const command = id.slice("allow-".length).replace(/-/g, "_");
        granted.set(command, [...(granted.get(command) ?? []), `${platform}/${capability.identifier}`]);
      }
    }
  }
  return granted;
}

describe("shell commands the Web UI calls", () => {
  const invoked = invokedCommands();
  const granted = grantedByCapabilities();

  it("finds the calls and the grants it compares", () => {
    expect(invoked.get("set_desktop_role")).toContain("lib/desktopHub.ts");
    expect(granted.get("set_desktop_role")).toEqual(["desktop/default"]);
  });

  it("are each granted by a capability", () => {
    const refused = [...invoked]
      .filter(([command]) => !granted.has(command))
      .map(([command, files]) => `${command} (${files.join(", ")})`);
    expect(refused).toEqual([]);
  });

  it("the desktop setup calls are granted to the desktop main window", () => {
    const setup = [...invoked].filter(([, files]) => files.includes("lib/desktopHub.ts")).map(([command]) => command);
    expect(setup.length).toBeGreaterThan(5);
    for (const command of setup) expect(granted.get(command) ?? [], command).toContain("desktop/default");
  });
});
