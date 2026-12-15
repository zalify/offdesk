import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  useColorScheme: () => "light",
}));

import {
  ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY,
  readInitialArtifactsWorkspaceMode,
} from "./PrecisionDocsCanvasWorkspace.web";

describe("readInitialArtifactsWorkspaceMode", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  function stubLocalStorage(value: string | null) {
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) =>
          key === ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY ? value : null,
      },
    };
  }

  it("defaults to docs when window or stored preference is absent", () => {
    delete (globalThis as { window?: unknown }).window;
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");

    stubLocalStorage(null);
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");

    stubLocalStorage("invalid");
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");
  });

  it("restores saved notes, docs, or tables preference", () => {
    stubLocalStorage("notes");
    expect(readInitialArtifactsWorkspaceMode()).toBe("notes");

    stubLocalStorage("tables");
    expect(readInitialArtifactsWorkspaceMode()).toBe("tables");

    stubLocalStorage("docs");
    expect(readInitialArtifactsWorkspaceMode()).toBe("docs");
  });
});
