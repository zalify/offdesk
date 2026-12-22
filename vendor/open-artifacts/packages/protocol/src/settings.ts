/**
 * `~/.agents/open-artifacts/settings.json`: settings shared by every
 * harness on this computer. Only what the person changed is saved; the
 * daemon merges the file over {@link DEFAULT_SETTINGS}.
 */

import type { SharingSettings } from './sites.ts';
import { OFFICIAL_MARKETPLACE, type MarketplaceSetting } from './marketplace.ts';

/**
 * Where the artifacts a session makes go when the call names no folder: `home`, under the person's Open Artifacts
 * folder ({@link OpenArtifactsSettings.homeWorkspace}), one folder per project; `workspace`, in the session's own
 * working folder (`<workspace>/<artifactsDir>`).
 */
export type ArtifactsLocation = 'home' | 'workspace';

/** The values of {@link ArtifactsLocation}. */
export const ARTIFACTS_LOCATIONS: readonly ArtifactsLocation[] = ['home', 'workspace'];

/**
 * A project's settings file, relative to the project's folder: the same relative path as the settings file under the
 * person's home folder, and beside the project's types (`.agents/artifact-types`).
 */
export const PROJECT_SETTINGS_FILE = '.agents/open-artifacts/settings.json';

/**
 * The settings a project may set: in its own file ({@link PROJECT_SETTINGS_FILE}, which comes from a repository
 * anyone may have written, so only keys that cannot widen what the repository does), and in the person's own
 * {@link OpenArtifactsSettings.projects} entry for it. Every other key there is ignored.
 */
export const PROJECT_SETTINGS_KEYS = ['artifactsLocation', 'artifactsDir'] as const;

/** {@link PROJECT_SETTINGS_KEYS}, as an object. `artifactsDir` is relative and stays inside the project. */
export interface ProjectSettings {
  artifactsLocation?: ArtifactsLocation;
  artifactsDir?: string;
}

/** Where `open-artifacts config set` writes: the person's settings file, a project's own, or the person's entry for a project. */
export type ConfigScope = 'user' | 'project' | 'local';

/**
 * `POST /api/open-artifacts.config.set` (`open-artifacts config set | unset`): one key, set to `value` or removed
 * (`null`). `workspace` (absolute) says which project, for the scopes `project` and `local`.
 */
export interface ConfigSetRequest {
  key: string;
  value: string | null;
  scope?: ConfigScope;
  workspace?: string;
}

/** What was written, and where. */
export interface ConfigSetResponse {
  ok: true;
  key: string;
  /** The value as kept (`null`: removed). */
  value: unknown;
  scope: ConfigScope;
  /** The file that changed. */
  file: string;
  /** The project, for the scopes `project` and `local`. */
  project?: string;
}

/**
 * `open-artifacts config list`: each setting config knows, with its value in effect and who set it: the person for
 * this project (`local`), the project's file (`project`), the person (`user`), the environment, the session's
 * harness profile (`harness`), or nobody (`default`).
 */
export interface ConfigListResponse {
  /** The person's settings file. */
  file: string;
  workspace: string | null;
  harness: string | null;
  values: Record<string, { value: unknown; source: 'local' | 'project' | 'user' | 'environment' | 'harness' | 'default' }>;
  /** The project the workspace is in. */
  project?: {
    /** The project's folder (its identity: the main working tree's, for a worktree). */
    path: string;
    /** Its settings file, when it has one. */
    file: string | null;
    /** That file is not a JSON object: nothing of it is used. */
    broken?: boolean;
    /** What the file sets. */
    settings: ProjectSettings;
    /** The file's keys that are not used: not a project's to set, or not a usable value. */
    ignored: string[];
    /** What the person's own entry for the project sets. */
    local: ProjectSettings;
    localIgnored: string[];
  };
}

/** What the person delegates to local agent sessions. Unknown or missing values keep the safeguards. */
export const AGENT_ACCESS = ['protected', 'sharing', 'full'] as const;
export type AgentAccess = (typeof AGENT_ACCESS)[number];

