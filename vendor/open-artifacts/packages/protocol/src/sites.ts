/**
 * Sites: the places an artifact can be shared to, what each one offers, and an artifact's share on each of them.
 *
 * Sharing is one model: an artifact is shared **to a site**, **in a way its content is kept in step**
 * ({@link SyncMode}), **with some access** (`GeneralAccess`, `ShareRole`, people).
 *
 * - A **site** is this computer on its network ({@link LOCAL_SITE}), the built-in site ({@link OFFICIAL_SITE}), or one
 *   the person added by its address.
 * - `snapshot`: the folder here is the original; the person sends a revision and people see that revision (the share
 *   service's protocol, `share.ts`). `live`: the site's copy is the original, people comment on it and edit it together,
 *   and the folder here is a working copy (the Link protocol, `link.ts`). This computer's own site is `live`: it serves
 *   the original.
 * - A site says what it offers in its **discovery document** ({@link SiteDiscovery}, at {@link SITE_DISCOVERY_PATH}),
 *   and may say more for the signed-in account ({@link SiteAccountCaps}, in `GET /api/v1/me` and `link.hello`). The
 *   Share panel draws what the site offers and nothing else, so a site that starts offering something needs no new
 *   client.
 *
 * This file holds the discovery document and its checks, what a client keeps of a site ({@link SiteView}), an
 * artifact's share on a site ({@link ShareTarget}), the settings' reading of the older keys ({@link sharingOf}), and
 * the shapes of the daemon's routes ({@link SITES_ROUTES}, {@link SHARES_ROUTES}).
 */

import { isLoopbackHostName } from './network.ts';
import type { OpenArtifactsSettings } from './settings.ts';
import { DEFAULT_SHARE_ENDPOINT } from './share.ts';
import type { WebShareEnded, WebShareFacts, WebShareStatusView, WebShareVisibility } from './share.ts';
import type { GeneralAccess, ShareRequest, ShareRole, ShareView } from './type-server.ts';

// ---- names --------------------------------------------------------------------------------------------------------

/** This computer, for the people on its network. Always there; has no address and no account. */
export const LOCAL_SITE = 'local';

/** The built-in site. It can be turned off (`sharing.sites.official.enabled: false`), never removed. */
export const OFFICIAL_SITE = 'official';

/** The built-in site's address. */
export const OFFICIAL_SITE_URL = DEFAULT_SHARE_ENDPOINT;

/** A site's name as the person gives it: what the CLI and the settings call it. `local` and `official` are taken. */
export const SITE_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

/** The names no added site can have. */
export const RESERVED_SITE_NAMES: readonly string[] = [LOCAL_SITE, OFFICIAL_SITE];

/** How a site keeps a shared artifact in step with the folder here. */
export type SyncMode = 'snapshot' | 'live';

export const SYNC_MODES: readonly SyncMode[] = ['snapshot', 'live'];

/** The roles a link can give, widest first: the order the Share panel lists them in. */
export const SHARE_ROLES_WIDEST_FIRST: readonly ShareRole[] = ['editor', 'commenter', 'viewer'];

const GENERAL_ACCESSES: readonly GeneralAccess[] = ['restricted', 'link', 'public'];
const SHARE_ROLES: readonly ShareRole[] = ['viewer', 'commenter', 'editor'];

/** Who an artifact can be shared with by naming them. */
export type SitePeopleKind = 'email' | 'domain' | 'group';

const PEOPLE_KINDS: readonly SitePeopleKind[] = ['email', 'domain', 'group'];

// ---- what a site offers -------------------------------------------------------------------------------------------

/** What a site offers for one {@link SyncMode}. */
export interface SyncCaps {
  /** The general-access levels an artifact can have. */
  access: GeneralAccess[];
  /** The roles a link (or a named person) can have. */
  roles: ShareRole[];
  /** The kinds of people an artifact can be shared with by name; absent or empty: none. */
  people?: SitePeopleKind[];
  /** `snapshot`: the owner can let people make a copy. */
  copy?: boolean;
  /**
   * `live`: `false` when a link works only for people signed in to the site: nobody joins by giving a name. Absent:
   * a link also lets a guest in.
   */
  guests?: boolean;
  /**
   * A library folder can be shared there this way, as one link that opens its whole tree (`folder-shares.ts`). Absent:
   * it cannot. A document may say `true` for `{}`.
   */
  folders?: SyncFolderCaps;
}

/** How a site takes shared library folders one way ({@link SyncCaps.folders}). */
export interface SyncFolderCaps {
  /** The most folders one account may have shared there at once. Absent: the site names no limit. */
  max?: number;
  /**
   * `true`: a folder's link opens only for people signed in to the site. Absent: anyone with the link (`snapshot`), or
   * as the site's `guests` says (`live`).
   */
  sign_in?: boolean;
}

/** Options a site names without offering them: not built yet ({@link SiteCaps.upcoming}) or not on this account ({@link SiteCaps.upgrade}). */
export interface SiteLock {
  roles?: ShareRole[];
  access?: GeneralAccess[];
  /** Sharing with named people. */
  people?: boolean;
  /** `live` sharing as a whole. */
  live?: boolean;
}

/** What a site offers, as a client uses it. */
export interface SiteCaps {
  snapshot?: SyncCaps;
  live?: SyncCaps;
  /** What the site says it will offer: shown as "coming soon" rather than "this site does not offer it". */
  upcoming?: SiteLock;
  /**
   * What this account would have after an upgrade, and the page to do it on (the site's own origin, opened in the
   * browser). The client shows no price and takes no payment.
   */
  upgrade?: SiteLock & { url: string };
}

/**
 * The discovery document, `GET <site>/.well-known/open-artifacts`: public, no cookie, readable from any origin, at
 * most {@link SITE_DISCOVERY_MAX_BYTES}. A client does not follow a redirect from it.
 */
