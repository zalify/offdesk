import { readOpenArtifactFileBytes, type OpenArtifactFileEntry } from "@/lib/openArtifactsApi";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { createSlots } from "@/lib/requestSlots";

/** A canvas or a deck can have dozens of files: they leave room for the rest of the app. */
const readSlots = createSlots(6);

/**
 * A file of an artifact, read once for as long as it says the same: an agent that changes one
 * screen of forty costs one read, and so does going on after a read that failed halfway.
 */
export async function readArtifactFile(
  id: string,
  file: Pick<OpenArtifactFileEntry, "path" | "hash">,
): Promise<Uint8Array | null> {
  const queryKey = odkQueryKeys.openArtifactFile(id, file.path, file.hash);
  const read = await odkQueryClient.fetchQuery({
    queryKey,
    queryFn: () => readSlots(() => readOpenArtifactFileBytes(id, file.path)),
    staleTime: Infinity,
    structuralSharing: false,
  });
  // Changed or removed since it was listed: not what this hash stands for. (The encrypted
  // connection sends a text file without its hash; that one is taken at its word.)
  if (!read || (read.hash && read.hash !== file.hash)) odkQueryClient.removeQueries({ queryKey, exact: true });
  return read?.bytes ?? null;
}

export async function readArtifactFileText(
  id: string,
  file: Pick<OpenArtifactFileEntry, "path" | "hash">,
): Promise<string> {
  const bytes = await readArtifactFile(id, file);
  return bytes ? new TextDecoder().decode(bytes) : "";
}
