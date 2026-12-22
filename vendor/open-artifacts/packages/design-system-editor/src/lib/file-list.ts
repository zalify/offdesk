/** Choosing what the file list shows. */

/**
 * The first file, in name order, directly in the folder `path` sits in: what the file list shows in place of a path that
 * is no file (a folder, a file that went away). A folder that is gone too counts as the top folder. `null` when the
 * folder holds no files of its own.
 */
export function firstFileBeside(paths: readonly string[], path: string): string | null {
  const trimmed = path.replace(/\/+$/, '');
  let folder = trimmed.slice(0, trimmed.lastIndexOf('/') + 1);
  if (!paths.some((each) => each.startsWith(folder))) folder = '';
  const files = paths.filter((each) => each.startsWith(folder) && !each.slice(folder.length).includes('/')).sort();
  return files[0] ?? null;
}