export interface SiteDiscovery {
  open_artifacts: typeof SITE_DISCOVERY_VERSION;
  site: {
    /** What the person sees in the list of sites and on the Share panel's card (at most 80 characters). */
    name: string;
    /** A picture for it (`https`). */
    icon?: string;
    /** Where the person manages what they shared there (the site's own origin). */
    account_url?: string;
    terms_url?: string;
    privacy_url?: string;
  };
  /** Snapshots over the share protocol: its version and API base (the site's own origin, or a subdomain of its host). Absent or `null`: none. */
  snapshot?: (SyncCaps & { protocol: number; api: string }) | null;
  /** Live artifacts over the Link protocol: its version and API prefix (the site's own origin, or a subdomain of its host). Absent or `null`: none. */
  live?: (SyncCaps & { protocol: number; api: string }) | null;
  upcoming?: SiteLock;
  /** One device approval that signs a computer in for both protocols (a site that offers both). */
  auth?: { device: string };
}

/**
 * What a site says for the signed-in account, as `capabilities` in `GET /api/v1/me` (snapshot) and `link.hello`
 * (live). A key that is there replaces the discovery document's (`null`: this account does not have it); a key that is
 * absent leaves it.
 *
 * `live` may also name the Link protocol's version and API prefix (`protocol`, `api`), as the discovery document's
 * `live` does, by the same rule (the site's own origin or a subdomain of its host): a site that offers live artifacts to
 * some accounts only keeps `live` out of its public document and says where they are here
 * ({@link accountLiveApi}). A discovery document's own `live.api` wins over it.
 */
export interface SiteAccountCaps {
  snapshot?: SyncCaps | null;
  live?: (SyncCaps & { protocol?: number; api?: string }) | null;
  upgrade?: SiteLock & { url: string };
}

export const SITE_DISCOVERY_PATH = '/.well-known/open-artifacts';
export const SITE_DISCOVERY_VERSION = 1;
export const SITE_DISCOVERY_MAX_BYTES = 64 * 1024;

/** What a server that answers the share protocol's `GET /api/v1/meta` and has no discovery document offers. */
export const FALLBACK_SNAPSHOT_CAPS: SyncCaps = { access: ['link'], roles: ['viewer'], copy: true };

/** What a server that answers `/__open-artifacts/health` as a site and has no discovery document offers. */
export const FALLBACK_LIVE_CAPS: SyncCaps = {
  access: ['restricted', 'link', 'public'],
  roles: ['viewer', 'commenter', 'editor'],
  people: ['email', 'domain', 'group'],
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function pick<T extends string>(value: unknown, known: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  return known.filter((item) => value.includes(item));
}

/**
 * The origin of a site's address, or `null` when it is not one a client talks to: `https`, or plain `http` for this
 * computer only (a site run here while developing). Wider plain `http` (a private network) is the daemon's own check
 * when a site is added, with the person's word.
 */
export function siteOrigin(address: unknown): string | null {
  if (typeof address !== 'string' || !address.trim()) return null;
  try {
    const url = new URL(address.trim());
    if (url.username || url.password) return null;
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && isLoopbackHostName(url.hostname)) return url.origin;
    return null;
  } catch {
    return null;
  }
}

/**
 * `address` when it is the site's own: an `https` address (or `http` on this computer) on `origin` itself, or an
 * `https` address on a subdomain of an `https` site's host (a site that keeps its live artifacts on
 * `app.example.com` and says so at `example.com`). A site run on this computer while it is developed (plain `http`
 * on a loopback name) may also name another port of the same name, as it runs its two apps on two ports; it has no
 * subdomains. Else `null`.
 */
function onOrigin(address: unknown, origin: string): string | null {
  const found = siteOrigin(address);
  if (!found) return null;
  if (found === origin) return String(address).trim();
  const site = new URL(origin);
  const other = new URL(found);
  const own = site.protocol === 'https:' && other.protocol === 'https:' && other.hostname.endsWith(`.${site.hostname}`);
  // On this computer, while developing: another port of the same loopback host, or a subdomain of it (`app.localhost`
  // beside `localhost`, as `app.example.com` beside `example.com`).
  const samePlace =
    site.protocol === 'http:' &&
    other.protocol === 'http:' &&
    isLoopbackHostName(site.hostname) &&
    isLoopbackHostName(other.hostname) &&
    (other.hostname === site.hostname || other.hostname.endsWith(`.${site.hostname}`));
  return own || samePlace ? String(address).trim() : null;
}

/** `address` when it is an `https` address anywhere (or `http` on this computer), else `null`. */
function anyOrigin(address: unknown): string | null {
  return siteOrigin(address) ? String(address).trim() : null;
}

function readFolderCaps(value: unknown): SyncFolderCaps | undefined {
  if (value === true) return {};
  if (!isRecord(value)) return undefined;
  const max = value.max;
  return {
    ...(typeof max === 'number' && Number.isInteger(max) && max > 0 ? { max } : {}),
    ...(value.sign_in === true ? { sign_in: true } : {}),
  };
}

function readSyncCaps(value: unknown): SyncCaps | null {
  if (!isRecord(value)) return null;
  const access = pick(value.access, GENERAL_ACCESSES);
  const roles = pick(value.roles, SHARE_ROLES);
  if (!access.length || !roles.length) return null;
  const people = pick(value.people, PEOPLE_KINDS);
  const folders = readFolderCaps(value.folders);
  return {
    access,
    roles,
    ...(people.length ? { people } : {}),
    ...(value.copy === true ? { copy: true } : {}),
    ...(value.guests === false ? { guests: false } : {}),
    ...(folders ? { folders } : {}),
  };
}

function readLock(value: unknown): SiteLock | undefined {
  if (!isRecord(value)) return undefined;
  const roles = pick(value.roles, SHARE_ROLES);
  const access = pick(value.access, GENERAL_ACCESSES);
  const lock: SiteLock = {
    ...(roles.length ? { roles } : {}),
    ...(access.length ? { access } : {}),
    ...(value.people === true ? { people: true } : {}),
    ...(value.live === true ? { live: true } : {}),
  };
  return Object.keys(lock).length ? lock : undefined;
}

