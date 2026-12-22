/**
 * Library folders: how the person organizes their library, nested up to {@link FolderLimits.depth} levels.
 *
 * A library folder is not a folder on disk. An artifact's files stay where they are (`ArtifactRecord.root`); its
 * record names the library folder it is filed in (`ArtifactRecord.folderId`), and the folders themselves are kept in
 * `<home>/folders.json`. Moving an artifact into a folder moves no file, so a path an agent session holds stays good.
 * ("Folder" alone already means an artifact's folder on disk in this protocol, hence `folderId` and `folders.*`.)
 *
 * The rules here (names, order, levels, where something may move) are shared by the daemon, which refuses a request
 * that breaks them, and by pages, which say why a target cannot be chosen. Every walk of the tree stands bad data: a
 * `parentId` naming no folder counts as the top level, and a cycle is walked once.
 *
 * A folder can also be shared from this computer to a site, as one link that opens its whole tree: its description,
 * its home page, its source and its shares are kept on its record, and the rules and routes for them are in
 * `folder-shares.ts`.
 *
 * Platform neutral: no Node or DOM APIs.
 */

import type { ArtifactRole, CloudMember, ShareCloudView, ShareGuest, ShareRole, ShareView } from './type-server.ts';
import type { SitePeopleKind } from './sites.ts';
import type { FolderDesignSystem } from './design-systems.ts';
import type {
  FolderFollow,
  FolderMovePreviewSite,
  FolderShare,
  FolderShareEnded,
  FolderShareSite,
  FolderSiteShare,
  FolderSource,
} from './folder-shares.ts';

/** A library folder's id: `fld_` and the same kind of suffix as an artifact id's. */
export const FOLDER_ID = /^fld_[0-9a-z]{10,40}$/;

/** One library folder as the daemon keeps it (`folders[]` of `<home>/folders.json`). */
export interface FolderRecord {
  id: string;
  /** Trimmed and checked ({@link folderName}). Two folders may have the same name. */
  name: string;
  /** The folder it is in; `null` at the top level. */
  parentId: string | null;
  createdAt: string;
  /** ISO; changes when the folder itself is renamed, pinned or moved (not when what is in it changes). */
  updatedAt: string;
  pinnedAt: string | null;
  /** One more on every write of this record: what `etag` in a request is checked against. */
  etag: number;
  /** Plain text shown on the folder's home page ({@link folderDescription}); absent or empty: none. */
  description?: string;
  /**
   * An artifact directly in the folder, shown first when the folder's link opens. Absent, or naming an artifact that is
   * no longer directly in it ({@link folderHomeOf}): the generated listing is shown instead.
   */
  home?: string;
  /** Where its artifacts come from by themselves: a project or an agent session. */
  source?: FolderSource;
  /** What happens to a new artifact of {@link source}; absent: `suggest`. */
  follow?: FolderFollow;
  /** Artifacts of {@link source} the person passed over: not suggested again. */
  dismissed?: string[];
  /** Where it is shared from this computer, by site (`sites.ts`). A share covers the folder's whole tree. */
  shares?: Record<string, FolderShare>;
  /** A share that ended without this computer stopping it, by site: kept until it is shared there again. */
  ended?: Record<string, FolderShareEnded>;
  /**
   * The design system new designs and decks made in it start from (an artifact id), for it and the folders in it that
   * name none (`design-systems.ts`). Only one filed in it or a folder above it applies; absent: none of its own.
   */
  designSystem?: string;
}

/**
 * What can be done with a folder: put an artifact in it (`add_artifact`), put a folder in it (`add_child`), delete it
 * (`delete`), delete it and move what it holds up a level (`delete_keeps`), move it, rename it, share it.
 */
export type FolderCan = 'add_artifact' | 'add_child' | 'delete' | 'delete_keeps' | 'move' | 'rename' | 'share';

