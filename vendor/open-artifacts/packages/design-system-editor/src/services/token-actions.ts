import { uiFormat, uiText } from '../i18n/locale.ts';
import { isArtifactError, type ArtifactCapability } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { useFiles, type FilesState, type AckFile } from '../state/files.ts';
import { deriveModel } from '../state/model.ts';
import { useView } from '../state/view.ts';
import { checkTokenChanges, planTokenChanges, referenceFile, type TokenChange } from '../lib/token-edits.ts';
import { createFileReader } from '../lib/read-retry.ts';
import { artifactPath, session } from './session.ts';
import { announceRemoved, announceUndoable } from './announce.ts';

/** A rename may touch a component source the viewer hasn't opened. Never edit a partial snapshot. */
function missing(state: FilesState): string[] {
  return Object.keys(state.listing).filter((path) => referenceFile(path) && state.texts[path] === undefined);
}

async function loadReferences(state: FilesState, artifact: ArtifactCapability): Promise<void> {
  const reader = createFileReader({ transient: (e) => isArtifactError(e, 'unavailable') });
  const loaded: Record<string, AckFile> = {};
  await Promise.all(missing(state).map(async (path) => {
    const { hash } = state.listing[path]!;
    const text = await reader(() => artifact.readText(artifactPath(path)));
    loaded[path] = { hash, text };
  }));
  const latest = useFiles.getState();
  if (latest.readOnly || latest.preview !== null) return;
  for (const [path, entry] of Object.entries(loaded)) {
    if (latest.listing[path]?.hash !== entry.hash || latest.texts[path] !== undefined) delete loaded[path];
  }
  latest.acknowledge(loaded);
}

export async function changeTokens(family: string, changes: readonly TokenChange[], group?: string): Promise<boolean> {
  const before = useFiles.getState();
  if (before.preview !== null || before.readOnly || !changes.length) return false;
  if (changes.every(({ name, rename }) => name === rename)) return true;
  const firstError = checkTokenChanges(deriveModel(before).raw, family, changes);
  if (firstError) {
    toast.add({ title: firstError });
    return false;
  }
  if (missing(before).length) {
    try {
      await loadReferences(before, session().artifact);
    } catch (error) {
      toast.add({ title: uiText('Could not read all component files. Tokens are unchanged.'), description: String(error) });
      return false;
    }
  }
  const latest = useFiles.getState();
  if (latest.readOnly || latest.preview !== null) return false;
  const { raw, files, tokensError } = deriveModel(latest);
  const problem = tokensError || checkTokenChanges(raw, family, changes);
  if (problem || missing(latest).length || latest.conflicts.some(({ path }) => path === 'tokens.json' || path === 'README.md' || referenceFile(path))) {
    toast.add({ title: problem || uiText('Files changed during this edit. Check the files and try again.') });
    return false;
  }
  const plan = planTokenChanges(raw, files, family, changes);
  latest.edit(plan.files);
  const current = useView.getState().focus;
  for (const { name, rename } of changes) {
    if (current?.name === name && (current.kind === 'style' ? family === 'type' : current.kind === 'token' && current.family === family)) {
      useView.getState().setFocus(rename ? { ...current, name: rename } : null);
    }
  }
  if (plan.stillUsed.size) {
    announceUndoable(uiFormat`Removed ${[...plan.stillUsed].join(', ')}. Components still use it.`);
  } else if (changes[0]!.rename === undefined) announceRemoved(group ?? changes[0]!.name);
  return true;
}