function readUpgrade(value: unknown, origin: string): SiteCaps['upgrade'] {
  if (!isRecord(value)) return undefined;
  const url = onOrigin(value.url, origin);
  const lock = readLock(value);
  return url && lock ? { ...lock, url } : undefined;
}

/**
 * Reads a discovery document fetched from `siteUrl`: every address is checked (`https`, or `http` on this computer;
 * the APIs, the account page and the device approval on the site's own origin or a subdomain of its host), unknown
 * values are dropped, and a
 * document that offers nothing is a problem. The result is safe to keep and to draw.
 */
export function readSiteDiscovery(value: unknown, siteUrl: string): { discovery: SiteDiscovery } | { problem: string } {
  const origin = siteOrigin(siteUrl);
  if (!origin) return { problem: 'the site address is not https' };
  if (!isRecord(value)) return { problem: 'the discovery document is not an object' };
  if (value.open_artifacts !== SITE_DISCOVERY_VERSION) return { problem: `the discovery document is not version ${SITE_DISCOVERY_VERSION}` };
  const site = isRecord(value.site) ? value.site : {};
  const name = typeof site.name === 'string' ? site.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) : '';
  const line = (mode: SyncMode): SiteDiscovery['snapshot'] => {
    const raw = value[mode];
    const caps = readSyncCaps(raw);
    if (!caps || !isRecord(raw)) return null;
    const api = onOrigin(raw.api, origin);
    const protocol = Number(raw.protocol);
    if (!api || !Number.isInteger(protocol) || protocol < 1) return null;
    return { ...caps, protocol, api };
  };
  const snapshot = line('snapshot');
  const live = line('live');
  if (!snapshot && !live) return { problem: 'the site offers neither snapshots nor live artifacts' };
  const icon = anyOrigin(site.icon);
  const account = onOrigin(site.account_url, origin);
  const terms = anyOrigin(site.terms_url);
  const privacy = anyOrigin(site.privacy_url);
  const upcoming = readLock(value.upcoming);
  const device = isRecord(value.auth) ? onOrigin(value.auth.device, origin) : null;
  return {
    discovery: {
      open_artifacts: SITE_DISCOVERY_VERSION,
      site: {
        name: name || new URL(origin).host,
        ...(icon ? { icon } : {}),
        ...(account ? { account_url: account } : {}),
        ...(terms ? { terms_url: terms } : {}),
        ...(privacy ? { privacy_url: privacy } : {}),
      },
      ...(snapshot ? { snapshot } : {}),
      ...(live ? { live } : {}),
      ...(upcoming ? { upcoming } : {}),
      ...(device ? { auth: { device } } : {}),
    },
  };
}

/**
 * The discovery document a server answers with, made from its own configuration: the same checks as
 * {@link readSiteDiscovery}, so a server cannot publish a document a client would refuse. Throws when it offers
 * nothing or an address is not on `origin`.
 */
export function buildSiteDiscovery(origin: string, input: Omit<SiteDiscovery, 'open_artifacts'>): SiteDiscovery {
  const read = readSiteDiscovery({ ...input, open_artifacts: SITE_DISCOVERY_VERSION }, origin);
  if ('problem' in read) throw new Error(`site discovery: ${read.problem}`);
  for (const mode of SYNC_MODES) {
    if (input[mode] && !read.discovery[mode]) throw new Error(`site discovery: ${mode} is not valid (its api must be on ${origin} or a subdomain of its host, with access and roles)`);
  }
  return read.discovery;
}

/** What a client draws from a discovery document. */
export function siteCapsOf(discovery: SiteDiscovery): SiteCaps {
  const caps = (line: SiteDiscovery['snapshot']): SyncCaps | undefined => {
    if (!line) return undefined;
    const { protocol: _protocol, api: _api, ...rest } = line;
    return rest;
  };
  const snapshot = caps(discovery.snapshot);
  const live = caps(discovery.live);
  return { ...(snapshot ? { snapshot } : {}), ...(live ? { live } : {}), ...(discovery.upcoming ? { upcoming: discovery.upcoming } : {}) };
}

/** A site's {@link SiteCaps} for the signed-in account: what `capabilities` says replaces what the site said. */
export function withAccountCaps(caps: SiteCaps, account: unknown, siteUrl: string): SiteCaps {
  const origin = siteOrigin(siteUrl);
  if (!isRecord(account) || !origin) return caps;
  const next: SiteCaps = { ...caps };
  for (const mode of SYNC_MODES) {
    if (!(mode in account)) continue;
    const read = readSyncCaps(account[mode]);
    if (read) next[mode] = read;
    else delete next[mode];
  }
  const upgrade = readUpgrade(account.upgrade, origin);
  if (upgrade) next.upgrade = upgrade;
  return next;
}

/**
 * The request header in which a client names the optional parts of the protocols it understands, as a comma-separated
 * list of tokens. A server ignores tokens it does not know. It states what the client can read, nothing more: it
 * authorizes nothing, and a server still decides from the signed-in account what that account has.
 */
export const CLIENT_FEATURES_HEADER = 'X-Open-Artifacts-Features';

/**
 * The token of {@link CLIENT_FEATURES_HEADER} that says the client reads the Link address in an account's
 * `capabilities.live` ({@link accountLiveApi}). A client sends it with `GET /api/v1/me`. A site that offers live
 * artifacts to some accounts only, and keeps `live` out of its discovery document, puts `live` in an account's
 * capabilities only when the request names it: an older client, which would take `live` from there and look for Link at
 * the site's own address, is answered as for an account without live artifacts.
 */
export const ACCOUNT_LIVE_FEATURE = 'account-live';

/**
 * Where the signed-in account's live artifacts are, as its `capabilities` say ({@link SiteAccountCaps.live}): the
 * Link protocol's version and API prefix, checked as a discovery document's are (the API on the site's own origin or
 * a subdomain of its host; `https`, or `http` on this computer). `null` when the account has no live artifacts, or
 * says nothing of where they are, or names an address that fails the rule (the rest of its capabilities still count).
 */
