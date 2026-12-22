/**
 * `artifact-type.json`: the manifest of an Artifact Type folder.
 *
 * Every field is optional. A folder is a type when its name is a valid type
 * id and it holds an `index.html` or an `artifact-type.json`. Missing values
 * fall back to the folder name (id) and to the `SKILL.md` frontmatter (name,
 * description).
 */

import { MEDIA_KINDS, type MediaKind } from './media.ts';

/**
 * Localized overrides of the display fields, keyed by BCP 47 tag: the top-level words, and a template's card, form
 * and start buttons (`gallery`, `inputs` by input id with a `select`'s choices by value, `templates` by start prompt
 * id). A start prompt's own text is for the agent and is not localized; nor is a choice's value, only what it shows.
 */
export type ManifestI18n = Record<
  string,
  Partial<Pick<ArtifactTypeManifest, 'name' | 'title' | 'summary' | 'description' | 'artifactTitle'>> & {
    gallery?: Partial<Pick<ManifestGallery, 'title' | 'summary' | 'tags'>>;
    inputs?: Record<string, Partial<Pick<ManifestInput, 'label' | 'placeholder' | 'help'>> & { options?: Record<string, string> }>;
    templates?: Record<string, Partial<Pick<ManifestTemplate, 'name'>>>;
  }
>;

/**
 * A start prompt the home page offers for a type. `prompt` may name the type's {@link ManifestInput}s: `{{id}}` is
 * replaced by what the person filled in, and `{{#id}}…{{/id}}` is kept only when that input is filled in (a `true`
 * boolean, a non-empty text). `template.ts` renders it ({@link renderStartPrompt}).
 */
export interface ManifestTemplate {
  id: string;
  name: string;
  prompt: string;
  /** The base type this start prompt makes (one of the template's {@link ArtifactTypeManifest.base}s). */
  base?: string;
}

/**
 * The kinds of {@link ManifestInput}. `source` is the most common input, a URL, some text or a file (one of the three);
 * `files` is one or more files; the others are what their names say. Declared only: nothing is run for them.
 */
export type ManifestInputType = 'text' | 'longtext' | 'select' | 'boolean' | 'files' | 'url' | 'source';

/**
 * One thing a type asks for when an artifact of it is started (`inputs` in `artifact-type.json`): the home page draws
 * a form from them, and an agent asks only for the ones the person has not given yet.
 */
export interface ManifestInput {
  /** Lower-case letters, digits, `_` and `-`, starting with a letter; at most 32. Named in prompts as `{{id}}`. */
  id: string;
  /** What the form calls it. */
  label: string;
  type: ManifestInputType;
  required?: boolean;
  /** A `select`'s choices. */
  options?: string[];
  /** The value the form starts with: a string, or a boolean for `boolean`. */
  default?: string | boolean;
  /** Grey text in an empty field. */
  placeholder?: string;
  /** One sentence under the field. */
  help?: string;
}

/**
 * What a gallery card and its details show of a type (`gallery` in `artifact-type.json`). A field the manifest's top
 * level also has (`title`, `summary`, `category`) overrides it there, for the gallery only. Display only: nothing here
 * changes what the type does.
 */
export interface ManifestGallery {
  /** The card's one-line pitch. */
  title?: string;
  summary?: string;
  /** A category id ({@link GALLERY_CATEGORIES} in an official marketplace; any word elsewhere). */
  category?: string;
  tags?: string[];
  /** Pictures in the type folder (`.webp`, `.png`, `.jpg`; at most 6, 1 MiB each), the first on the card. */
  preview?: string[];
  /** Connectors the type works with, by name (`["github"]`): the card says it needs them. */
  needs?: string[];
  /** Slugs of types that go with this one: the details list them as companions. */
  related?: string[];
  /** A name that groups one author's types together (a set of styles, say). */
  series?: string;
}

/** Who made a type (`author` in `artifact-type.json`). */
export interface ManifestAuthor {
  name: string;
  url?: string;
}

/**
 * How the daemon starts a local type server: `command` with `args`, run in
 * the type folder, with `env` added to the `OPEN_ARTIFACTS_*` variables.
 */