/** One library folder as lists show it (`GET /api/open-artifacts.folders`). */
export interface FolderView {
  id: string;
  name: string;
  parentId: string | null;
  /** The folders it is in, from the top level down to its parent; empty at the top level. */
  path: { id: string; name: string }[];
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  /** {@link FolderRecord.etag} as a string: given back in `folders.update` and `folders.delete` to refuse a stale write. */
  etag: string;
  /**
   * Shared with other people. On this computer's own library: it or a folder it is in is shared to a site, and that
   * share takes it ({@link folderShared}).
   */
  shared: boolean;
  /**
   * What can be done with it. This computer's own library allows everything; `share` where a site this computer may
   * share to takes folders.
   */
  can: FolderCan[];
  /**
   * A site's library only: the person's role on it (`owner` for their own tree and for a site admin; otherwise the
   * highest a share or an opened link gives on it or a folder it is in). Absent on this computer's own library.
   */
  role?: ArtifactRole;
  /** A site's library only: whose tree it is in, when that is someone else's. */
  owner?: { id: string; name: string };
  /** Plain text shown on the folder's home page, here or on a site ({@link folderDescription}); absent: none. */
  description?: string;
  /**
   * The home page artifact ({@link folderHomeOf} here; on a site the one `folders.update` set, cleared when it leaves
   * the folder), or `null` for the generated listing.
   */
  home?: string | null;
  /** This computer's library: {@link FolderRecord.source}. */
  source?: FolderSource;
  /** This computer's library: {@link FolderRecord.follow}, `suggest` when unset. */
  follow?: FolderFollow;
  /** This computer's library: how many artifacts of its source are suggested for it (`folders.suggestions`). */
  suggested?: number;
  /** This computer's library: where it is shared itself, by site. */
  shares?: Record<string, FolderSiteShare>;
  /**
   * This computer's library: the shares of folders above it that take it, the nearest one per site
   * ({@link folderSharesOver}). Absent or empty: none.
   */
  sharedBy?: FolderShareSite[];
  /** This computer's library: {@link FolderRecord.ended}. */
  ended?: Record<string, FolderShareEnded>;
  /**
   * The design system that applies in it, its own or inherited from a folder above it (`from` names the folder that
   * set it); absent: none applies, or none the person can open.
   */
  designSystem?: FolderDesignSystem;
}

/**
 * What moving something into or out of shared folders changes (`folders.move` answers it with
 * `move_preview_required` until it is confirmed): on a site, the people (a person, an email, a domain or a group each) and the
 * open links that reach it through the folders it would join (`gains`) or leave (`loses`), the names of the folder it
 * is in now and the one it goes to (`null`: the top level), and a digest of those facts to confirm with: when any of
 * them changes, so does the digest.
 */
export interface FolderMovePreview {
  gains: { people: number; link: boolean };
  loses: { people: number; link: boolean };
  from: string | null;
  to: string | null;
  digest: string;
  /**
   * This computer's library: the sites the move publishes it to (a folder it joins is shared there) or takes it off
   * ({@link FolderMovePreviewSite.leaves}), from {@link folderMoveShares}.
   */
  sites?: FolderMovePreviewSite[];
}

/**
 * The library's limits: levels of folders (the top level is 1), folders in all, folders in one folder (or at the top
 * level; artifacts are not counted), code points in a name.
 */
export interface FolderLimits {
  depth: number;
  folders: number;
  children: number;
  name: number;
}

export const FOLDER_LIMITS: FolderLimits = { depth: 8, folders: 1000, children: 1000, name: 200 };

/**
 * What the rules below need of a folder: both {@link FolderRecord} and {@link FolderView} are one. Without `can`, a
 * folder allows everything.
 */
export interface FolderNode {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  can?: readonly FolderCan[];
}

// ---------------------------------------------------------------------------------------------------------------
// Names

/** Why a name cannot be a folder's: nothing left once trimmed, a character it cannot hold, more than 200 code points. */
export type FolderNameProblem = 'empty' | 'characters' | 'too_long';