export function accountLiveApi(account: unknown, siteUrl: string): { protocol: number; api: string } | null {
  const origin = siteOrigin(siteUrl);
  if (!origin || !isRecord(account) || !isRecord(account.live) || !readSyncCaps(account.live)) return null;
  const api = onOrigin(account.live.api, origin);
  const protocol = Number(account.live.protocol);
  return api && Number.isInteger(protocol) && protocol >= 1 ? { protocol, api } : null;
}

/** Whether an option is there, and why not when it is not. */
export type OptionStanding =
  /** The site offers it. */
  | 'available'
  /** The site says it will: "coming soon". */
  | 'upcoming'
  /** This account would have it after an upgrade ({@link SiteCaps.upgrade}'s `url`): "paid feature". */
  | 'upgrade'
  /** The site offers it for the other {@link SyncMode} only. */
  | 'other_sync'
  /** The site does not offer it. */
  | 'unavailable';

function lockedStanding(caps: SiteCaps, has: (lock: SiteLock) => boolean): OptionStanding {
  if (caps.upgrade && has(caps.upgrade)) return 'upgrade';
  if (caps.upcoming && has(caps.upcoming)) return 'upcoming';
  return 'unavailable';
}

/** Whether a link on this site can give `role` when the artifact is shared as `sync`. */
export function roleStanding(caps: SiteCaps, sync: SyncMode, role: ShareRole): OptionStanding {
  if (caps[sync]?.roles.includes(role)) return 'available';
  const other: SyncMode = sync === 'snapshot' ? 'live' : 'snapshot';
  if (caps[other]?.roles.includes(role)) return 'other_sync';
  return lockedStanding(caps, (lock) => Boolean(lock.roles?.includes(role)) || (lock.live === true && role !== 'viewer'));
}

/** Whether an artifact shared as `sync` on this site can have `access`. */
export function accessStanding(caps: SiteCaps, sync: SyncMode, access: GeneralAccess): OptionStanding {
  if (caps[sync]?.access.includes(access)) return 'available';
  const other: SyncMode = sync === 'snapshot' ? 'live' : 'snapshot';
  if (caps[other]?.access.includes(access)) return 'other_sync';
  return lockedStanding(caps, (lock) => Boolean(lock.access?.includes(access)));
}

/** Whether this site shares as `sync` at all. */
export function syncStanding(caps: SiteCaps, sync: SyncMode): OptionStanding {
  if (caps[sync]) return 'available';
  return lockedStanding(caps, (lock) => sync === 'live' && lock.live === true);
}

/** The {@link SyncMode}s a site shares as, the one a first share uses first: `live` when it has it, as publishing was. */
export function syncModesOf(caps: SiteCaps): SyncMode[] {
  return [...(caps.live ? (['live'] as const) : []), ...(caps.snapshot ? (['snapshot'] as const) : [])];
}

/** The {@link SyncMode}s a site takes a library folder as ({@link SyncCaps.folders}), `live` first as {@link syncModesOf}. */
export function folderSyncModesOf(caps: SiteCaps): SyncMode[] {
  return syncModesOf(caps).filter((mode) => caps[mode]?.folders);
}

// ---- the settings -------------------------------------------------------------------------------------------------

/** `settings.sharing`: where artifacts are shared to. Read from the person's settings file only, never a project's. */
export interface SharingSettings {
  /**
   * `false`: this computer shares nothing to the web (snapshots and live sites refuse, automatic updates and automatic
   * sharing stop; a share made before can still be stopped). Sharing on its own network is not affected. On when unset.
   * Was `share.enabled`.
   */
  enabled?: boolean;
  /**
   * The site used when none is named (the Share panel opens its card, `open-artifacts share <id>`, automatic sharing):
   * a name in {@link sites}, or {@link OFFICIAL_SITE}. Unset: the official site while it is on, else the only added
   * site. Was `cloud.default`. An empty string is "none chosen": no site is the default (a share names its site), and
   * the older key is not read for it. It is what the daemon writes when the person chooses None (`sites.default` with
   * `null`); removing or turning off the default site removes the key instead, so the fallback above applies.
   */
  defaultSite?: string;
  /**
   * `manual` (the default): only what the person shares is shared. `auto`: every artifact created from then on is
   * shared to the default site by itself, when that site shares `live`. Was `cloud.publish`.
   */
  autoShare?: 'manual' | 'auto';
  /** The sites, by name. {@link OFFICIAL_SITE} is there without being listed. */
  sites?: Record<string, SiteSettings>;
}

/** One site in {@link SharingSettings.sites}. */
export interface SiteSettings {
  /**
   * The site's address. Not written for {@link OFFICIAL_SITE}. For a site this computer is connected to through Link,
   * written only when the site's own address is not its Link endpoint (`remotes.json` has that): a site whose live
   * artifacts are on a subdomain (its discovery document's `live.api`).
   */
  url?: string;
  /**
   * `false`: the site is turned off. The Share panel has no card for it, nothing new is shared to it, the CLI refuses
   * it; what was shared there before stays shared and can be stopped. On when unset.
   */
  enabled?: boolean;
  /** The agent's `Artifact {action: "share", cloud: "<name>"}` may share an artifact there. Was `remotes.<name>.agentMayPublish`. */
  agentMayPublish?: boolean;
  /**
   * When the person added it (ISO), for the fixed order of the sites. Written for a site added by its address alone; a
   * site this computer is connected to through Link has it in `remotes.json`.
   */
  addedAt?: string;
}

/** {@link SharingSettings} with the older keys read into it: what the daemon, the CLI and the settings page act on. */
export interface ResolvedSharing {
  enabled: boolean;
  /** As set; `null` when unset (the daemon then picks: the official site while it is on, else the only added site). */
  defaultSite: string | null;
  autoShare: 'manual' | 'auto';
  /** By name; {@link OFFICIAL_SITE} always there. */
  sites: Record<string, SiteSettings>;
}

/**
 * The sharing settings, with the keys they replaced read where the new ones are unset: `share.enabled`,
 * `share.endpoint` (another address than the official one becomes a site named after its host, and the default),
 * `cloud.default`, `cloud.publish`, `remotes.<name>.agentMayPublish`. The new keys win. Nothing is written here: the
 * daemon writes the new keys when a person changes one.
 */