export function agentAccessOf(value: unknown): AgentAccess {
  return value === 'sharing' || value === 'full' ? value : 'protected';
}

/** Settings. */
export interface OpenArtifactsSettings {
  /** Where types are looked for. `~` is expanded. */
  typeRoots: { user: string; project: string; extra: string[] };
  /**
   * The marketplaces whose entries the gallery lists (`open-artifacts marketplace add | remove`), by name
   * (`marketplace.ts`). The official one is here by default and can be removed. Nothing is updated by itself: an
   * installed type changes only when the person updates it.
   */
  marketplaces: Record<string, MarketplaceSetting>;
  /** When set, only marketplaces of these sources (as `marketplaceSourceText` writes them) may be added. */
  allowedMarketplaces: string[] | null;
  /** Type ids that are installed but turned off. */
  disabledTypes: string[];
  /** Feature flags by name, over each type's defaults. */
  flags: Record<string, boolean>;
  wake: {
    /** What to do with a wake for a session nobody can reach. */
    fallback: 'ask' | 'inbox';
  };
  /** Preferred daemon port. */
  serverPort: number;
  /** Local agent permissions, across apps. A project cannot grant these. */
  agentAccess?: AgentAccess;
  /** Folder under a workspace where new artifacts go ({@link artifactsLocation} `workspace`, and under {@link homeWorkspace}). */
  artifactsDir: string;
  /**
   * Where a session's new artifacts go when the call names no folder. Unset (the default): what the session's harness
   * profile says (`policy.artifacts`), else `home`. A project's settings file and the person's {@link projects} entry
   * for the project come before it.
   */
  artifactsLocation?: ArtifactsLocation;
  /**
   * The person's Open Artifacts folder: the workspace of artifacts made without a session (the home page, under
   * `<homeWorkspace>/<artifactsDir>`), and where each project's artifacts go when their location is `home`
   * (`<homeWorkspace>/<project>/<slug>`).
   */
  homeWorkspace: string;
  /**
   * The person's own settings for one project, by the project's folder (absolute, `~` is expanded): they come before
   * the project's own settings file, so a person can differ from what a repository says without touching it. Only
   * {@link PROJECT_SETTINGS_KEYS}. Read only from the person's settings file, never from a project's.
   */
  projects?: Record<string, ProjectSettings>;
  /** Project folders whose `.agents/artifact-types` may run code. */
  trustedProjects: string[];
  /** Type ids whose `openArtifacts.offer` goes into the agent prompt: the agent may offer them unasked. */
  offers: string[];
  /**
   * Per cloud remote (by its name in `remotes.json`): `agentMayPublish` lets the agent's `Artifact {action: "share",
   * cloud: "<name>"}` publish an artifact there (off by default: only the person publishes).
   */
  remotes?: Record<string, { agentMayPublish?: boolean }>;
  /**
   * Publishing to the cloud as a whole. A sibling of {@link remotes} rather than a key inside it, so it can never
   * collide with a remote's name (a remote may well be called `default`). The CLI's `remote default` and `remote auto`
   * require full access in an agent session.
   */
  cloud?: CloudSettings;
  /**
   * The person's "open agents' artifacts in the app" (Open Artifacts Desktop's settings, `desktop.settings`): a page an
   * agent opens that would go to this computer's browser goes to the app instead. Off when unset.
   */
  openInDesktop?: boolean;
  /**
   * Sharing to the web (the share service, `share.ts`): where, and whether at all. Read where {@link sharing} does
   * not set the same thing (`sharingOf`); a change is written to {@link sharing}.
   */
  share?: ShareSettings;
  /**
   * Where artifacts are shared to (`sites.ts`): the sites, the default one, automatic sharing, and whether this
   * computer shares to the web at all. It replaces {@link share}, {@link cloud}'s `default` and `publish`, and
   * {@link remotes}, which are still read (`sharingOf`). Only the person's settings file is read. An agent needs
   * full access for site administration and can never grant itself publishing permission.
   */
  sharing?: SharingSettings;
  /**
   * Agents in Orca's terminals on this computer, when no Orca plugin speaks for them (a Remote Orca Server): the daemon
   * wakes an idle one by typing a line into its terminal (`orca-wake.ts`). In an agent session
   * `open-artifacts config set orca.<key>` requires full access.
   */
  orca?: OrcaSettings;
}