export interface EntryStart {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

/**
 * Which `/__open-artifacts/*` routes a type server implements. Routes not declared are
 * never called.
 */
export interface EntryFlags {
  /** `POST /__open-artifacts/open` and `/__open-artifacts/close`: the server opens one page per artifact. */
  open?: boolean;
  /** `POST /__open-artifacts/share`: the server shares artifacts on the LAN. */
  share?: boolean;
  /** `POST /__open-artifacts/actions/<name>`: the server answers the agent's `call` actions. */
  actions?: boolean;
}

/**
 * A URL entry: the page lives at `url`, a template with `{id}`, `{lang}`
 * and (loopback addresses only) `{root}`.
 */
export interface UrlEntry extends EntryFlags {
  url: string;
}

/**
 * A server entry: the daemon starts the type server with `start`. `url`,
 * when given, is the server's base address (loopback only); otherwise the
 * server reports its address in the ready line.
 */
export interface ServerEntry extends EntryFlags {
  start: EntryStart;
  url?: string;
}

/**
 * The `entry` field: a static HTML file in the type folder, or a URL / server
 * entry.
 */
export type ManifestEntry = string | UrlEntry | ServerEntry;

/** Host-specific hints a type may add under `open-artifacts`. Unknown keys are kept. */
export interface ManifestHostHints {
  /** `project`: the artifact's content lives under {@link projectDir}. */
  style?: 'project' | (string & {});
  /** Folder under the artifact root that holds the type's files. */
  projectDir?: string;
  /** Document store the type keeps (`null`: none). */
  store?: string | null;
  /** The type keeps comments in `comments.json`. */
  comments?: boolean;
  /** Formats the page exports, e.g. `["pdf", "pptx"]`: the agent prompt lists them. */
  exports?: string[];
  /** One sentence on when an agent may offer this type unasked; used only when the person allows it (`settings.offers`). */
  offer?: string;
  /**
   * Types whose artifacts this one builds on, e.g. `["design-system"]`:
   * quickstart lists the person's artifacts of those types as `related`.
   */
  uses?: string[];
  /**
   * The page is worth opening right after the first playable batch (e.g. a rough cut) so the person watches
   * progress live as later writes land, rather than waiting until everything is written and checked.
   */
  openEarly?: boolean;
  /**
   * The `https://` origins an installed type's page may reach (`["https://api.example.com"]`); without it, an
   * installed type's page reaches only its own origin. Types of the other scopes are not limited by it. A template on
   * `page` (`base`): what the pages of its artifacts may reach while they are restricted (`ArtifactRecord.restricted`).
   */
  network?: string[];
  /**
   * A template on `page` (`base`): the capabilities its starter page uses, as a page artifact's
   * (`{"db": {}, "downloads": {}}`, or the names alone, `["db", "downloads"]`). A new artifact made with it gets them,
   * and while the artifact is restricted its page has none beyond them.
   */
  capabilities?: Record<string, unknown> | string[];
  [key: string]: unknown;
}

/** `artifact-type.json`. */
export interface ArtifactTypeManifest {
  /** Stable id; defaults to the folder name. */
  slug?: string;
  /**
   * A random id (a UUID) written once when the type is made (`open-artifacts types new`): it tells two types of the
   * same slug apart. An artifact records the uid of the type it was made with (`typeUid`), and is opened and written
   * only by a type of that uid.
   */
  uid?: string;
  /** Display name, e.g. `Design`. */
  name?: string;
  /** Longer display title. */
  title?: string;
  description?: string;
  /** One-line summary for lists. */
  summary?: string;
  /** Default title of a new artifact, e.g. `Untitled design`. */
  artifactTitle?: string;
  category?: string;
  icon?: { file: string };
  /** Version of the type, free form (semver or a date). */
  version?: string;
  i18n?: ManifestI18n;
  /** Skill file, relative to the folder; `false`: the type registers no skill. */
  skill?: string | false;
  /** Slash command name; defaults to the id. */
  command?: string;
  /** What the type is for (`design`, `slides`…), matched by `quickstart`. */
  intents?: string[];
  /** When an agent should pick this type, in a sentence. */
  when?: string;
  templates?: ManifestTemplate[];
  /** Feature flag defaults. */
  flags?: Record<string, boolean>;
  /** Files whose presence marks an artifact of this type as written. */
  detect?: string[];
  /** Where the title is read from, as `<file>#<json pointer>`. */
  titleFrom?: string;
  /** Types this one needs installed (ids). */
  dependencies?: string[];
  /**
   * The media kinds its artifacts use (`["speech", "transcript"]`, media.ts). It decides nothing about what an artifact
   * may generate (every local type's instructions say what is set up now): it puts these kinds first in that section,
   * and Settings → Models shows the person which types use each kind.
   */
  media?: MediaKind[];
  entry?: ManifestEntry;
  /** Required protocol version, e.g. `{ "openArtifacts": ">=1" }`. */
  engines?: { openArtifacts?: string };
  openArtifacts?: ManifestHostHints;
  /**
   * A template: the built-in type(s) its artifacts are (`"slides"`, or `["docs", "page"]`, the first the default). A
   * type with `base` has no page of its own: an artifact made with it is an artifact of the base type, opened by that
   * type's editor, with the template's `SKILL.md` added to the base type's instructions and its {@link starter} copied
   * in. Without `base`, the type has its own page (`index.html`).
   */
  base?: string | string[];
  /**
   * A template's starting content, a folder in the type folder copied into each new artifact (`starter/<base>/` when
   * there are several bases). Default `starter`, when that folder is there.
   */
  starter?: string;
  /** What to ask when an artifact of it is started ({@link ManifestInput}). */
  inputs?: ManifestInput[];
  /** What the gallery shows of it ({@link ManifestGallery}). */
  gallery?: ManifestGallery;
  author?: ManifestAuthor;
  /** An SPDX license id or a short name. */
  license?: string;
  /** Where to read more (`https://`). */
  homepage?: string;
}

/** The entry a daemon resolved from a manifest. */
export type ResolvedEntry =
  | { kind: 'static'; file: string }
  | { kind: 'url'; url: string; open: boolean; share: boolean; actions: boolean }
  | { kind: 'server'; start: Required<EntryStart>; url: string | null; open: boolean; share: boolean; actions: boolean };

/**
 * How a type runs. `frame`: an original hosted artifact type (an
 * index.html with an inline `// artifact.json` block and no `entry`), served
 * by frame-host as a `server` entry. `template`: a template (`base`), which has
 * no page and no server of its own: its artifacts are artifacts of its base type.
 */
export type TypeRuntime = 'static' | 'url' | 'server' | 'frame' | 'template';

/**
 * Where a type was found. `installed`: a type package the person installed (`open-artifacts types install`), kept in
 * `<OPEN_ARTIFACTS_HOME>/types/`: never trusted to run its own server.
 */
export type TypeScope = 'project' | 'user' | 'extra' | 'installed' | 'builtin';

/** True for a {@link ServerEntry}. */
export function isServerEntry(entry: ManifestEntry | undefined): entry is ServerEntry {
  return !!entry && typeof entry === 'object' && 'start' in entry && !!entry.start;
}

/** True for a {@link UrlEntry} (without `start`). */
export function isUrlEntry(entry: ManifestEntry | undefined): entry is UrlEntry {
  return !!entry && typeof entry === 'object' && !isServerEntry(entry) && typeof (entry as UrlEntry).url === 'string';
}

/**
 * Whether a type's (or a page's) host, as a URL's `hostname` gives it, counts as this computer: `localhost`,
 * `*.localhost`, `127.0.0.0/8` in dotted form and `[::1]`, spelled that way. The one definition behind `remote`
 * (`entryLocation`) and the embed origins; anything else is another computer, even when it happens to reach this one
 * (`0.0.0.0`, IPv4-mapped `[::ffff:7f00:1]`, a name in the hosts file).
 *
 * It differs on purpose from `isLoopbackHostName` (`network.ts`), which parses every spelling of an address and says
 * `[::ffff:127.0.0.1]` is loopback: that one decides where plain `http` may go, and is right to recognise this
 * computer however it is written. This one decides what is trusted as local, so an unusual spelling falls on the
 * cautious side and is treated as remote (asked about, given no paths); a type that wants to be local writes
 * `localhost` or `127.0.0.1`.
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/** Where a type's page lives, as types are described to agents, adapters and pages. */
export interface TypeLocation {
  /** The type's page and its `/__open-artifacts/*` routes are on another computer (a URL entry that is not loopback). */
  remote: boolean;
  /** With `remote`: the origin they are on (`https://slides.example.com`). */
  origin?: string;
}

/**
 * Whether a resolved entry is remote: a URL entry whose address is not loopback ({@link isLoopbackHost}). Static and
 * server entries are always on this computer (a server entry's `url` must be loopback). Placeholders in the URL
 * template are ignored.
 */
export function entryLocation(entry: ResolvedEntry | null | undefined): TypeLocation {
  if (!entry || entry.kind !== 'url') return { remote: false };
  try {
    const at = new URL(entry.url.replace(/\{[a-z]+\}/g, 'x'));
    if (at.protocol !== 'http:' && at.protocol !== 'https:') return { remote: false };
    return isLoopbackHost(at.hostname) ? { remote: false } : { remote: true, origin: at.origin };
  } catch {
    return { remote: false };
  }
}

/** What is wrong with a manifest's `"media"` (a list of the kinds its artifacts use), or null. */
export function manifestMediaProblem(value: unknown): string | null {
  if (value === undefined) return null;
  const kinds = MEDIA_KINDS.join(', ');
  if (!Array.isArray(value)) return `"media" is a list of the kinds the type's artifacts use, from ${kinds}.`;
  const unknown = value.filter((k) => typeof k !== 'string' || !(MEDIA_KINDS as readonly string[]).includes(k));
  if (unknown.length) return `"media" names ${unknown.map((k) => JSON.stringify(k)).join(', ')}: the kinds are ${kinds}.`;
  if (new Set(value).size !== value.length) return '"media" names a kind twice.';
  return null;
}