export function sharingOf(settings: Pick<OpenArtifactsSettings, 'share' | 'cloud' | 'remotes' | 'sharing'>): ResolvedSharing {
  const sharing = settings.sharing ?? {};
  const sites: Record<string, SiteSettings> = { [OFFICIAL_SITE]: {} };
  for (const [name, remote] of Object.entries(settings.remotes ?? {})) {
    if (RESERVED_SITE_NAMES.includes(name) || !SITE_NAME.test(name)) continue;
    sites[name] = remote?.agentMayPublish === true ? { agentMayPublish: true } : {};
  }
  let legacyDefault: string | null = settings.cloud?.default ?? null;
  const endpoint = siteOrigin(settings.share?.endpoint);
  if (endpoint && endpoint !== siteOrigin(OFFICIAL_SITE_URL)) {
    const name = siteNameFor(endpoint, Object.keys(sites));
    sites[name] = { ...sites[name], url: endpoint };
    legacyDefault ??= name;
  }
  for (const [name, site] of Object.entries(sharing.sites ?? {})) {
    if (name === LOCAL_SITE || !SITE_NAME.test(name) || typeof site !== 'object' || site === null) continue;
    const url = name === OFFICIAL_SITE ? null : siteOrigin(site.url);
    sites[name] = {
      ...sites[name],
      ...(url ? { url } : {}),
      ...(typeof site.enabled === 'boolean' ? { enabled: site.enabled } : {}),
      ...(typeof site.agentMayPublish === 'boolean' ? { agentMayPublish: site.agentMayPublish } : {}),
      ...(typeof site.addedAt === 'string' && site.addedAt ? { addedAt: site.addedAt } : {}),
    };
  }
  const autoShare = sharing.autoShare ?? settings.cloud?.publish;
  return {
    enabled: (sharing.enabled ?? settings.share?.enabled) !== false,
    // An empty `defaultSite` is the person's "none chosen": it stays unset, and the older keys are not read for it.
    defaultSite: typeof sharing.defaultSite === 'string' ? sharing.defaultSite || null : legacyDefault,
    autoShare: autoShare === 'auto' ? 'auto' : 'manual',
    sites,
  };
}

/** A site's own name as a site name's start: lower case, one `-` between words, at most 24 characters. */
const nameSlugOf = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 24).replace(/-+$/, '');

/**
 * A name for a site at `address` that none of `taken` has: from the site's own name (`siteName`, its discovery
 * document's: "Open Artifacts" is `open-artifacts`) when that has letters or digits of its own, else its host's first
 * label; then with a number.
 */
export function siteNameFor(address: string, taken: readonly string[], siteName?: string | null): string {
  let base = 'site';
  const own = typeof siteName === 'string' ? nameSlugOf(siteName) : '';
  if (own.length >= 2) base = own;
  else {
    try {
      const host = new URL(address).hostname;
      const label = (host.split('.').find((part) => part && part !== 'www') ?? host).toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 24);
      if (label) base = label;
    } catch {
      // Not an address: the fallback name.
    }
  }
  const used = new Set([...taken, ...RESERVED_SITE_NAMES].map((name) => name.toLowerCase()));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

// ---- what a client keeps of a site --------------------------------------------------------------------------------

/**
 * A site as the settings page, the Share panel and the CLI see it. The fixed order everywhere: {@link LOCAL_SITE},
 * {@link OFFICIAL_SITE}, then the added sites in the order they were added.
 */
export interface SiteView {
  /** {@link LOCAL_SITE}, {@link OFFICIAL_SITE} or the name the person gave it. */
  id: string;
  /** What to call it: the site's own name from its discovery document, else its host; "This network" is the client's word for `local`. */
  name: string;
  /** Its address (an origin); `null` for `local`. */
  url: string | null;
  /** A picture the site names for itself. */
  icon?: string;
  /** `local` and `official`: cannot be removed. */
  builtin: boolean;
  /** The site used when none is named. */
  isDefault: boolean;
  /** `false`: turned off in the settings (no card on the Share panel). `local` is always on. */
  enabled: boolean;
  /** Who this computer is signed in as there, per protocol; `null`: not signed in (or `local`). */
  account: { name: string; email?: string } | null;
  /**
   * - `ready`: can be shared to now (`local`: always).
   * - `signed_out`: the person signs this computer in first.
   * - `offline`: it could not be reached; what it offers is as last known.
   * - `unsupported`: it answers, but offers nothing this client can use.
   */
  state: 'ready' | 'signed_out' | 'offline' | 'unsupported';
  /** What it offers this account, as last known. */
  caps: SiteCaps;
  /** Which {@link SyncMode}s this computer is signed in for (a site with both may need each). */
  signedIn: SyncMode[];
  /**
   * Who this computer is signed in as for each {@link SyncMode} it is signed in for (`account` is the first of them).
   * A site with both may have two sign-ins: snapshots at its own address, live artifacts at its Link endpoint.
   */
  accounts?: Partial<Record<SyncMode, { name: string; email?: string }>>;
  /**
   * The Link endpoint (an origin), when it is not {@link url}: a site whose live artifacts are on a subdomain of its
   * host (its discovery document's `live.api`). The live sign-in's approval page is there.
   */
  liveUrl?: string;
  account_url?: string;
  terms_url?: string;
  privacy_url?: string;
  /** Reached over plain http beyond this computer: not encrypted. */
  insecure?: boolean;
  /** Added by an install-time preset. */
  preset?: boolean;
  /** The agent may share to it (`sharing.sites.<name>.agentMayPublish`). */
  agentMayPublish?: boolean;
  /** Artifacts published from this computer, including private synced copies. On this network, artifacts with an active link. */
  shared: number;
  /** A device approval waiting for the person. */
  signIn?: { sync: SyncMode; user_code: string; verification_uri: string; verification_uri_complete: string; expires_at: string };
  /** Why it is `offline` or `unsupported`, in one English sentence. */
  problem?: string;
  /**
   * Connected through Link before the site let a computer change sharing (its `link.hello` offers `features.share`,
   * this computer's token has no `share` scope): signing in again (`sites.signin`) asks the person for it. As last
   * read from the site.
   */
  reconnect?: true;
}

