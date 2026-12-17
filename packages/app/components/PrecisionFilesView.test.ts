import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import {
  buildRemotePathCandidates,
  findNodeByPathInTree,
  hasHiddenPathSegment,
  looksLikeRemotePathQuery,
} from "@/lib/precisionFilesHelpers";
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

  it("recognizes direct path queries and builds relative + root fallback candidates", () => {
    expect(looksLikeRemotePathQuery("apify_token.txt")).toBe(false);
    expect(
      looksLikeRemotePathQuery(
        "private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
      ),
    ).toBe(true);
    expect(looksLikeRemotePathQuery("/private/tmp/a.txt")).toBe(true);
    expect(looksLikeRemotePathQuery("~/notes.md")).toBe(true);
    expect(looksLikeRemotePathQuery("file:///tmp/test.txt#L10")).toBe(true);

    expect(
      buildRemotePathCandidates(
        "private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
        "/",
      ),
    ).toEqual([
      "/private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
    ]);

    expect(
      buildRemotePathCandidates(
        "private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
        "/Users/dev/project",
      ),
    ).toEqual([
      "/Users/dev/project/private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
      "/private/tmp/claude-501/s/570040600970/scratchpad/pilot/apify_token.txt",
    ]);

    expect(
      buildRemotePathCandidates("file:///tmp/my%20file.txt#L10-L20", "~"),
    ).toEqual(["/tmp/my file.txt"]);

    expect(buildRemotePathCandidates("`/tmp/foo.ts:42:10`", "~")).toEqual([
      "/tmp/foo.ts",
    ]);

    expect(hasHiddenPathSegment("/Users/dev/.config/app.json")).toBe(true);
    expect(hasHiddenPathSegment("/private/tmp/apify_token.txt")).toBe(false);

    const found = findNodeByPathInTree(
      [
        {
          id: "dir:/tmp",
          name: "tmp",
          path: "/tmp",
          kind: "dir",
          children: [
            {
              id: "file:/tmp/apify_token.txt",
              name: "apify_token.txt",
              path: "/tmp/apify_token.txt",
              kind: "file",
            },
          ],
        },
      ],
      "/tmp/apify_token.txt",
    );
    expect(found?.name).toBe("apify_token.txt");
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
    expect(html).toContain('data-testid="files-machine-select"');
    expect(html).toContain('data-testid="files-breadcrumbs"');
    expect(html).toContain('data-testid="files-toolbar-upload-btn"');
    expect(html).toContain('data-testid="files-toolbar-more-menu"');
    expect(html).toContain("Mac mini");
    expect(html).toContain("offdesk.dev");
    expect(html).not.toContain("zalify-infra");
    expect(html).not.toContain("Linux Dev");
  });
});
