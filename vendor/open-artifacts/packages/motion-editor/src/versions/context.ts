import { versionWritePath } from '@openartifactsai/motion-core';
import { videoFlags } from '../host/flags.ts';
import { useVersions } from './store.ts';

/** What the view context says of versions and aspect ratios; the records of hand edits where the open version keeps them. */
export function versionContext(
  handEditRecords: readonly string[],
  flags: { versions: boolean; ratios: boolean } = videoFlags(),
): {
  handEditRecords: readonly string[];
  versions?: { most: number; list: readonly string[]; version: string | null };
  ratios?: boolean;
  ratio?: string | null;
} {
  const { view, versions, most } = useVersions.getState();
  const open = flags.versions ? view.version : null;
  return {
    handEditRecords: open === null ? handEditRecords : handEditRecords.flatMap((path) => versionWritePath(open, path) ?? []),
    ...(flags.versions ? { versions: { most, list: versions.records.map((record) => record.id), version: open } } : {}),
    ...(flags.ratios ? { ratios: true, ratio: view.ratio } : {}),
  };
}
