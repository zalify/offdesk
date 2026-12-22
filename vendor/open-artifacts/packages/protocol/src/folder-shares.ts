/**
 * Sharing a library folder from this computer to a site: one link opens the folder's whole tree.
 *
 * A folder of this computer's library (`folders.ts`) can be shared to a site that takes folders (`SyncCaps.folders`,
 * `sites.ts`). To a share service it goes as snapshots: each artifact in it is a share of its own, shared through the
 * folder (`visibility: 'folder'`, `share.ts`) unless it was shared on its own already, and the folder is a list of
 * those shares ({@link WebFolder}). Everything in a shared folder can be seen, each artifact at its own link too. To a
 * live site it goes as a folder of that site, in the person's own tree there, holding the artifacts published there
 * live (`link.folders`, `link.ts`).
 *
 * - A share covers the folder's whole tree: every artifact and subfolder in it, at any depth, but those it excludes
 *   ({@link FolderShare.excluded}: an excluded subfolder takes its whole tree with it). A subfolder may be shared as
 *   well, with a link of its own that opens only its tree.
 * - Moving something into a shared folder shares it there; moving it out takes it off ({@link folderMoveShares}). The
 *   person confirms the move, and what joins goes up with it; what an agent moves only moves, and waits, not sent,
 *   for the person ({@link FolderSiteShare.unsent}).
 * - The folder's link opens its home page: the artifact {@link FolderRecord.home}, or a generated listing of its
 *   subfolders and artifacts.
 * - A new artifact of the folder's source ({@link FolderSource}) is suggested for it (`follow: 'suggest'`, the
 *   default), moved into it by itself (`auto`), or neither (`off`). Moving it in never sends it: only a share's own
 *   automatic updates do, and only the person turns them on.
 * - Sharing a folder, changing or stopping its sharing, `follow: 'auto'` and a share's `auto` are the person's
 *   decisions, as sharing an artifact is: refused inside an agent's session.
 *
 * The rules here are pure functions shared by the daemon and pages. Every walk of the tree stands bad data, as those
 * of `folders.ts` do: a `parentId` naming no folder counts as the top level, a cycle is walked once, an artifact in a
 * folder that is gone is at the top level, and an `excluded` or `home` id that names nothing is passed over.
 *
 * Platform neutral: no Node or DOM APIs.
 */

import type { OpenArtifactsErrorCode } from './errors.ts';
import { compareFolders, type FolderNode, type FolderView } from './folders.ts';
import type { FolderShareView, FolderGeneralAccess, FolderShareRequest } from './folders.ts';
import type { WebShareErrorDetail } from './share.ts';
import type { SyncMode } from './sites.ts';
import type { ShareRole } from './type-server.ts';

// ---------------------------------------------------------------------------------------------------------------
// The record

/** Where a folder's artifacts come from by themselves: a project's (its folder, absolute) or one agent session's. */
export type FolderSource = { kind: 'project'; project: string } | { kind: 'session'; harness: string; session: string };

/**
 * What happens when the folder's source has a new artifact that is in no folder: nothing (`off`), it is suggested for
 * the folder (`suggest`, the default), or it is moved into it (`auto`). Moving it in sends nothing anywhere.
 */
export type FolderFollow = 'off' | 'suggest' | 'auto';

export const FOLDER_FOLLOWS: readonly FolderFollow[] = ['off', 'suggest', 'auto'];

/** The most code points a folder's description has. */
export const FOLDER_DESCRIPTION_MAX = 2000;

