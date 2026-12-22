/**
 * Default design systems: the system a new design or deck starts from without anyone picking one.
 *
 * There are three places a default comes from, and the first that has one wins:
 *
 * 1. `folder`: the library folder the new artifact goes into names a design system, or the nearest folder above it
 *    does (subfolders inherit). Only a design system filed in that folder or a folder above it can be named, so the
 *    people who work in the folder can open it.
 * 2. `you`: the person made a design system their own default.
 * 3. `site`: a site's admins made a design system everyone on the site can open the site's default (sites only).
 *
 * A default is worked out when it is read, never kept as a copy: a system that went to the trash, was deleted, left
 * the folders it was named from, or (for the site's) is no longer open to everyone simply stops applying, and the next
 * place is asked. Agents see the default that applies as `default` on the system in `Artifact list` (with `type:
 * "design-system"`) and in `quickstart`'s `related`, listed first.
 *
 * Platform neutral: no Node or DOM APIs.
 */

/** The type id of a design system. */
export const DESIGN_SYSTEM_TYPE = 'design-system';

/** Where the default design system that applies comes from, most specific first. */
export type DesignSystemDefault = 'folder' | 'you' | 'site';

/** The order in which the places are asked. */
export const DESIGN_SYSTEM_DEFAULTS: readonly DesignSystemDefault[] = ['folder', 'you', 'site'];

/** The refusal of a design system a folder cannot name, or of a default that cannot be set. */
export const DESIGN_SYSTEM_ERRORS = {
  /** Not a design system filed in the folder or a folder above it (a folder's), or not one you can open (yours). */
  invalid: 'design_system_invalid',
  /** The site's default must be open to everyone on the site. */
  notEveryone: 'design_system_not_everyone',
} as const;

/**
 * The design system that applies in a library folder ({@link FolderView.designSystem}): its id, its title, and the
 * folder that named it (`from`: the folder itself, or the folder above it it is inherited from).
 */
export interface FolderDesignSystem {
  id: string;
  title: string;
  from: string;
}

/** Which defaults a design system is now, for the person asking (`ArtifactView.designDefault`). */
export interface ArtifactDesignDefault {
  /** It is the person's own default. */
  you?: boolean;
  /** It is the site's default. */
  site?: boolean;
}

/**
 * `POST /api/open-artifacts.design-systems.default`: makes a design system the person's own default (`level: "you"`)
 * or the site's (`level: "site"`, a site admin's, of a system everyone on the site can open), or stops it being one
 * (`on: false`; nothing happens when it was not). Answers {@link DesignSystemDefaultResponse}.
 */
export interface DesignSystemDefaultRequest {
  id: string;
  level: 'you' | 'site';
  on: boolean;
}

/** What the person's and the site's default design systems are now (`GET` and `POST design-systems.default`). */
export interface DesignSystemDefaultResponse {
  /** The person's own default, or `null`. */
  you: string | null;
  /** A site's: its default, or `null`. Absent on this computer, which has no site default. */
  site?: string | null;
}

/** A folder as inheritance reads it: its id, its parent, and the design system it names itself. */
export interface DesignSystemFolder {
  id: string;
  parentId: string | null;
  designSystem?: string | null;
}

/**
 * A folder's chain: its id, then its parent's, up to the top level. A parent naming no folder of `byId` ends the
 * chain, and a cycle is walked once.
 */
export function folderChainIds(byId: ReadonlyMap<string, Pick<DesignSystemFolder, 'id' | 'parentId'>>, id: string | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let at = id ? byId.get(id) : undefined; at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
    seen.add(at.id);
    out.push(at.id);
  }
  return out;
}

/**
 * The design system that applies in a folder: from the folder up, the first folder that names a system that still
 * `applies`. `applies(system, chain)` is given the system's id and the chain of the folder that names it (that folder,
 * then those above it): the system applies when it is a design system, outside the trash, filed in one of those
 * folders, and (where the caller asks for it) one the person can open. A folder whose system no longer applies is
 * passed over, as if it named none. `null`: none applies.
 */
export function inheritedDesignSystem(
  byId: ReadonlyMap<string, DesignSystemFolder>,
  folderId: string | null | undefined,
  applies: (system: string, chain: readonly string[]) => boolean,
): { system: string; from: string } | null {
  const chain = folderChainIds(byId, folderId);
  for (let i = 0; i < chain.length; i++) {
    const system = byId.get(chain[i]!)?.designSystem;
    if (system && applies(system, chain.slice(i))) return { system, from: chain[i]! };
  }
  return null;
}

/**
 * The design systems a folder can name: those of `artifacts` filed in the folder or a folder above it (`chain`, from
 * {@link folderChainIds}), outside the trash (the caller's list has none in it).
 */
export function folderDesignSystemChoices<T extends { type: string; folderId?: string | null }>(artifacts: readonly T[], chain: readonly string[]): T[] {
  const inChain = new Set(chain);
  return artifacts.filter((artifact) => artifact.type === DESIGN_SYSTEM_TYPE && !!artifact.folderId && inChain.has(artifact.folderId));
}

/**
 * Puts the default first in a list of design systems and marks it (`default`). `pick` is the default's url and where
 * it comes from; a default not in the list is added first with `add` (when given), so an agent sees it even where
 * its list would leave it out. Without a default the list is as it was.
 */
export function withDefaultFirst<T extends { url: string }>(
  list: readonly T[],
  pick: { url: string; default: DesignSystemDefault } | null,
  add?: () => T | null,
): Array<T & { default?: DesignSystemDefault }> {
  if (!pick) return [...list];
  const found = list.find((item) => item.url === pick.url) ?? add?.() ?? null;
  if (!found) return [...list];
  return [{ ...found, default: pick.default }, ...list.filter((item) => item.url !== pick.url)];
}
