// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { readFileSync } from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLOUD_OAUTH_DESKTOP_REDIRECT } from "./cloudOAuth";

// The Android app comes back from sign-in through its own link. The deep-link plugin drops
// every link whose scheme is not in its `mobile` config, whatever the manifest says, and the
// app then comes to the front without ever hearing where it was sent back to.
describe("the Android app's sign-in link", () => {
  it("is one the deep-link plugin hands to the app", () => {
    const config = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../../desktop/src-tauri/tauri.android.conf.json", import.meta.url)),
        "utf8",
      ),
    ) as { plugins?: { "deep-link"?: { mobile?: { scheme?: string[]; appLink?: boolean }[] } } };
    const scheme = CLOUD_OAUTH_DESKTOP_REDIRECT.split(":")[0];
    const accepted = (config.plugins?.["deep-link"]?.mobile ?? []).filter((entry) => entry.appLink !== true);
    expect(accepted.flatMap((entry) => entry.scheme ?? [])).toContain(scheme);
  });
});
