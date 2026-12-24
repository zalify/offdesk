import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenArtifactFrameSession } from "./openArtifactsApi";

const state = vi.hoisted(() => ({ hosted: true, secure: true, invoke: vi.fn() }));
vi.mock("./artifactFrame", () => ({ usesArtifactFrameHost: () => state.hosted }));
vi.mock("./secureTransport", () => ({ isSecureConnection: () => state.secure }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: state.invoke }));

import {
  editorFrameAddress,
  OpenArtifactFrameError,
  shellEditorOrigin,
  SHELL_EDITOR_SANDBOX,
} from "./openArtifactFrame";

const session = {
  token: "tok",
  editor_url: "/oa/slides/oa_12ab/",
  artifact: { id: "oa_12ab", artifact_type: "slides", title: "Deck" },
  actor: { id: "u", name: "U" },
} as unknown as OpenArtifactFrameSession;

beforeEach(() => {
  state.hosted = true;
  state.secure = true;
  state.invoke.mockReset();
});

describe("where an editor's frame points", () => {
  it("asks the paired iOS shell to serve it", async () => {
    state.invoke.mockResolvedValue("offdesk-oa://oa-12ab");
    expect(await shellEditorOrigin(session)).toBe("offdesk-oa://oa-12ab");
    expect(state.invoke).toHaveBeenCalledWith("oa_frame_open", {
      artifactType: "slides",
      id: "oa_12ab",
      token: "tok",
    });
  });

  it("leaves every other app and browser on the Hub's address", async () => {
    state.hosted = false;
    expect(await shellEditorOrigin(session)).toBeNull();
    state.hosted = true;
    state.secure = false;
    expect(await shellEditorOrigin(session)).toBeNull();
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it("tells an old app from an old Hub", async () => {
    state.invoke.mockRejectedValueOnce("Command oa_frame_open not found");
    await expect(shellEditorOrigin(session)).rejects.toMatchObject({ problem: "app_outdated" });
    state.invoke.mockRejectedValueOnce("hub_outdated");
    await expect(shellEditorOrigin(session)).rejects.toMatchObject({ problem: "hub_outdated" });
    state.invoke.mockRejectedValueOnce("Connection lost");
    await expect(shellEditorOrigin(session)).rejects.not.toBeInstanceOf(OpenArtifactFrameError);
  });

  it("keeps the token out of the shell's address, and names its origin", () => {
    const origins = { hub: "https://hub.example.com", page: "tauri://localhost" };
    const shell = editorFrameAddress(session, { ...origins, shell: "offdesk-oa://oa-12ab" });
    expect(shell.origin).toBe("offdesk-oa://oa-12ab");
    expect(shell.src).toMatch(/^offdesk-oa:\/\/oa-12ab\/oa\/slides\/oa_12ab\/\?/);
    expect(shell.src).not.toContain("oa_t");
    const hub = editorFrameAddress(session, { ...origins, shell: null });
    expect(hub.origin).toBe("https://hub.example.com");
    expect(new URL(hub.src).searchParams.get("oa_t")).toBe("tok");
    expect(new URL(hub.src).searchParams.get("open_artifacts_shell")).toBe("tauri://localhost");
  });

  it("never lets an editor take over the app's window", () => {
    expect(SHELL_EDITOR_SANDBOX).not.toContain("top-navigation");
  });
});