/**
 * {@link OrcaSettings.wakeIdleAgents}: `auto` (the default) where the person is not at this computer's screen: the
 * agents' Orca is a server (a Remote Orca Server, seen from a paired desktop), or the computer has none; `on`
 * everywhere; `off` never.
 */
export type OrcaWakeMode = 'auto' | 'on' | 'off';

/** The values of {@link OrcaWakeMode}. */
export const ORCA_WAKE_MODES: readonly OrcaWakeMode[] = ['auto', 'on', 'off'];

/** {@link OpenArtifactsSettings.orca}. */
export interface OrcaSettings {
  /**
   * Whether the daemon types a line into the Orca terminal of an idle agent that has messages from a page waiting
   * (`auto` when unset).
   */
  wakeIdleAgents?: OrcaWakeMode;
  /**
   * The line typed for agents whose Open Artifacts hooks hand them the messages: one line of printable text, at most
   * 200 characters; anything else, or unset, is the default line.
   */
  wakeLine?: string;
}

/** {@link OpenArtifactsSettings.share}. */
export interface ShareSettings {
  /**
   * The share service's API origin (`DEFAULT_SHARE_ENDPOINT` when unset): `https`, or plain `http` only for this
   * computer (`localhost`, a loopback address), for a service run here while developing.
   */
  endpoint?: string;
  /**
   * `false` turns sharing to the web off on this computer: the daemon's routes for it refuse (`share_disabled`), the
   * CLI says it is off, and automatic updates stop. On when unset.
   */
  enabled?: boolean;
}

/** {@link OpenArtifactsSettings.cloud}. */
export interface CloudSettings {
  /**
   * The remote (its name in `remotes.json`) used when none is named: `open-artifacts publish <id>`, the Share panel's
   * Publish and automatic publishing. Unset: the only remote, when there is exactly one. The first remote added
   * becomes it.
   */
  default?: string;
  /**
   * `manual` (the default): only what a person publishes goes to the cloud. `auto`: every artifact created from then on
   * (by an agent, the home page or adopt) is published to the default remote by itself, in the background; artifacts
   * made before, and any the person unpublished, are left alone. Preset by `OPEN_ARTIFACTS_PUBLISH` or `preset.json`
   * when the file does not set it.
   */
  publish?: CloudPublishMode;
  /**
   * How often, in minutes, the daemon runs a published dashboard's live queries again for its host while it is linked
   * ({@link DEFAULT_DATA_REFRESH_MINUTES} when unset); `0` never does (it still does when the dashboard is published and
   * when someone asks).
   */
  dataRefresh?: number;
}

/**
 * {@link CloudSettings.dataRefresh}'s default: every 6 hours. Each refresh runs every live query of every published
 * dashboard on the owner's warehouse (billed per query on most), so the timer is a safety net, not a live feed; people
 * who need newer figures press Refresh.
 */
export const DEFAULT_DATA_REFRESH_MINUTES = 360;

/** {@link CloudSettings.publish}. */
export type CloudPublishMode = 'manual' | 'auto';

/** Defaults. */
export const DEFAULT_SETTINGS: OpenArtifactsSettings = {
  typeRoots: { user: '~/.agents/artifact-types', project: '.agents/artifact-types', extra: [] },
  marketplaces: {
    [OFFICIAL_MARKETPLACE.name]: { source: OFFICIAL_MARKETPLACE.source },
  },
  allowedMarketplaces: null,
  disabledTypes: [],
  flags: {},
  wake: { fallback: 'ask' },
  serverPort: 4800,
  artifactsDir: 'artifacts',
  homeWorkspace: '~/OpenArtifacts',
  trustedProjects: [],
  offers: [],
};