/** A folder shared on one site, as its record keeps it ({@link FolderRecord.shares}). */
export interface FolderShare {
  /** The folder's id at the site. */
  id: string;
  /** Its link (`<share origin>/f/<id>`; a live site: `<app origin>/f/<id>`). */
  url: string;
  /** The site's API origin it was shared to (a live site: its Link endpoint). */
  endpoint: string;
  /**
   * `live`: a folder of the site, made through the Link (`link.folders`): its artifacts are live artifacts of the
   * site, and who may open it is the folder's own sharing there. Absent: `snapshot`.
   */
  sync?: SyncMode;
  /** New revisions of its artifacts, and changes of its tree, go up by themselves. Only the person turns it on. */
  auto: boolean;
  /** `snapshot`: people may make a copy of each artifact. */
  allow_copy: boolean;
  /** When the tree was last sent (the site's time). */
  updated_at: string;
  /**
   * The artifacts on the site as part of it, artifact id → its share id there (a live site: its artifact id there):
   * what the last send had.
   */
  members: Record<string, string>;
  /** `live`: the folder's subfolders on the site, folder id here → folder id there. */
  folders?: Record<string, string>;
  /**
   * Artifacts and subfolders that stay in the folder here and are left out of this share. An excluded subfolder
   * leaves out its whole tree.
   */
  excluded?: string[];
  /** What the last send had, to tell whether the shared copy is behind ({@link folderSentBehind}); not in a view. */
  sent?: FolderSent;
}

/**
 * What the last send of a folder to a site had ({@link FolderShare.sent}), in the terms of the site: artifacts by their
 * id there, subfolders by their id here (their key on the site).
 */
export interface FolderSent {
  name: string;
  /** Empty when there is none. */
  description: string;
  /** The home page artifact's id on the site, or `null` for the generated listing. */
  home: string | null;
  /** Each subfolder sent: its id here, its name, and its parent's id here (`null`: directly in the shared folder). */
  folders: Array<[key: string, name: string, parent: string | null]>;
  /** Each artifact sent: its id on the site, and the subfolder it is in (`null`: directly in the shared folder). */
  items: Array<[member: string, folder: string | null]>;
}

/** How a folder's share on a site ended without this computer stopping it. */
export interface FolderShareEnded {
  status: 'revoked' | 'removed' | 'gone';
  /** The link that no longer opens. */
  url: string;
  /** Why the service took it down (`removed` only). */
  reason?: string;
  /** When this computer found out (ISO). */
  at: string;
}

/**
 * A folder's share on one site as a client sees it ({@link FolderView.shares}): the record without
 * {@link FolderShare.sent}, whether the shared copy is behind the folder here, and how much waits to be sent.
 */
export interface FolderSiteShare extends Omit<FolderShare, 'sent'> {
  /**
   * An update (`folders.share` with `update: true`) would change what people see of what is there already: the
   * folder's name, description or home page, its subfolders, or where its sent artifacts are, differ from what was
   * sent ({@link folderSentBehind}), or one of those artifacts has a revision here newer than the one people see.
   * Artifacts not sent yet do not set it: they are {@link unsent}.
   */
  behind?: boolean;
  /**
   * With `behind`: what is behind. `list`: the tree, or the name, description or home page. `members`: the artifacts
   * whose revision people see is older than their folder here (snapshots only: a live artifact syncs by itself).
   */
  behindBy?: { list: boolean; members: string[] };
  /** How many artifacts the share takes that are not on the site yet: they go up when the person sends them. */
  unsent?: number;
}

/** A share that takes a folder or an artifact: the site, and the shared folder (itself or one it is in). */
export interface FolderShareSite {
  site: string;
  /** The shared folder's id and name. */
  id: string;
  name: string;
}

/** One site a move publishes something to, or takes it off ({@link FolderMovePreview.sites}). */
export interface FolderMovePreviewSite {
  site: string;
  /** The site's name as the person sees it. */
  name: string;
  /** The link of the shared folder it joins or leaves there. */
  url: string;
  /** It leaves the folder shared there: it is taken off the site, unless it was also shared there on its own. */
  leaves?: true;
}

// ---------------------------------------------------------------------------------------------------------------
// What the rules need

/** What the rules below need of a folder: a {@link FolderRecord} and a {@link FolderView} are one. */
export interface FolderShareNode extends FolderNode {
  shares?: Readonly<Record<string, { excluded?: readonly string[] }>>;
}

/** What the rules below need of an artifact: its id and the library folder it is in (absent or `null`: none). */
export interface FolderArtifactNode {
  id: string;
  folderId?: string | null;
}

interface Tree {
  byId: Map<string, FolderShareNode>;
  /** Children by parent id; the top level's under `null`. */
  children: Map<string | null, FolderShareNode[]>;
}