/**
 * Characters a folder name cannot hold: control characters (C0, C1), lone surrogates, private use, noncharacters, the
 * line and paragraph separators, the blank braille pattern, the object replacement and replacement characters, two
 * symbols that draw nothing (U+16FE4, U+1D159), and format and default-ignorable characters but the variation
 * selectors, ZWNJ and ZWJ (which emoji and some scripts need). Such characters come in with a paste and make names
 * that look alike but differ, or that show as nothing.
 */
const FORBIDDEN = /[\x00-\x1f\x7f-\x9f\p{Cs}\p{Co}\p{Noncharacter_Code_Point}\u2028\u2029\u2800\ufffc\ufffd\u{16fe4}\u{1d159}]/u;
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const KEPT_INVISIBLE = /^[\p{Variation_Selector}\u200c\u200d]$/u;

function forbidden(name: string): boolean {
  if (FORBIDDEN.test(name)) return true;
  if (!INVISIBLE.test(name)) return false;
  for (const char of name) if (INVISIBLE.test(char) && !KEPT_INVISIBLE.test(char)) return true;
  return false;
}

/** The name trimmed, or what is wrong with it. Its length counts code points, at most {@link FOLDER_LIMITS}`.name`. */
export function folderName(raw: string): { name: string } | { problem: FolderNameProblem } {
  const name = raw.trim();
  if (!name) return { problem: 'empty' };
  if (forbidden(name)) return { problem: 'characters' };
  let length = 0;
  for (const _ of name) if (++length > FOLDER_LIMITS.name) return { problem: 'too_long' };
  return { name };
}

// ---------------------------------------------------------------------------------------------------------------
// Order and search

const collators = new Map<string, Intl.Collator>();

function collator(locale: string | undefined): Intl.Collator {
  const key = locale ?? '';
  let found = collators.get(key);
  if (!found) {
    found = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    collators.set(key, found);
  }
  return found;
}

/**
 * The order of folders: by name (case ignored, numbers by value), an empty name last; folders of the same name newest
 * first, then by id, so the order never depends on the list's.
 */
export function compareFolders(a: FolderNode, b: FolderNode, locale?: string): number {
  if (!a.name !== !b.name) return a.name ? -1 : 1;
  const byName = collator(locale).compare(a.name, b.name);
  if (byName) return byName;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/** The name holds the query, case and Unicode forms aside (a folder search). An empty query matches every name. */
export function folderMatches(name: string, query: string): boolean {
  return fold(name).includes(fold(query.trim()));
}

// ---------------------------------------------------------------------------------------------------------------
// The tree

interface Index {
  byId: Map<string, FolderNode>;
  /** Children by parent id; the top level's under `null`. */
  children: Map<string | null, FolderNode[]>;
}

function index(folders: readonly FolderNode[]): Index {
  const byId = new Map<string, FolderNode>();
  for (const folder of folders) if (!byId.has(folder.id)) byId.set(folder.id, folder);
  const children = new Map<string | null, FolderNode[]>();
  for (const folder of byId.values()) {
    const parent = effectiveParent(byId, folder);
    const list = children.get(parent);
    if (list) list.push(folder);
    else children.set(parent, [folder]);
  }
  return { byId, children };
}

/** The folder's parent, or `null` at the top level, or when its parent is gone (or is itself). */
function effectiveParent(byId: Map<string, FolderNode>, folder: FolderNode): string | null {
  const parent = folder.parentId;
  return parent !== null && parent !== folder.id && byId.has(parent) ? parent : null;
}

function levelIn(byId: Map<string, FolderNode>, id: string): number {
  let node = byId.get(id);
  if (!node) return 0;
  const seen = new Set<string>();
  let level = 0;
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    level++;
    const parent = effectiveParent(byId, node);
    node = parent === null ? undefined : byId.get(parent);
  }
  return level;
}