/** `GET sites`. */
export interface SitesView {
  /** `sharing.enabled`. */
  enabled: boolean;
  /** Every site, turned off ones too, in the fixed order. */
  sites: SiteView[];
  /** The default site's id, or `null` when there is none to use. */
  defaultSite: string | null;
  autoShare: 'manual' | 'auto';
  /** Why a preset site could not be set up, when one could not. */
  presetProblem?: string;
}

/** `POST sites.probe`: what a site at an address offers, before the person adds it. */
export interface SiteProbe {
  /** The site's origin. */
  url: string;
  name: string;
  icon?: string;
  caps: SiteCaps;
  /** How it was found out: its discovery document, or by asking each protocol's own endpoint (an older server). */
  source: 'discovery' | 'probe';
  terms_url?: string;
  privacy_url?: string;
  /** A name for it that no site of this computer has. */
  suggestedName: string;
  /** This computer already has it, under this name. */
  known?: string;
  insecure?: boolean;
}

/** A device approval under way for a site (no device code: that stays in the daemon). */
export interface SiteSignInStart {
  site: string;
  url: string;
  /** The protocol the approval is for. */
  sync: SyncMode;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  /** The approval page was opened in this computer's browser. */
  opened: boolean;
  /**
   * Signing in again to a site this computer is connected to already, and why it helps: `share`, the site lets a
   * computer change who may open the person's artifacts there, and this computer's connection does not have that yet.
   */
  reconnect?: 'share';
}

/** `POST sites.add.wait`. A refusal or a code that ran out is thrown. */
export type SiteSignInResult = { status: 'done'; site: SiteView } | { status: 'pending' };

/** `POST sites.settings`. With `site`: that site's switches. Without: the settings of sharing as a whole. */
export interface SiteSettingsRequest {
  site?: string;
  /** With `site`: turn the site on or off. Without: `sharing.enabled`. */
  enabled?: boolean;
  /** With `site` and `enabled: false`: also stop every share of this computer there. */
  stopShares?: boolean;
  /** With `site`. */
  agentMayPublish?: boolean;
  /** Without `site`. */
  autoShare?: 'manual' | 'auto';
}

/**
 * The daemon's routes for sites, after `/api/open-artifacts.`. Each one is for this computer's person: from the
 * command line (the daemon token) or the daemon's own Shell and home page, never from an artifact's page or another
 * origin, and every one that changes something is refused to a caller that says it runs inside an agent's session.
 */
export const SITES_ROUTES = {
  /** `GET [?fresh=1]` → {@link SitesView}; `fresh=1` reads each site's discovery document again. */
  list: 'sites',
  /** `POST { url, insecureHttp? }` → {@link SiteProbe}. */
  probe: 'sites.probe',
  /** `POST { url, name?, browse?, insecureHttp? }` → {@link SiteSignInStart}: adds the site and starts signing in. */
  add: 'sites.add',
  /** `POST { site, ms? }` → {@link SiteSignInResult}. */
  addWait: 'sites.add.wait',
  /** `POST { site }` → `{ cancelled }`: stops waiting; a site added just now and never signed in is taken off again. */
  addCancel: 'sites.add.cancel',
  /** `POST { site, sync?, browse? }` → {@link SiteSignInStart}: signs in to a site already there (wait and cancel as for `sites.add`). */
  signIn: 'sites.signin',
  /** `POST { site }` → {@link SitesView}: forgets this computer's sign-in there; the site stays in the list. */
  signOut: 'sites.signout',
  /**
   * `POST { site, force? }` → {@link SitesView} `& { unlinked: string[], autoShareOff?: true }`: takes an added site
   * off the list. `autoShareOff`: automatic sharing went to it as the default site, and nothing is left to take it, so
   * it was turned off.
   */
  remove: 'sites.remove',
  /** `POST { site: string | null }` → {@link SitesView}. `null` (or `""`): no default site (written as `""`). */
  setDefault: 'sites.default',
  /** `POST` {@link SiteSettingsRequest} → {@link SitesView}. */
  settings: 'sites.settings',
} as const;

/** The refusal when a site is turned off in the settings. */
export const SITE_DISABLED = 'site_disabled';

/** The refusal when no site has the name. */
export const SITE_UNKNOWN = 'site_unknown';

// ---- an artifact's share on a site --------------------------------------------------------------------------------

/** An artifact's share on one site: one card of the Share panel. */
export interface ShareTarget {
  site: string;
  sync: SyncMode;
  /** A snapshot link, or a live viewer invitation when available, else the site address (`null` on this network). */
  url: string | null;
  /** Access beyond the owner, independent of syncing. `null`: unconfirmed. Older daemons omit it. */
  shared?: boolean | null;
  access: GeneralAccess;
  /** `link` access: the widest role a link gives. */
  role?: ShareRole;
  /** One link per role, where the site has them. */
  links?: Partial<Record<ShareRole, { on: boolean; url?: string }>>;
  /** How many people and guests it is shared with by name or joined through a link. */
  people?: number;
  /** `snapshot`: when the revision people see was sent. */
  updated_at?: string;
  /** `snapshot`: the folder changed since. */
  behind?: boolean;
  /** `snapshot`: updated by itself. */
  auto?: boolean;
  /** `snapshot`: people may make a copy. */
  allow_copy?: boolean;
  /**
   * `snapshot` of an artifact made with a template: whether the share names the template (`ArtifactWebShare.template`).
   * Absent for one made with none.
   */
  template?: boolean;
  /** `snapshot`: shared as a page with its type's page beside its files, flattened from this type (`ArtifactWebShare.flattened`). */
  flattened?: string;
  /** `live`: the last sync, and the files that wait. */
  synced_at?: string | null;
  pending?: number;
  /** `on`: shared. `working`: an upload or a first publish under way. `failed`: the last upload or sync failed (`error`). */
  state: 'on' | 'working' | 'failed';
  error?: { code: string; message: string };
  /** The library folders of this computer shared on this site whose share takes it (`folder-shares.ts`). */
  folders?: { id: string; name: string }[];
  /**
   * `snapshot`: `folder` when it is shared through {@link folders} (it is taken off when it leaves the last of them).
   * Absent: shared on its own. `url` is its own link either way.
   */
  visibility?: WebShareVisibility;
  /**
   * `live` on a site on the web: whether someone who is not signed in to the site can join through a link (the site's
   * `live.guests`). `false`: a link works only for people signed in to the site ("anyone signed in with the link").
   */
  guests?: boolean;
  /**
   * `live`: the artifact was a snapshot on this site and was turned into this live artifact; its snapshot link (this
   * address) now redirects to {@link url}. One card shows both.
   */
  redirectedFrom?: string;
  /**
   * `live`: the site no longer lets this account share live (its plan changed; `SiteCaps.upgrade`), so the site keeps
   * the artifact read-only. Nothing is changed by itself: the person upgrades (`url`), or turns it back into a snapshot
   * (`snapshot`: the site takes snapshots; `fix` is the command). `message` names the site by its name ({@link SiteView.name}).
   */
  locked?: { code: 'upgrade_required'; message: string; fix: string; url?: string; snapshot: boolean };
}