function parentIn(byId: Map<string, FolderShareNode>, folder: FolderShareNode): string | null {
  const parent = folder.parentId;
  return parent !== null && parent !== folder.id && byId.has(parent) ? parent : null;
}

function treeOf(folders: readonly FolderShareNode[]): Tree {
  const byId = new Map<string, FolderShareNode>();
  for (const folder of folders) if (!byId.has(folder.id)) byId.set(folder.id, folder);
  const children = new Map<string | null, FolderShareNode[]>();
  for (const folder of byId.values()) {
    const parent = parentIn(byId, folder);
    const list = children.get(parent);
    if (list) list.push(folder);
    else children.set(parent, [folder]);
  }
  return { byId, children };
}

/** The folder and every folder it is in, nearest first; empty for an id no folder has. A cycle is walked once. */
function chainOf(tree: Tree, id: string | null): string[] {
  const chain: string[] = [];
  let node = id === null ? undefined : tree.byId.get(id);
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    chain.push(node.id);
    const parent = parentIn(tree.byId, node);
    node = parent === null ? undefined : tree.byId.get(parent);
  }
  return chain;
}

/** The artifact's folder, or `null` when it is in none or in one that is gone. */
function folderOf(tree: Tree, artifact: FolderArtifactNode): string | null {
  const id = artifact.folderId ?? null;
  return id !== null && tree.byId.has(id) ? id : null;
}

/**
 * The shares that take something whose own id is `self` (an artifact's, or a folder's) and that sits in `chain` (its
 * folder and those above, nearest first; a folder's chain starts with itself): a share of a folder of the chain takes
 * it unless that share excludes it or a folder between them.
 */