function heightIn(tree: Index, id: string): number {
  if (!tree.byId.has(id)) return 0;
  const seen = new Set<string>([id]);
  let height = 0;
  let level: string[] = [id];
  while (level.length) {
    height++;
    const next: string[] = [];
    for (const parent of level) {
      for (const child of tree.children.get(parent) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        next.push(child.id);
      }
    }
    level = next;
  }
  return height;
}

function descendantsIn(tree: Index, id: string): Set<string> {
  const found = new Set<string>();
  const queue = [id];
  while (queue.length) {
    for (const child of tree.children.get(queue.pop()!) ?? []) {
      if (child.id === id || found.has(child.id)) continue;
      found.add(child.id);
      queue.push(child.id);
    }
  }
  return found;
}

/** The folder's level: 1 at the top level, 2 in a top-level folder, and so on; 0 for an id no folder has. */
export function folderLevel(folders: readonly FolderNode[], id: string): number {
  return levelIn(index(folders).byId, id);
}

/** The height of the tree the folder tops: 1 with no folder in it; 0 for an id no folder has. */
export function folderHeight(folders: readonly FolderNode[], id: string): number {
  return heightIn(index(folders), id);
}

/** The ids of every folder inside the folder, at any level (not the folder itself). */
export function folderDescendants(folders: readonly FolderNode[], id: string): Set<string> {
  return descendantsIn(index(folders), id);
}

/**
 * Every folder once, depth first, each level in {@link compareFolders} order, with its level: the list "Move to"
 * shows. Folders a cycle keeps from the top level come last, each cycle from its first folder in that order.
 */
