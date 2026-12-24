import { hubPrefsStorage } from "@/lib/hubPrefs";

export type ArtifactsWorkspaceMode = "notes" | "docs" | "tables" | "open-artifacts";
export const ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY = "odk:artifacts-workspace-mode";

export function readInitialArtifactsWorkspaceMode(): ArtifactsWorkspaceMode {
  try {
    const saved = hubPrefsStorage.getItem(ARTIFACTS_WORKSPACE_MODE_STORAGE_KEY);
    if (
      saved === "notes" ||
      saved === "docs" ||
      saved === "tables" ||
      saved === "open-artifacts"
    ) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "docs";
}