/** What a list shows of an artifact's share on a site (`ArtifactView.shares`). Live URLs are addresses, never invitations. */
export type ShareTargetSummary = Pick<ShareTarget, 'site' | 'sync' | 'url' | 'shared' | 'access' | 'role' | 'state' | 'visibility'>;

/** `live` on an added site: what the Link has of it. */
export interface ShareLiveDetail {
  /** The artifact's address on the site. */
  view_url: string;
  syncedAt: string | null;
  lastSyncAt: string | null;
  /** The files that wait to go up. */
  pending: string[];
  lastError: string | null;
  code: string | null;
  /** A dashboard: whether its live data goes with it (`null`: not a dashboard). */
  dataPublish: boolean | null;
  /** Automatic sharing has not got it there yet. */
  autoPending?: boolean;
}

/** One site on an artifact's Share panel: the site, the share there (or none) and what a card needs to draw it. */
export interface ShareSiteView {
  site: SiteView;
  /** The share there, or `null`. */
  target: ShareTarget | null;
  /** The ways it could be shared there now, the first one offered first; empty: it cannot (see `refusal`). */
  offers: SyncMode[];
  /** Why it cannot be shared there at all (its type has no page to share, sharing is off…), as an error code and sentence. */
  refusal?: { code: string; message: string };
  /** `local`: the type server's sharing state, as `artifact.share` answers it. */
  local?: ShareView;
  /** `snapshot`: the upload, automatic updates and how the share ended, as `webshare.status` answers it. */
  snapshot?: WebShareStatusView;
  /** `live`: the sync state. */
  live?: ShareLiveDetail;
  /**
   * `live` on an added site: where the share's access (general access, links, people) is changed. `here`: on this
   * computer, through {@link ShareSettingsRequest.sharing} (the site gave it the `share` scope; {@link sharing} is
   * the state). `reconnect`: the site can let this computer do it, once the person connects it again and approves
   * that (`sites.signin`). `site`: only on the site's own page.
   */
  manage?: 'here' | 'reconnect' | 'site';
  /** `live`, with `manage: 'here'`: the site's sharing state, as its own Share panel reads it (`link.share`). */
  sharing?: ShareView;
  /**
   * Automatic sharing (`sharing.autoShare: 'auto'`) has not got the artifact onto this site yet: `pending`, it is being
   * shared by itself (soon, or again after a failure); `failed`, the last try failed (`message`, `code`) and it is tried
   * again by itself unless the failure cannot pass by itself (`unsupported`, sharing or the site turned off). On the
   * card of the site automatic sharing goes to; absent once the artifact is shared there, or when it is not waiting.
   */
  autoShare?: { state: 'pending' | 'failed'; message?: string; code?: string };
}

/**
 * The codes of {@link SharesView.warningDetails}: `redirect_unsupported`, the site's share service is older than
 * redirecting a snapshot link to the live artifact; `redirect_failed`, it could not be told to (try again).
 */
export type ShareWarningCode = 'redirect_unsupported' | 'redirect_failed';

/**
 * The steps of turning a share into the other way ({@link ShareStartRequest.sync}). To `live`: `publish`, then
 * `redirect` (a failure there is a warning, not a refusal). To `snapshot`: `pull` (the latest from the site), `send`
 * (a new revision, or a first snapshot), `unredirect` (the snapshot link stops redirecting), `unpublish` (the live
 * artifact off the site).
 */
export type ShareConvertStep = 'publish' | 'redirect' | 'pull' | 'send' | 'unredirect' | 'unpublish';

/**
 * A refusal of `shares.start` that turns a share into the other way carries this as its `current` (the error's code
 * stays the failure's own): the step it stopped at and those done before it, in order.
 */
export interface ShareConvertFailure {
  step: ShareConvertStep;
  done: ShareConvertStep[];
}

/** `GET shares?id=` and the answer of every route that changes a share. */
export interface SharesView {
  /** The artifact. */
  id: string;
  /** `sharing.enabled`. */
  enabled: boolean;
  /** One entry per site that is on, in the fixed order (`local` first), shared there or not. */
  sites: ShareSiteView[];
  /**
   * Shares on sites that are turned off: no card, one line each ("still shared on …", copy the link, stop), so
   * nothing that is on the web disappears from view.
   */
  lingering: ShareSiteView[];
  /** A share that ended without this computer stopping it, by site. */
  ended?: Record<string, WebShareEnded>;
  /**
   * What the change that answered did not do, one English sentence each (a snapshot turned into a live artifact whose
   * share service could not be told to redirect its link: the live share stands, the snapshot link stays as it was).
   */
  warnings?: string[];
  /** {@link warnings} with a stable code each, in the same order: a client shows its own sentence for a code it knows. */
  warningDetails?: Array<{ code: ShareWarningCode; message: string }>;
}

