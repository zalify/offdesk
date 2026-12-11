import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import {
  PrecisionFilesView,
  buildBreadcrumbSegments,
  getParentRemotePath,
  joinRemotePath,
} from "./PrecisionFilesView.web";

describe("PrecisionFilesView path helpers", () => {
  it("joins remote paths cleanly without duplicate slashes", () => {
    expect(joinRemotePath("/Users/dev/project/", "src")).toBe(
      "/Users/dev/project/src",
    );
    expect(joinRemotePath("~", "Documents")).toBe("~/Documents");
    expect(joinRemotePath("/", "etc")).toBe("/etc");
  });

  it("computes parent directories safely", () => {
    expect(getParentRemotePath("/Users/dev/project")).toBe("/Users/dev");
    expect(getParentRemotePath("/Users/dev/project/")).toBe("/Users/dev");
    expect(getParentRemotePath("/Users")).toBe("/");
    expect(getParentRemotePath("/")).toBeNull();
    expect(getParentRemotePath("~")).toBeNull();
  });

  it("builds clickable breadcrumb segments for absolute and tilde paths", () => {
    expect(buildBreadcrumbSegments("/Users/dev/offdesk")).toEqual([
      { label: "/", path: "/" },
      { label: "Users", path: "/Users" },
      { label: "dev", path: "/Users/dev" },
      { label: "offdesk", path: "/Users/dev/offdesk" },
    ]);
    expect(buildBreadcrumbSegments("~/workspaces/app")).toEqual([
      { label: "~", path: "~" },
      { label: "workspaces", path: "~/workspaces" },
      { label: "app", path: "~/workspaces/app" },
    ]);
  });
});

describe("PrecisionFilesView SSR", () => {
  it("renders real machine & pinned folders without mock trees in liveMode", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionFilesView, {
          mode: "full",
          liveMode: true,
          machines: [
            {
              id: "mac-mini-1",
              label: "Mac mini",
              host: "mac-mini.local",
              online: true,
              relayMode: "direct",
            },
          ],
          initialMachineId: "mac-mini-1",
          initialRootPath: "/Users/dev/offdesk.dev",
          pinnedFolders: [
            {
              id: "pin-1",
              label: "offdesk.dev",
              path: "/Users/dev/offdesk.dev",
              machineId: "mac-mini-1",
            },
          ],
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-files-full"');
    expect(html).toContain("Mac mini");
    expect(html).toContain("offdesk.dev");
    expect(html).not.toContain("zalify-infra");
    expect(html).not.toContain("Linux Dev");
  });
});