function sharesOn(tree: Tree, self: string, chain: readonly string[]): FolderShareSite[] {
  const out: FolderShareSite[] = [];
  const between: string[] = chain[0] === self ? [] : [self];
  for (const id of chain) {
    const folder = tree.byId.get(id)!;
    for (const [site, share] of Object.entries(folder.shares ?? {})) {
      const excluded = share.excluded ?? [];
      if (between.some((item) => excluded.includes(item))) continue;
      out.push({ site, id, name: folder.name });
    }
    between.push(id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Description and home page

/** Why a text cannot be a folder's description: a character it cannot hold, more than 2000 code points. */
export type FolderDescriptionProblem = 'characters' | 'too_long';

/** Control characters but tab and line feed, lone surrogates and noncharacters: what plain text cannot hold. */
const NOT_PLAIN_TEXT = /[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cs}\p{Noncharacter_Code_Point}]/u;

/**
 * The description as it is kept, or what is wrong with it: plain text, line breaks as `\n`, trimmed (empty clears it),
 * at most {@link FOLDER_DESCRIPTION_MAX} code points.
 */
export function folderDescription(raw: string): { description: string } | { problem: FolderDescriptionProblem } {
  const description = raw.replace(/\r\n?/g, '\n').trim();
  if (NOT_PLAIN_TEXT.test(description)) return { problem: 'characters' };
  let length = 0;
  for (const _ of description) if (++length > FOLDER_DESCRIPTION_MAX) return { problem: 'too_long' };
  return { description };
}

/** Whether an artifact can be the folder's home page: it is directly in the folder (not in a subfolder of it). */
export function isFolderHome(folderId: string, artifactId: string, artifacts: readonly FolderArtifactNode[]): boolean {
  return artifacts.some((artifact) => artifact.id === artifactId && (artifact.folderId ?? null) === folderId);
}

/**
 * The folder's home page as it stands: its `home` while that artifact is still directly in it, else `null` (moved
 * away, deleted or in the trash, when the trash is not among `artifacts`): the generated listing.
 */
export function folderHomeOf(folder: { id: string; home?: string | null }, artifacts: readonly FolderArtifactNode[]): string | null {
  return folder.home && isFolderHome(folder.id, folder.home, artifacts) ? folder.home : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Which shares take what

/**
 * Every share that takes the folder: its own, and those of the folders it is in that do not exclude it or a folder
 * between them, nearest first (a folder's own shares first, then its parent's…). Empty for an id no folder has.
 */
export function folderSharesOver(folders: readonly FolderShareNode[], id: string): FolderShareSite[] {
  const tree = treeOf(folders);
  return sharesOn(tree, id, chainOf(tree, id));
}

/** Every share that takes the artifact: those of its folder and the folders above, as {@link folderSharesOver}. */
export function artifactSharesOver(folders: readonly FolderShareNode[], artifact: FolderArtifactNode): FolderShareSite[] {
  const tree = treeOf(folders);
  return sharesOn(tree, artifact.id, chainOf(tree, folderOf(tree, artifact)));
}

/** The share on `site` that takes the folder: its own, or the nearest one above that takes it; `null` when none. */
export function folderCoveringShare(folders: readonly FolderShareNode[], id: string, site: string): FolderShareSite | null {
  return folderSharesOver(folders, id).find((share) => share.site === site) ?? null;
}

/**
 * {@link FolderView.sharedBy}: the shares of folders above it that take the folder, the nearest one per site, in the
 * order of {@link folderSharesOver}. Its own shares are not among them.
 */
export function folderSharedBy(folders: readonly FolderShareNode[], id: string): FolderShareSite[] {
  const seen = new Set<string>();
  const out: FolderShareSite[] = [];
  for (const share of folderSharesOver(folders, id)) {
    if (share.id === id || seen.has(share.site)) continue;
    seen.add(share.site);
    out.push(share);
  }
  return out;
}

/** {@link FolderView.shared} on this computer: some share takes the folder (its own or one above). */
export function folderShared(folders: readonly FolderShareNode[], id: string): boolean {
  return folderSharesOver(folders, id).length > 0;
}

/** Whether the folder, or a folder inside it at any depth, is shared itself: such a folder is not deleted. */
export function folderSharedWithin(folders: readonly FolderShareNode[], id: string): boolean {
  const tree = treeOf(folders);
  if (!tree.byId.has(id)) return false;
  const queue = [id];
  const seen = new Set<string>(queue);
  while (queue.length) {
    const next = tree.byId.get(queue.pop()!)!;
    if (Object.keys(next.shares ?? {}).length) return true;
    for (const child of tree.children.get(next.id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      queue.push(child.id);
    }
  }
  return false;
}

/**
 * Whether `item` is an artifact or a folder inside the folder's tree, at any depth (exclusions aside), or neither
 * (`null`; the folder itself is neither): what `folders.share.exclude` takes.
 */
export function folderSubtreeHas(
  folders: readonly FolderShareNode[],
  artifacts: readonly FolderArtifactNode[],
  id: string,
  item: string,
): 'artifact' | 'folder' | null {
  const tree = treeOf(folders);
  if (!tree.byId.has(id) || item === id) return null;
  if (tree.byId.has(item)) return chainOf(tree, item).includes(id) ? 'folder' : null;
  const artifact = artifacts.find((a) => a.id === item);
  return artifact && chainOf(tree, folderOf(tree, artifact)).includes(id) ? 'artifact' : null;
}

// ---------------------------------------------------------------------------------------------------------------
// What a share sends

/**
 * What a share of a folder sends: its subfolders and artifacts at any depth, but those it excludes (an excluded
 * subfolder with its whole tree). `parentId` and `folderId` are `null` directly in the shared folder.
 */
export interface FolderShareContent {
  /** Depth first, each level in {@link compareFolders} order. */
  folders: Array<{ id: string; name: string; parentId: string | null }>;
  /** In the order given. */
  artifacts: Array<{ id: string; folderId: string | null }>;
}

/**
 * {@link FolderShareContent} of the folder's share on `site` (its `excluded`); with no share there (a first share),
 * the whole tree. Empty for an id no folder has. A folder a cycle joins to the tree is taken once.
 */
export function folderShareContent(
  folders: readonly FolderShareNode[],
  artifacts: readonly FolderArtifactNode[],
  id: string,
  site?: string,
  locale?: string,
): FolderShareContent {
  const tree = treeOf(folders);
  const root = tree.byId.get(id);
  const out: FolderShareContent = { folders: [], artifacts: [] };
  if (!root) return out;
  const excluded = new Set(site === undefined ? [] : (root.shares?.[site]?.excluded ?? []));
  const taken = new Set<string>([id]);
  const stack: Array<{ folder: FolderShareNode; parent: string | null }> = [];
  const push = (parent: string) => {
    const children = [...(tree.children.get(parent) ?? [])].sort((a, b) => compareFolders(a, b, locale));
    for (let i = children.length - 1; i >= 0; i--) stack.push({ folder: children[i]!, parent: parent === id ? null : parent });
  };
  push(id);
  while (stack.length) {
    const { folder, parent } = stack.pop()!;
    if (taken.has(folder.id) || excluded.has(folder.id)) continue;
    taken.add(folder.id);
    out.folders.push({ id: folder.id, name: folder.name, parentId: parent });
    push(folder.id);
  }
  for (const artifact of artifacts) {
    const at = folderOf(tree, artifact);
    if (at === null || !taken.has(at) || excluded.has(artifact.id)) continue;
    out.artifacts.push({ id: artifact.id, folderId: at === id ? null : at });
  }
  return out;
}

/**
 * What a send of the folder would have now ({@link FolderSent}), from its {@link folderShareContent} and the share's
 * `members`, and the artifacts it takes that are not on the site yet (`unsent`, in content order): those are left out
 * of `sent` until they go. The home page is sent only while it is directly in the folder and on the site.
 */
export function folderSentOf(
  folder: { name: string; description?: string; home?: string | null },
  content: FolderShareContent,
  members: Readonly<Record<string, string>>,
): { sent: FolderSent; unsent: string[] } {
  const items: FolderSent['items'] = [];
  const unsent: string[] = [];
  for (const artifact of content.artifacts) {
    const member = Object.hasOwn(members, artifact.id) ? members[artifact.id] : undefined;
    if (member === undefined) unsent.push(artifact.id);
    else items.push([member, artifact.folderId]);
  }
  const home = folder.home ? content.artifacts.find((a) => a.id === folder.home && a.folderId === null) : undefined;
  const homeMember = home && Object.hasOwn(members, home.id) ? members[home.id]! : null;
  return {
    sent: {
      name: folder.name,
      description: folder.description ?? '',
      home: homeMember,
      folders: content.folders.map((f) => [f.id, f.name, f.parentId]),
      items,
    },
    unsent,
  };
}

function sortedRows(rows: ReadonlyArray<ReadonlyArray<string | null>>): string {
  return JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
}

/**
 * Whether the shared copy is behind the folder now: no send is known (`sent` absent), or the name, description, home
 * page, subfolders (their names and places) or the places of the sent artifacts differ. Order does not count: a site
 * shows a folder by name.
 */
export function folderSentBehind(sent: FolderSent | undefined, now: FolderSent): boolean {
  if (!sent) return true;
  if (sent.name !== now.name || (sent.description ?? '') !== now.description || (sent.home ?? null) !== now.home) return true;
  return sortedRows(sent.folders ?? []) !== sortedRows(now.folders) || sortedRows(sent.items ?? []) !== sortedRows(now.items);
}

// ---------------------------------------------------------------------------------------------------------------
// Moving into and out of shared folders

/** What is moved, for {@link folderMoveShares}: an artifact (its id, and the folder it is in now) or a folder. */
export type FolderShareSubject = { kind: 'artifact'; id: string; folderId: string | null } | { kind: 'folder'; id: string };

/**
 * The shares a move to `to` (a folder's id, or `null` for the top level) makes it join (`gains`) and leave (`loses`),
 * each as in {@link folderSharesOver}. A moved folder's own shares, and those inside it, go with it and are neither.
 * Moving between two folders shared on the same site leaves one share and joins the other. A target no folder has is
 * the top level.
 */
export function folderMoveShares(
  folders: readonly FolderShareNode[],
  what: FolderShareSubject,
  to: string | null,
): { gains: FolderShareSite[]; loses: FolderShareSite[] } {
  let before: FolderShareSite[];
  let after: FolderShareSite[];
  if (what.kind === 'artifact') {
    before = artifactSharesOver(folders, what);
    after = artifactSharesOver(folders, { id: what.id, folderId: to });
  } else {
    before = folderSharesOver(folders, what.id);
    after = folderSharesOver(
      folders.map((folder) => (folder.id === what.id ? { ...folder, parentId: to } : folder)),
      what.id,
    );
  }
  const key = (share: FolderShareSite) => `${share.site}\n${share.id}`;
  const had = new Set(before.map(key));
  const has = new Set(after.map(key));
  return { gains: after.filter((share) => !had.has(key(share))), loses: before.filter((share) => !has.has(key(share))) };
}

// ---------------------------------------------------------------------------------------------------------------
// Suggestions

/**
 * The artifacts of a folder's source suggested for it: those of `sourceArtifacts` (the daemon's list of the source's
 * artifacts) in no folder (or one that is gone), but those the person passed over ({@link FolderRecord.dismissed}).
 * With `follow: 'off'` none.
 */
export function folderSuggested(
  folders: readonly FolderNode[],
  folder: { follow?: FolderFollow; dismissed?: readonly string[] },
  sourceArtifacts: readonly FolderArtifactNode[],
): string[] {
  if (folder.follow === 'off') return [];
  const ids = new Set(folders.map((f) => f.id));
  const dismissed = new Set(folder.dismissed ?? []);
  return sourceArtifacts
    .filter((artifact) => !dismissed.has(artifact.id) && !(artifact.folderId && ids.has(artifact.folderId)))
    .map((artifact) => artifact.id);
}

// ---------------------------------------------------------------------------------------------------------------
// The Library API's bodies (routes `folders.suggestions*` and `folders.share*` of `LIBRARY_ROUTES`)

/** One artifact suggested for a folder. */
export interface FolderSuggestion {
  id: string;
  title: string;
  /** Type id. */
  type: string;
  updatedAt: string;
  /** The kind of the folder's source it comes from. */
  source: FolderSource['kind'];
}

/** `GET folders.suggestions?id=` and `folders.suggestions.dismiss`'s answer. Moving one in is `folders.move`. */
export interface FolderSuggestionsResponse {
  id: string;
  suggestions: FolderSuggestion[];
}

/** `POST folders.suggestions.dismiss`: pass over these suggested artifacts; they are not suggested again. */
export interface FolderSuggestionsDismissRequest {
  id: string;
  artifacts: string[];
}

/**
 * Why an artifact or a subfolder is left out of a folder's shared copy, or did not go: `excluded`, `missing` (gone or
 * in the trash), `conflict` (shared on another site in a way that cannot take it), or an error code (the share
 * service's or the site's refusal, `quota_exceeded`, `unsupported_type`, `too_large`, `connect_failed`…). A client
 * shows its own sentence for the codes it knows and the English `message` for the others.
 */
export type FolderLeftOutCode = 'excluded' | 'missing' | 'conflict' | OpenArtifactsErrorCode;

/** `GET folders.share.facts?id=&site=[&sync=]`: what the confirmation before sharing a folder says. */
export interface FolderShareFacts {
  id: string;
  site: string;
  endpoint: string;
  signedIn: boolean;
  /** How it would be shared there: the `sync` asked for, or the first the site takes folders as (`live` first). */
  sync: SyncMode;
  /** Artifacts already shared on the site: used as they are. */
  reused: string[];
  /** `snapshot`: artifacts that would be uploaded, with what each sends. */
  uploads: Array<{ artifact: string; files: number; bytes: number }>;
  /** `live`: artifacts not live on the site yet that would be published there now (the site's copy becomes the original). */
  publishes?: string[];
  /** How many subfolders go with it. */
  folders: number;
  /** Artifacts and subfolders that do not go, and why. Missing ones are not listed. */
  skipped: Array<{ item: string; kind: 'artifact' | 'folder'; code: FolderLeftOutCode; message: string }>;
  /** `snapshot`: places of the account's share limit the uploads would take, and how many are left now. */
  places?: { needed: number; left: number | null };
  /** `live`: `false` when the folder's link opens only for people signed in to the site (`SyncFolderCaps.sign_in`). */
  guests?: boolean;
  can_share: boolean;
  /** Why not, as the error the share would answer (`folders_unsupported`, the service's refusal…). */
  refusal?: { code: string; message: string } & WebShareErrorDetail;
  terms_url?: string;
  privacy_url?: string;
}

/** `POST folders.share`: shares the folder to a site, or sends what changed since. */
export interface FolderShareStartRequest {
  id: string;
  /** Unset: the default site. */
  site?: string;
  /** A site that takes folders both ways: which one. Unset: the first the site takes folders as (`live` first). */
  sync?: SyncMode;
  /** `snapshot`, for the artifacts uploaded now (`folders.share.settings` changes every one's). Default true. */
  allow_copy?: boolean;
  /** New revisions and changes of the tree go up by themselves; kept as {@link FolderShare.auto}. */
  auto?: boolean;
  /**
   * Already shared there: send what changed since, the artifacts not sent yet ({@link FolderSiteShare.unsent})
   * included, and a new revision of each artifact whose folder or title changed since the one people see.
   */
  update?: boolean;
  /** `live`, a first share: the folder's general access on the site, and for `link` the role its link gives. */
  access?: FolderGeneralAccess;
  role?: ShareRole;
}

/** `POST folders.share.settings`. */
export interface FolderShareSettingsRequest {
  id: string;
  site: string;
  /** Updates by themselves (every artifact of it, and its tree). */
  auto?: boolean;
  /** `snapshot`: every artifact's copy button. */
  allow_copy?: boolean;
  /** `live`, where the site lets this computer: the folder's general access, links and members there. */
  sharing?: Omit<FolderShareRequest, 'id'>;
}

/**
 * `POST folders.share.stop`. A snapshot share: the folder's link answers 404 from then on, and its artifacts with no
 * link of their own are taken off. A live site: the folder there goes back to being its owner's alone (no members, no
 * links) and stops following the folder here; it and its artifacts stay in the person's library there.
 */
export interface FolderShareStopRequest {
  id: string;
  site: string;
}

/**
 * `POST folders.share.exclude`: artifacts or subfolders of the folder's tree ({@link folderSubtreeHas}) that stay in
 * it here and are left out of its share on `site` (`exclude`), or go with it again (`include`). An id that is in
 * neither the tree nor the list is refused (`not_found`). What it changes goes up with the next send.
 */
export interface FolderShareExcludeRequest {
  id: string;
  site: string;
  exclude?: string[];
  include?: string[];
}

/** One artifact a send of a folder could not upload, publish or update ({@link FolderShareProgress.failures}). */
export interface FolderShareFailure {
  artifact: string;
  /** Its title here, when it is still here. */
  title?: string;
  code?: FolderLeftOutCode;
  /** One English sentence. */
  message: string;
}

/** Where sharing or updating a folder stands (its artifacts go one after another, then the tree). */
export interface FolderShareProgress {
  phase: 'uploading' | 'listing' | 'done' | 'failed';
  artifacts_done: number;
  artifacts_total: number;
  /** The artifact being uploaded or published now. */
  current: string | null;
  /** The first failure (an artifact's, or the tree's when it could not be sent), one English sentence. */
  error: string | null;
  /** {@link error}'s code (`OpenArtifactsErrorCode`). */
  code: string | null;
  /** Every artifact that did not go, in order; empty when none. */
  failures: FolderShareFailure[];
  at: string;
}

/**
 * `folders/progress` on the Library event stream (`LibraryEvent`), for the daemon's own pages: a send of a folder to
 * a site moved on (at most once per artifact and phase); the same {@link FolderShareProgress} as
 * `folders.share.status` answers. A change of the folder or its shares comes as `folders/changed`.
 */
export interface FolderProgressEvent {
  type: 'folders/progress';
  id: string;
  site: string;
  progress: FolderShareProgress;
}

/** `GET folders.share.status?id=[&fresh=1]` and the answer of every route that shares a folder. */
export interface FolderShareStatus {
  folder: FolderView;
  /** By site: a send under way or just ended. */
  progress: Record<string, FolderShareProgress>;
  /**
   * By live site it is shared on: where its access is changed (`here`: from this computer, through
   * `folders.share.settings` with `sharing`; `reconnect`: once the person connects this computer again and allows it;
   * `site`: only on the site), and with `here` its sharing as the site says it (`link.folder.share`).
   */
  live?: Record<string, { manage: 'here' | 'reconnect' | 'site'; sharing?: FolderShareView }>;
}
