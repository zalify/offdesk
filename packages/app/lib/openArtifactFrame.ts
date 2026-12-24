// Where an Open Artifacts editor's frame points.
//
// Normally at the Hub. The paired iOS app can't frame the Hub's address (see
// artifactFrame.ts), so there the shell serves the editor itself, reading its files over
// the encrypted connection (packages/desktop/src-tauri/src/oa_frame.rs).

import { usesArtifactFrameHost } from "./artifactFrame";
import type { OpenArtifactFrameSession } from "./openArtifactsApi";
import { isSecureConnection } from "./secureTransport";

/**
 * An editor the shell serves has an origin of its own and may use it. It must never get
 * `allow-top-navigation`: in the app's window it would be handed the key to the app's commands.
 */
export const SHELL_EDITOR_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads";

export type OpenArtifactFrameProblem = "app_outdated" | "hub_outdated";

export class OpenArtifactFrameError extends Error {
  constructor(readonly problem: OpenArtifactFrameProblem) {
    super(problem);
  }
}

/** The shell's address for this editor, or null where the Hub's own works. */
export async function shellEditorOrigin(session: OpenArtifactFrameSession): Promise<string | null> {
  if (!usesArtifactFrameHost() || !isSecureConnection()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<string>("oa_frame_open", {
      artifactType: session.artifact.artifact_type,
      id: session.artifact.id,
      token: session.token,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "hub_outdated") throw new OpenArtifactFrameError("hub_outdated");
    // An app from before this, running a newer web UI: "Command oa_frame_open not found"
    if (/oa_frame_open/.test(message)) throw new OpenArtifactFrameError("app_outdated");
    throw new Error(message);
  }
}

/** The frame's address, and the origin its messages come from. */
export function editorFrameAddress(
  session: OpenArtifactFrameSession,
  origins: { shell: string | null; hub: string; page: string },
): { src: string; origin: string } {
  const url = new URL(session.editor_url, origins.shell ?? origins.hub);
  url.searchParams.set("open_artifacts_shell", origins.page);
  url.searchParams.set("open_artifacts_id", session.artifact.id);
  // The shell adds the token itself.
  if (!origins.shell) url.searchParams.set("oa_t", session.token);
  // `origin` of a custom scheme's URL is "null" by the standard.
  return { src: url.toString(), origin: origins.shell ?? url.origin };
}