export function folderTree(folders: readonly FolderNode[], locale?: string): { folder: FolderNode; level: number }[] {
  const tree = index(folders);
  const order = (list: readonly FolderNode[]) => [...list].sort((a, b) => compareFolders(a, b, locale));
  const out: { folder: FolderNode; level: number }[] = [];
  const seen = new Set<string>();
  const walk = (folder: FolderNode, level: number) => {
    const stack: { folder: FolderNode; level: number }[] = [{ folder, level }];
    while (stack.length) {
      const next = stack.pop()!;
      if (seen.has(next.folder.id)) continue;
      seen.add(next.folder.id);
      out.push(next);
      const children = order(tree.children.get(next.folder.id) ?? []);
      for (let i = children.length - 1; i >= 0; i--) stack.push({ folder: children[i]!, level: next.level + 1 });
    }
  };
  for (const top of order(tree.children.get(null) ?? [])) walk(top, 1);
  if (seen.size < tree.byId.size) for (const rest of order([...tree.byId.values()])) if (!seen.has(rest.id)) walk(rest, 1);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Moving

/**
 * Why something cannot move to a target: it is there already (`here`, which a move answers as done), a folder cannot
 * go into itself (`self`) or into a folder inside it (`inside`), the folder and what is in it would go deeper than
 * {@link FolderLimits.depth} (`too_deep`), the target holds {@link FolderLimits.children} folders already (`full`, for
 * a folder only), or the target does not take it (`closed`: its `can` lacks `add_child`, or for an artifact both
 * `add_artifact` and `add_child`; also a target no folder has).
 */
export type MoveRefusal = 'here' | 'self' | 'inside' | 'too_deep' | 'full' | 'closed';

/** What is moved: an artifact (with the folder it is in now) or a folder. */
export type FolderMoveSubject = { kind: 'artifact'; folderId: string | null } | { kind: 'folder'; id: string };

/**
 * Whether `what` can move to `to` (a folder's id, or `null` for the top level): the first reason it cannot, checked in
 * the order of {@link MoveRefusal}, or `null` when it can. The top level takes anything but too many folders. An
 * artifact in a folder that is gone is at the top level.
 */
export function moveRefusal(
  folders: readonly FolderNode[],
  limits: FolderLimits,
  what: FolderMoveSubject,
  to: string | null,
): MoveRefusal | null {
  const tree = index(folders);
  let current: string | null;
  if (what.kind === 'artifact') current = what.folderId !== null && tree.byId.has(what.folderId) ? what.folderId : null;
  else {
    const moved = tree.byId.get(what.id);
    current = moved ? effectiveParent(tree.byId, moved) : null;
  }
  if (to === current) return 'here';
  const target = to === null ? null : tree.byId.get(to);
  if (what.kind === 'folder') {
    if (to === what.id) return 'self';
    if (to !== null && descendantsIn(tree, what.id).has(to)) return 'inside';
  }
  if (target === undefined) return 'closed';
  if (what.kind === 'folder') {
    const level = target === null ? 0 : levelIn(tree.byId, target.id);
    if (level + Math.max(1, heightIn(tree, what.id)) > limits.depth) return 'too_deep';
    if ((tree.children.get(to)?.length ?? 0) >= limits.children) return 'full';
  }
  if (target?.can) {
    const takes = target.can.includes('add_child') || (what.kind === 'artifact' && target.can.includes('add_artifact'));
    if (!takes) return 'closed';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The Library API's bodies (routes `folders*` of `LIBRARY_ROUTES`)

/** `GET /api/open-artifacts.folders`: every folder, and the limits. */
export interface FoldersResponse {
  folders: FolderView[];
  limits: FolderLimits;
}

/** A site's `folders.default`: a saved choice and, until the person saves one, suggestions they can use. */
export interface DefaultFolderResponse {
  folderId: string | null;
  unavailable: boolean;
  suggestedFolderIds: string[];
}

/** `POST /api/open-artifacts.folders.create`. Answers {@link FolderResponse}. */
export interface CreateFolderRequest {
  name: string;
  /** The folder to make it in; absent or `null` for the top level. */
  parentId?: string | null;
  /** Checked as {@link folderDescription}. */
  description?: string;
  /**
   * Artifacts to move into it once it is made. Absent with a `source`: every artifact of the source that is in no
   * folder yet.
   */
  artifacts?: string[];
  source?: FolderSource;
  /** `suggest` when unset. `auto` is the person's to set: refused inside an agent's session. */
  follow?: FolderFollow;
}

/** What `folders.create` and `folders.update` answer. */
export interface FolderResponse {
  folder: FolderView;
}

/**
 * `POST /api/open-artifacts.folders.update`: rename, pin or unpin. With `etag`, refused (`folder_stale`) when the
 * folder changed since. A name that is the same once checked answers the folder as it is. Answers {@link FolderResponse}.
 */
export interface UpdateFolderRequest {
  id: string;
  name?: string;
  pinned?: boolean;
  etag?: string;
  /** Checked as {@link folderDescription}; empty clears it. */
  description?: string;
  /** An artifact directly in the folder ({@link isFolderHome}; else `folder_home_invalid`), or `null` to clear it. */
  home?: string | null;
  /** `auto` is the person's to set: refused inside an agent's session. */
  follow?: FolderFollow;
  /**
   * The design system the folder names (an artifact id or url), or `null` for none: a design system filed in the
   * folder or a folder above it (`design_system_invalid` otherwise). On a site, the folder's owner and editors set it.
   */
  designSystem?: string | null;
}

/**
 * `POST /api/open-artifacts.folders.delete`. Without `contents` only an empty folder is deleted (`folder_not_empty`
 * otherwise); with `'up'`, what it holds (folders and artifacts) moves to its parent, or to the top level, first. No
 * artifact is deleted either way. With `etag`, refused (`folder_stale`) when the folder changed since. On this
 * computer, a folder that is shared, or holds one that is, at any depth ({@link folderSharedWithin}), is refused
 * (`folder_shared`): its sharing is stopped first.
 */
export interface DeleteFolderRequest {
  id: string;
  etag?: string;
  contents?: 'up';
}

/** What `folders.delete` answers: how many artifacts and folders moved up a level. */
export interface DeleteFolderResult {
  moved: { artifacts: number; folders: number };
}

/**
 * `POST /api/open-artifacts.folders.move`: an artifact or a folder moved to another folder, or to the top level
 * (`to: null`). With `from`, refused (`moved_elsewhere`) when it is not there now. Moving it where it is is done.
 *
 * On a site, a move that changes who can open what is moved (it joins or leaves shared folders) is answered with
 * `move_preview_required` and a {@link FolderMovePreview} (the error's `preview`) until the request carries that
 * preview's `digest` as `confirm`; a `confirm` that is no longer the preview's is answered with `move_preview_stale`
 * and the preview as it is now.
 *
 * On this computer, a move into or out of a folder shared to a site ({@link folderMoveShares}) is answered the same
 * way, the preview naming those sites ({@link FolderMovePreview.sites}); the confirmed move says with `publish` whether
 * what joins a share goes up now (the library page and the command line always say it does). A move asked from an
 * agent's session is not previewed: it only moves, and what joins a share waits, not sent, for the person.
 */
export interface MoveToFolderRequest {
  kind: 'artifact' | 'folder';
  id: string;
  to: string | null;
  from?: string | null;
  /** The `digest` of the {@link FolderMovePreview} the person confirmed. */
  confirm?: string;
  /**
   * This computer's library, with `confirm`: `true` sends what joins a shared folder there now; `false` (the default)
   * only moves it, and it waits there, not sent (`FolderSiteShare.unsent`). What leaves a share is taken off its site
   * either way, unless it was also shared there on its own.
   */
  publish?: boolean;
}

/** What `folders.move` answers: where it is now, and a moved folder as it is now. */
export interface MoveToFolderResult {
  kind: 'artifact' | 'folder';
  id: string;
  folderId: string | null;
  folder?: FolderView;
}

// ---------------------------------------------------------------------------------------------------------------
// Sharing a folder (a site's library only: `GET` / `POST` `folder.share` of `LIBRARY_ROUTES`)

/**
 * Who may open a folder on a site besides the people it is shared with: nobody else (`restricted`), or a signed-in
 * person who opens one of its links (`link`). There is no `public` folder.
 */
export type FolderGeneralAccess = 'restricted' | 'link';

/**
 * `POST folder.share`: a change of a folder's sharing, checked whole before any of it is applied (as an artifact's
 * {@link ShareRequest}, without its local-network, guest and settings parts). Only the folder's owner (or a site admin)
 * changes it. Whatever is in the folder, at any depth, follows.
 */
export interface FolderShareRequest {
  id: string;
  access?: FolderGeneralAccess;
  /** {@link CloudMember.id} → a new role, or `null` to remove them. */
  members?: Record<string, ShareRole | null>;
  /** Turn each role's link on or off. */
  links?: Partial<Record<ShareRole, boolean>>;
  /** Roles whose link gets a new address: the old one stops working and the people who opened it lose what it gave. */
  reset?: ShareRole[];
  /** {@link ShareGuest.id} → `null`: removes someone who came in through one of the folder's links. */
  guests?: Record<string, null>;
}

/** {@link FolderShareView.cloud}: as an artifact's {@link ShareCloudView}, without its settings. */
export interface FolderShareCloudView extends Omit<ShareCloudView, 'access' | 'settings'> {
  /** The folder's page on the site (`/f/<id>`). */
  url: string;
  access: FolderGeneralAccess;
}

/**
 * A folder above this one that is shared by itself (a share, or an open link while its general access is `link`):
 * what everything in it, this folder included, gets from it. Its members are listed as {@link FolderShareCloudView}'s.
 */
export interface FolderShareInherited {
  id: string;
  name: string;
  access: FolderGeneralAccess;
  /** The folder has an enabled invitation within the site's role limit. Absent on older sites. */
  link?: boolean;
  members: CloudMember[];
}

/**
 * `GET folder.share?id=`: a folder's sharing as the asker may see it, shaped as an artifact's {@link ShareView}: the
 * links by role (every address for its owner; for anyone else only a link that works and gives no more than their own
 * role), the share itself (`cloud`), and the shared folders above it (`inherited`, the nearest first; only those the
 * asker has a role on).
 */
export interface FolderShareView {
  id: string;
  name: string;
  links: ShareView['links'];
  cloud: FolderShareCloudView;
  inherited: FolderShareInherited[];
  /**
   * The people who came in through the folder's links, as an artifact's Share view lists them: given to the folder's
   * owner (anyone else gets none), and never online, since a folder has no page of its own to be connected to.
   */
  guests?: ShareGuest[];
  /**
   * The site's links work only for a signed-in person (`OA_GUESTS=false`): the dialog words "Anyone with the link" as
   * "Anyone signed in with the link". Absent: a link also lets in someone who is not signed in, as a guest.
   */
  signIn?: true;
  /**
   * The kinds of people the site lets a folder be shared with by name (`OA_SHARE_PEOPLE`), as `ShellCloud.people`:
   * the Share dialog's "Add people" field takes only these, and a member of another kind (here or in `inherited`) is
   * shown as having no access. Empty: nobody by name. Absent: every kind (a host that predates it, or one that allows
   * all three).
   */
  people?: SitePeopleKind[];
}

// ---------------------------------------------------------------------------------------------------------------
// Errors

/** The codes the folder routes answer a refusal with (HTTP status beside each). */
export const FOLDER_ERRORS = {
  /** 400: a name that is empty, holds a character it cannot, or is too long. */
  nameInvalid: 'folder_name_invalid',
  /** 404: the folder, the artifact, the target or the parent is not there. */
  notFound: 'not_found',
  /** 409: the library holds {@link FolderLimits.folders} folders already. */
  limit: 'folder_limit',
  /** 409: the target (or the parent) holds {@link FolderLimits.children} folders already. */
  full: 'folder_full',
  /** 409: deeper than {@link FolderLimits.depth} levels. */
  depthLimit: 'folder_depth_limit',
  /** 409: a folder moved into itself or a folder inside it. */
  cycle: 'folder_cycle',
  /** 409: the target folder does not take it (its `can`). */
  closed: 'folder_closed',
  /** 409: deleting a folder that holds something, without `contents: 'up'`. */
  notEmpty: 'folder_not_empty',
  /** 409: the `etag` given is not the folder's now. */
  stale: 'folder_stale',
  /** 409: the `from` given is not where it is now. */
  movedElsewhere: 'moved_elsewhere',
  /**
   * 409: the move changes who can open it (on a site), or where it is shared (on this computer); the error's `preview`
   * says how ({@link FolderMovePreview}).
   */
  movePreviewRequired: 'move_preview_required',
  /** 409: the `confirm` given is not the preview's digest now; the error's `preview` is the new one. */
  movePreviewStale: 'move_preview_stale',
  /** 400: a `home` that is not an artifact directly in the folder ({@link isFolderHome}). */
  homeInvalid: 'folder_home_invalid',
  /** 400: a `description` that holds a character it cannot, or is too long ({@link folderDescription}). */
  descriptionInvalid: 'folder_description_invalid',
  /** 409, this computer: deleting a folder that is shared to a site, or holds one that is; its sharing is stopped first. */
  shared: 'folder_shared',
  /** 400, this computer: sharing a folder to a site that does not take folders (`SyncCaps.folders`). */
  unsupported: 'folders_unsupported',
} as const;

export type FolderErrorCode = (typeof FOLDER_ERRORS)[keyof typeof FOLDER_ERRORS];

/** The code a {@link MoveRefusal} is answered with (`here` is not refused: the move is done). */
export const MOVE_REFUSAL_ERRORS: Record<Exclude<MoveRefusal, 'here'>, FolderErrorCode> = {
  self: FOLDER_ERRORS.cycle,
  inside: FOLDER_ERRORS.cycle,
  too_deep: FOLDER_ERRORS.depthLimit,
  full: FOLDER_ERRORS.full,
  closed: FOLDER_ERRORS.closed,
};