/**
 * What the confirmation before turning a share into the other {@link SyncMode} on the same site says
 * ({@link ShareFacts.convert}). The change is made by this computer, after the person's word.
 */
export interface ShareConvertFacts {
  /** The way it is shared there now, and the way it will be. */
  from: SyncMode;
  to: SyncMode;
  /** The link people have now. */
  url: string;
  /**
   * `to: 'live'`: the site's copy becomes the original and this folder a working copy; the snapshot link redirects to
   * the live artifact. `guests: false`: people need to be signed in to the site to open it.
   * `to: 'snapshot'`: the latest is read from the site first, sent as a new revision, the link stops redirecting, and
   * the live artifact is taken off the site (its comments and the people it was shared with there go with it).
   */
  guests?: boolean;
  /** What happens, one English sentence each, in order (the command line prints them). */
  steps: string[];
}

/** `GET shares.facts?id=&site=[&sync=]`: what the confirmation before a first share says. */
export interface ShareFacts {
  id: string;
  site: string;
  sync: SyncMode;
  /** `snapshot`: what goes up and what is left out. */
  snapshot?: WebShareFacts;
  /** `live`: what the person is told before the site's copy becomes the original. */
  live?: {
    host: string;
    signedIn: boolean;
    user: { name: string; email?: string } | null;
    /** A dashboard with live queries: its data goes too only with the person's word (`data: true`). */
    asksForData: boolean;
    /** The artifact's type is not on the site yet and would be sent with it. */
    sendsType: boolean;
    /** `false`: a link works only for people signed in to the site ({@link ShareTarget.guests}). */
    guests?: boolean;
  };
  /**
   * The artifact is shared on this site the other way: starting it as {@link sync} turns that share into this one
   * (`shares.start` with `sync`), keeping one link that works.
   */
  convert?: ShareConvertFacts;
}

/** `POST shares.start`. */
export interface ShareStartRequest {
  id: string;
  /** Unset: the default site. */
  site?: string;
  /**
   * Unset: the first of the site's {@link ShareSiteView.offers}. The other way than the artifact is shared on this
   * site now turns that share into this one ({@link ShareFacts.convert} says what happens; the person confirms first):
   * `live` on a snapshot publishes it through Link and has the snapshot link redirect there; `snapshot` on a live
   * artifact reads the latest from the site, sends a new revision, ends the redirect, then takes the live artifact off.
   * A site whose plan for this account has no live artifacts answers `upgrade_required` (`current.url`). A turn that
   * fails partway answers the failure's own code with {@link ShareConvertFailure} as `current`.
   */
  sync?: SyncMode;
  /**
   * Unset: `link` (`local`, `snapshot`), the site's own default (`live`). `live` takes it (and `role`) only where
   * {@link ShareSiteView.manage} would be `here`: published first, then one change of its sharing on the site.
   */
  access?: GeneralAccess;
  /** `link` access: the widest role to turn a link on for. Unset: `viewer`. */
  role?: ShareRole;
  /** `snapshot`. */
  allow_copy?: boolean;
  /** `snapshot` of an artifact made with a template: `false` leaves the template's name out of the share. Unset: named. */
  template?: boolean;
  title?: string;
  /** `live`, a dashboard: the person's word that its live data goes too. */
  data?: boolean;
  /** `live`: send the artifact's type with it when the site does not have it. */
  withType?: boolean;
}

/** `POST shares.settings`. */
export interface ShareSettingsRequest {
  id: string;
  site: string;
  /** `snapshot`. */
  auto?: boolean;
  allow_copy?: boolean;
  /** `snapshot` of an artifact made with a template: whether the share names it, from its next revision on. */
  template?: boolean;
  title?: string;
  /** `live`, a dashboard. */
  data?: boolean;
  /** `local` (and, where the site lets this computer, `live`): general access, links, guests and members. */
  sharing?: Omit<ShareRequest, 'id'>;
}

/**
 * `POST shares.stop`. An artifact that a shared folder also takes on the site stops everywhere there: its link, and
 * its place in each such folder's share, where it is added to `excluded` so a later send does not upload it again.
 */
export interface ShareStopRequest {
  id: string;
  /** Unset: the one site on the web it is shared on. */
  site?: string;
}

/** One artifact shared somewhere, in `GET shares.list`. */
export interface ShareListed {
  /** The artifact here, or `null` for a share of the account that no artifact of this computer has. */
  artifact: string | null;
  title: string;
  type: string | null;
  target: ShareTargetSummary;
}

/**
 * The daemon's routes for an artifact's shares, after `/api/open-artifacts.`. The same callers as
 * {@link SITES_ROUTES}; starting, updating, stopping and changing a share are refused inside an agent's session.
 * `site` names a site of {@link SitesView}; a site that is turned off answers 403 {@link SITE_DISABLED} to all but
 * `shares`, `shares.stop` and `shares.refresh`, so what was shared before can always be seen and stopped.
 */
export const SHARES_ROUTES = {
  /** `GET ?id=[&fresh=1]` → {@link SharesView}. `fresh` bypasses the live site's cached sharing data. */
  get: 'shares',
  /** `GET ?id=&site=[&sync=]` → {@link ShareFacts}. */
  facts: 'shares.facts',
  /** `POST` {@link ShareStartRequest} → {@link SharesView}. */
  start: 'shares.start',
  /** `POST { id, site }` → {@link SharesView}: `snapshot`: a new revision now. `live`: sync now. */
  update: 'shares.update',
  /** `POST` {@link ShareSettingsRequest} → {@link SharesView}. */
  settings: 'shares.settings',
  /** `POST` {@link ShareStopRequest} → {@link SharesView}: stops sharing there. */
  stop: 'shares.stop',
  /** `POST { id, site }` → {@link SharesView}: reads the share from the site again. */
  refresh: 'shares.refresh',
  /** `GET [?site=]` → `{ shares: ShareListed[] }`: every artifact of this computer shared anywhere (or on one site). */
  list: 'shares.list',
} as const;
