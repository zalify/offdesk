/**
 * The agent's tools: `Artifact`, `ArtifactData` and `ArtifactComments`.
 *
 * The daemon implements them once; MCP (`POST /mcp`), the Harness API's
 * `tools.call`, the HTTP polling API and the `open-artifacts` command line all land
 * there. Adapters that register the tools in their harness themselves use
 * {@link TOOL_SCHEMAS} and {@link TOOL_DESCRIPTIONS}.
 */

import type { ActionKind } from './harness.ts';
import type { TypeSourceKind } from './type-package.ts';
import type { DesignSystemDefault } from './design-systems.ts';
import type { QuickstartCatalog } from './quickstart.ts';

/** A JSON Schema property, the subset the tool schemas use. */
export interface JsonSchemaProperty {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  description?: string;
  enum?: readonly string[];
  properties?: Record<string, JsonSchemaProperty>;
  items?: JsonSchemaProperty;
  additionalProperties?: boolean;
}

/** A tool's input schema. */
export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
}

/** Tool names. */
export type ToolName = 'Artifact' | 'ArtifactData' | 'ArtifactComments';

/** A tool as MCP `tools/list` and `tools.list` describe it. */
export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: ToolInputSchema;
  /** MCP tool annotations: hints an app's approval check reads. */
  annotations?: ToolAnnotations;
  /**
   * What each action does, by action name, for the harness's own approval check (`list` is `read`, `delete` is
   * `remove`). Left out by daemons without the `tools.actions` feature.
   */
  actions?: Record<string, ActionKind>;
  /**
   * The actions that send the artifact's data (its id and title, the arguments, documents or comments) off this
   * computer when the artifact's type is remote (`remote: true` where types are listed): to the type's own address.
   * A harness asks about those by `remote`, never by the action's kind or a type action's self-declared `effect`.
   * Left out by daemons without the `types.remote` feature.
   */
  remoteActions?: string[];
}

/** MCP tool annotations (hints, not guarantees). */
export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  /**
   * false: the tool works only on this computer's artifacts, not with an outside service. true while a remote type is
   * installed and enabled: its artifacts' calls reach its own address.
   */
  openWorldHint?: boolean;
}

/** `Artifact` actions. */
export const ARTIFACT_ACTIONS = ['quickstart', 'list', 'publish', 'move', 'read', 'history', 'open', 'call', 'adopt', 'import', 'delete', 'share'] as const;

/**
 * The reserved actions a type server answers for the version history (`history`, `read` with `at`), and those a host
 * runs around its own writes so each is a version: `start` (an empty history first records the files as they are),
 * `record` (`{paths, author: {id, name}}`, after the write). Never an agent's `call`.
 */
export const HISTORY_ACTIONS = {
  list: 'open-artifacts.history.list',
  read: 'open-artifacts.history.read',
  start: 'open-artifacts.history.start',
  record: 'open-artifacts.history.record',
} as const;

/** `Artifact move`'s `library_folder` (and `from`) for the top level of the library, out of every folder. */
export const LIBRARY_TOP = 'top';
/** `ArtifactData` actions. */
export const DATA_ACTIONS = ['get', 'list', 'query', 'set', 'update', 'delete', 'str_replace', 'batch'] as const;
/** `ArtifactComments` actions. */
export const COMMENTS_ACTIONS = ['read', 'reply', 'resolve', 'reopen', 'wait'] as const;

export type ArtifactAction = (typeof ARTIFACT_ACTIONS)[number];
export type DataAction = (typeof DATA_ACTIONS)[number];
export type CommentsAction = (typeof COMMENTS_ACTIONS)[number];

/**
 * The last sentence of a take-over prompt (the empty artifact's, the Shell's "Ask agent"). The prompt names an artifact
 * of the Open Artifacts home that made it; an agent whose daemon serves another home (a development app's own, another
 * `OPEN_ARTIFACTS_HOME`) has no such artifact. Adopting the folder there would make a second record on the same folder,
 * whose writes the app's page never sees: the agent says so instead.
 */
export const TAKE_OVER_OTHER_HOME =
  'If adopt answers that there is no such artifact, your Open Artifacts uses another home than the app this message came from: do not adopt its folder (the app would not see your changes); tell the person, in one line, to send it from an app on your home or to connect you to the app\'s.';

/** A file to write with `publish`: text, or base64 bytes; `null` deletes. */
export type PublishFile = string | { content: string; encoding?: 'utf8' | 'base64' } | null;

/** How to give `files` when a list of them was not readable. */
export const PUBLISH_FILES_FIX = 'files: {"<rel/path>": "<text>"}, {"<rel/path>": {"content": "<base64>", "encoding": "base64"}}, or null to delete it.';

const LIST_FILE_KEYS = new Set(['path', 'content', 'encoding']);

/**
 * `files` given as a list, `[{path, content, encoding}]`, as `[path, file]` pairs (the documented form is
 * `{"rel/path": …}`). Each item is checked whole, so a guessed shape is refused instead of read as something else: a
 * misnamed or missing `content` would otherwise delete the file. Deleting takes `content: null`.
 */
export function publishFilesOfList(list: readonly unknown[]): { entries: Array<[string, PublishFile]> } | { problem: string } {
  const entries: Array<[string, PublishFile]> = [];
  for (const [index, item] of list.entries()) {
    const at = `files[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { problem: `${at}: give {path, content}.` };
    const extra = Object.keys(item).filter((key) => !LIST_FILE_KEYS.has(key));
    if (extra.length) return { problem: `${at}: unknown ${extra.length === 1 ? 'key' : 'keys'} ${extra.join(', ')}; an item has path, content and encoding.` };
    const { path, content, encoding } = item as { path?: unknown; content?: unknown; encoding?: unknown };
    if (typeof path !== 'string' || !path.trim()) return { problem: `${at}: path is the file's path under the artifact root.` };
    if (content === null) {
      entries.push([path, null]);
      continue;
    }
    if (typeof content !== 'string') return { problem: `${at} (${path}): content is the file's text, or null to delete it.` };
    if (encoding !== undefined && encoding !== 'utf8' && encoding !== 'base64') return { problem: `${at} (${path}): encoding is utf8 or base64.` };
    entries.push([path, encoding ? { content, encoding } : content]);
  }
  return { entries };
}

/** `Artifact` arguments. */
export interface ArtifactArgs {
  action?: ArtifactAction;
  intent?: string;
  scope?: 'types' | 'mine' | 'all' | 'folders';
  type_url?: string;
  title?: string;
  folder?: string;
  /**
   * publish without url, import: where the new artifact's folder goes, for this one artifact: `home` (the person's
   * Open Artifact folder, under the project's name) or `workspace` (the working folder). The folder's name is still
   * made from the title. Omitted: what the settings say. `folder` (an exact path) comes before it.
   */
  location?: 'home' | 'workspace';
  /**
   * publish without url, with the type_url of a template (a type with `base`): which of its base types the new artifact
   * is (one its quickstart entry lists in `base`). Omitted: its first.
   */
  base?: string;
  /**
   * The library folder (`fld_…`, `folders.ts`): how the person organizes the library page, not where files go
   * (`folder`). publish without url: the folder to file the new artifact in, checked before anything is made. move:
   * where to file the artifact, or {@link LIBRARY_TOP}. Only when the person asked; a folder that is not there is
   * refused (`not_found`). A write (publish with url) refuses it: filing an artifact that exists is `move`. list and
   * quickstart: the folder the new artifact will go into, so a default design system its folder names is marked
   * (`default: "folder"`); not filed by it.
   */
  library_folder?: string;
  /** move: only when the artifact is in this folder now (`fld_…`, or {@link LIBRARY_TOP}); else `moved_elsewhere`. */
  from?: string;
  /**
   * import: the copy link of an artifact shared to the web (`https://<host>/a/<id>/copy`), or its share page
   * (`https://<host>/a/<id>`); or the link of a design canvas, a slide deck, a design system or a page shared on
   * claude.ai (`https://claude.ai/artifact/<id>`).
   */
  source?: string;
  url?: string;
  files?: Record<string, PublishFile>;
  path?: string;
  /** read: several files at once. */
  paths?: string[];
  /** read: the files as this version (from `history`) left them. */
  at?: number;
  /** history: every kept version, not only the newest 30. */
  all?: boolean;
  /** list: only artifacts of this type (id or type_url). quickstart: the type already chosen (from the catalog, or named). */
  type?: string;
  /** list: only artifacts whose title (or a page's description) contains it. quickstart: same as intent. */
  query?: string;
  /** list: page size (default 50, at most 200). read (file list): page size (default and at most 400). */
  limit?: number;
  /** list / read (file list): `next_cursor` of the previous page. */
  cursor?: string;
  /** publish with url: per file, the sha256 it must still have, `null` (must not exist) or `"*"` (any). */
  if_match?: Record<string, string | null>;
  /** publish with url: run the type's `check` action after writing. */
  check?: boolean;
  /**
   * publish, `page` artifacts only: the runtime capabilities the page may use, as `{name: true | config}`. Omitted: kept
   * as they are; `{}`: none (only `artifact` and `permissions` remain); otherwise the whole set. Kept in the record and in
   * `.artifact.json`, never in the page, so a page cannot grant itself more.
   */
  capabilities?: Record<string, unknown>;
  /**
   * publish without url: open the page after the first write (`after_first_write`, the default), right away (`now`) or
   * not (`never`). import: open the copy once it is made (`now`, the default) or not (`never`).
   */
  open?: 'after_first_write' | 'now' | 'never';
  /** quickstart: list existing artifacts the recommended type can use (default true). */
  related?: boolean;
  name?: string;
  args?: Record<string, unknown>;
  /** open: the Shell panel to show the person, `share` (its Share panel) or `export` (its Export tab). */
  panel?: ArtifactPanel;
  /** share: with delegated sharing, start one network invitation (viewer by default), or stop LAN sharing. */
  lan?: boolean;
  role?: 'viewer' | 'commenter' | 'editor';
  /** Legacy multi-link changes are refused. */
  links?: { editor?: boolean; commenter?: boolean; viewer?: boolean };
  /**
   * Refused: publish writes `files`, and a picture or font a page names is stored with the type's `upload` action.
   * Kept here so an agent that still sends them gets an answer that names the call to make instead.
   */
  file_path?: string;
  asset?: boolean;
  /** share: publish to this cloud remote (by its name), where the person allowed the agent to (`remotes.<name>.agentMayPublish`). */
  cloud?: string;
}

/** The Shell panels `open` can show: the Share panel, or its Export tab. */
export const ARTIFACT_PANELS = ['share', 'export'] as const;
export type ArtifactPanel = (typeof ARTIFACT_PANELS)[number];

/** One write of an `ArtifactData` batch. */
export interface DataWrite {
  op: 'set' | 'update' | 'delete' | 'str_replace';
  path?: string;
  collection?: string;
  doc_id?: string;
  data?: Record<string, unknown>;
  file_path?: string;
  /** The sha256 read returned: write only while the document still has it. `null`: only while it does not exist. `"*"`: whatever it is. */
  if_match?: string | null;
  /** str_replace: the text field, as a dot path. */
  field?: string;
  /** str_replace: the passage to replace; it must occur once. */
  old?: string;
  /** str_replace: what replaces it. */
  new?: string;
}

/** A `query` condition, as pages give it. */
export interface DataWhere {
  field: string;
  op: '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not-in' | 'array-contains';
  value: unknown;
}

/** `ArtifactData` arguments. */
export interface ArtifactDataArgs {
  action: DataAction;
  url: string;
  collection?: string;
  doc_id?: string;
  path?: string;
  data?: Record<string, unknown>;
  file_path?: string;
  writes?: DataWrite[];
  /** query: conditions that all hold. */
  where?: DataWhere[];
  /** query: one sort. */
  order_by?: { field: string; dir?: 'asc' | 'desc' };
  /** list / query: page size (default 100, at most 1000). */
  limit?: number;
  /** list / query: the `next_cursor` of the previous page. */
  cursor?: string;
  /** set / update / delete / str_replace: the sha256 read returned, `null` or `"*"` (see {@link DataWrite.if_match}). */
  if_match?: string | null;
  field?: string;
  old?: string;
  new?: string;
  /** get / list / query: write the result to this JSON file and return only its path and counts. */
  out_file?: string;
}

/** `ArtifactComments` arguments. */
export interface ArtifactCommentsArgs {
  action: CommentsAction;
  url?: string;
  thread_id?: string;
  text?: string;
  resolve?: boolean;
  all?: boolean;
  timeout_ms?: number;
  /** read: only threads with a message at or after this time (ISO 8601 or ms since 1970). */
  since?: string | number;
  /** reply: send the same text as your last reply in the thread again. */
  acknowledge_duplicate?: boolean;
}

/** Arguments by tool name. */
export interface ToolArgs {
  Artifact: ArtifactArgs;
  ArtifactData: ArtifactDataArgs;
  ArtifactComments: ArtifactCommentsArgs;
}

/**
 * A tool's result: the action's own fields, or `error`. `messages` carries
 * wake messages that waited for the calling session, as plain text the
 * agent reads after the result.
 */
export type ToolCallResult = Record<string, unknown> & {
  error?: { code: string; message: string; fix?: string };
  /** The obvious next call. */
  next?: string;
  /** A fixed remark about this kind of result. */
  note?: string;
  /** Remarks about this call. */
  notes?: string[];
  /** For a conflict: what the conflicting files or documents are now. */
  current?: unknown;
  messages?: string[];
};

/** A type as `quickstart` and `list scope: "types"` show it. */
export interface QuickstartType {
  type_url: string;
  id: string;
  title: string;
  description: string;
  intents: string[];
  when?: string;
  exports?: string[];
  uses?: string[];
  scope: string;
  runnable: boolean;
  problems?: string[];
  /**
   * The type's page and actions are on another computer (a URL entry that is not loopback): opening its artifacts,
   * their actions, documents and comments send data to {@link origin}. Left out by daemons without `types.remote`.
   */
  remote?: boolean;
  /** With `remote`: where (`https://slides.example.com`). */
  origin?: string;
  /**
   * Where the type comes from: `builtin`, `local` (a folder on this computer) or `installed` (a package installed with
   * `types install`). Left out by daemons without the `types.source` feature.
   */
  source?: TypeSourceKind;
  /** An installed type: the file or `https://` address it was installed from. */
  installed_from?: string;
  /**
   * A template (a type with `base` in its manifest): the built-in types an artifact made with it may be, the first the
   * default. Its artifacts are artifacts of that type, opened in its editor; the template adds its instructions and its
   * starting content. Left out for a type with a page of its own, and by daemons without templates.
   */
  base?: string[];
  /** With {@link base}: true. */
  template?: boolean;
  /** What the type asks for when an artifact of it starts (its `inputs`): ask the person only for what is not known yet. */
  inputs?: Array<{ id: string; label: string; required?: boolean }>;
  /** The type's start prompts (its `templates`): `{{id}}` names an input; `base` picks a base for multi-base templates. */
  start_prompts?: Array<{ id: string; name: string; prompt: string; base?: string }>;
  /**
   * A type of an untrusted root: `THIRD_PARTY_NOTICE` (installed) or `UNTRUSTED_PROJECT_NOTICE` (a project not trusted
   * yet), a fixed note that its title, description and instructions were written by its publisher, apply only to the
   * artifact's own content, and grant nothing. The same field sits next to `instructions` in the results of `publish`
   * (create), `adopt` and `read {type_url}`. On reads of such an artifact it is `PAGE_CONTENT_NOTICE` (an `Artifact`
   * `path`/`paths` read, `ArtifactData` and `ArtifactComments` reads: the type's page may have written what is read),
   * or both sentences joined on a full `Artifact` read.
   */
  third_party_notice?: string;
}

/** An artifact `quickstart` names: one the new one can build on (`related`), or one that may be the same (`existing`). */
export interface QuickstartArtifact {
  url: string;
  title: string;
  type: string;
  updatedAt: string;
  root?: string;
  /** The calling session owns it. */
  mine?: boolean;
  /**
   * A design system that is the default for the new artifact (`design-systems.ts`): named by the library folder it
   * goes into or one above it (`folder`), the person's own (`you`), or the site's (`site`). Listed first.
   */
  default?: DesignSystemDefault;
}

/**
 * What `Artifact {action: "quickstart"}` answers. `steps`, `existing`, `rules` and `replaces` come from daemons with
 * the `quickstart.steps` feature.
 */
export interface QuickstartResult {
  /**
   * The type to create: the one `type` names, or the one the intent names exactly (its id, marketplace entry, title or
   * one of its `intents`, whole; `quickstart.ts`). Null: the intent names none exactly, or several equally, and
   * {@link catalog} lists the types to choose from. Null does not mean that none fits.
   */
  recommended: QuickstartType | null;
  /** With an intent and no `type`: `exact` (the intent named {@link recommended}) or `none` (choose from {@link catalog}). */
  match?: 'exact' | 'none';
  /** The exact call that creates the recommended type. */
  create?: { action: 'publish'; type_url: string; title: string; open?: ArtifactArgs['open'] };
  related?: QuickstartArtifact[];
  /**
   * The types to choose from, one line each (id, title and `when`), what the person added first. Given when no type
   * was picked (both groups), and beside a built-in type the intent named when the person has templates built on it
   * (`templates` only). Ask for the chosen one with `type`. Earlier daemons answered `types` (objects, at most 8 with
   * an intent) and `alternatives` instead.
   */
  catalog?: QuickstartCatalog;
  /** With {@link catalog} for choosing: how many types there are in all (the catalog counts the ones past its budget). */
  types_total?: number;
  next: string;
  note: string;
  /** What to do from creating to handing over, written for the calling harness: who opens the page, how comments come back. */
  steps?: string;
  /** Artifacts of the same type with a similar title, in the reach of the harness's `policy.reuse`: ask before making another. */
  existing?: QuickstartArtifact[];
  /** The harness's own rules; they win over everything else the agent was told. */
  rules?: string;
  /** Calls this answer stands in for (listing types, listing design systems, reading the default one): do not make them. */
  replaces?: string[];
}

const ARTIFACT_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ARTIFACT_ACTIONS,
      description: 'What to do: quickstart, list, publish, move, read, history, open, call, adopt, import, delete or share. Omitted: publish.',
    },
    intent: {
      type: 'string',
      description:
        'quickstart: what is being made. A kind (design, design-system, slides, whiteboard, document, data, sheets, motion, page, other) or the name of a template picks that type; the request in a few words, in any language, gets the catalog of installed templates and types to choose from.',
    },
    scope: {
      type: 'string',
      enum: ['types', 'mine', 'all', 'folders'],
      description: "list: types (the installed types), mine (this session's and this project's artifacts; the default), all (every artifact) or folders (the person's library folders: id, name, path, parent, shared, and design_system {url, title, from} when one applies there).",
    },
    type: {
      type: 'string',
      description: 'list: only artifacts of this type (an id, or open-artifacts://type/<id>); with design-system, the default design system that applies comes first, marked default (folder, you or site). quickstart: the type already chosen (an id: one you were told, or one whose catalog line fits), to get its create call and steps.',
    },
    query: { type: 'string', description: 'list: only artifacts whose title (or, for a page, its description) contains this text.' },
    limit: { type: 'integer', description: 'list: how many to return (default 50, at most 200). read (file list): how many files (default and at most 400).' },
    cursor: { type: 'string', description: 'list / read (file list): the next_cursor of the previous page.' },
    type_url: {
      type: 'string',
      description: 'publish without url: the type to create from (open-artifacts://type/<id>, from quickstart). read without url: the type to describe.',
    },
    title: { type: 'string', description: "publish without url: the new artifact's name. quickstart: the name it will have, to find similar ones." },
    folder: {
      type: 'string',
      description:
        "publish without url, import: the exact folder for the new artifact (absolute, or relative to the workspace; for import, one that does not exist yet), only when the person named one. Omitted: Open Artifacts chooses the folder and its name. adopt: the folder to add.",
    },
    base: {
      type: 'string',
      description:
        'publish without url, with a template\'s type_url (quickstart marks it template: true): which of its base types the new artifact is, one of its base list. Omitted: the first.',
    },
    location: {
      type: 'string',
      enum: ['home', 'workspace'],
      description:
        "publish without url, import: where the new artifact's folder goes when the person asked: workspace (in the project, under the working folder) or home (the person's Open Artifacts folder). Omitted: what the person's settings say. The folder is named from the title either way.",
    },
    library_folder: {
      type: 'string',
      description:
        'A library folder (fld_..., a folder of the library page that organizes artifacts; list scope "folders" gives each one\'s id). Not a folder on disk: that is folder. publish without url: the folder to file the new artifact in. move: where to file the artifact, or "top" for the top level. Only when the person asked for a folder; never guess an id or file artifacts on your own. A folder that is not there is refused (not_found) and nothing is made or moved. publish with url refuses it: use move. list and quickstart: the folder the new artifact will be filed in, so the design system that folder names is marked default.',
    },
    from: {
      type: 'string',
      description: 'move: only when the artifact is in this library folder now (fld_..., or "top"); otherwise it is refused (moved_elsewhere) and says where it is.',
    },
    source: {
      type: 'string',
      description: 'import: the copy link of an artifact shared to the web (https://<host>/a/<id>/copy), or its share page link (https://<host>/a/<id>); or the link of a design canvas, a slide deck, a design system or a page shared on claude.ai (https://claude.ai/artifact/<id>).',
    },
    url: { type: 'string', description: 'An artifact: open-artifacts://artifact/<id>, as publish returned it.' },
    files: {
      type: 'object',
      additionalProperties: true,
      description: 'publish with url: files to write under the artifact root, as {"rel/path": "text"} or {"rel/path": {"content": "...", "encoding": "base64"}}; null deletes.',
    },
    if_match: {
      type: 'object',
      additionalProperties: true,
      description:
        'publish with url: {"rel/path": sha256 | null | "*"}. Write only while the file still has the sha256 you read, does not exist (null), or anyway ("*"). One mismatch writes nothing and returns the current versions.',
    },
    check: { type: 'boolean', description: "publish with url: run the type's check action after writing; its result comes back as check." },
    capabilities: {
      type: 'object',
      additionalProperties: true,
      description:
        'publish, page artifacts only: the runtime capabilities the page may use, as {"db": true, "assets": true, ...}. Omitted: kept; {}: none; otherwise the whole set. With url it may be given without files.',
    },
    open: {
      type: 'string',
      enum: ['after_first_write', 'now', 'never'],
      description: "publish without url: after_first_write (the default) opens the page in your app once your first write lands; now opens it at once; never leaves it closed. import: now (the default) opens the copy once it is made; never leaves it closed. Where your app cannot show pages by itself the result says so: open view_url in your app's built-in browser, if you have one.",
    },
    related: { type: 'boolean', description: 'quickstart: list existing artifacts the recommended type can build on, such as design systems (default true); a default design system comes first, marked default.' },
    path: { type: 'string', description: "read: one file or folder under the root (omitted: the record and the file list). With type_url: one of the type's reference files (reference/<file>)." },
    paths: { type: 'array', items: { type: 'string' }, description: 'read: several files under the root at once.' },
    at: { type: 'integer', description: 'read: the files (path, paths, or without either the file list) as this version left them: its n from history.' },
    all: { type: 'boolean', description: 'history: every kept version, not only the newest 30.' },
    name: { type: 'string', description: "call: the action's name (check, upload, ...; read with url lists them; media is every local type's)." },
    args: {
      type: 'object',
      additionalProperties: true,
      description: "call: the action's arguments. upload: {file: absolute path, name?, group?}. media: {} says who makes speech, transcripts, pictures, music, sound effects and video here; {kind, ..., upload?} makes them into the artifact's uploads (upload: more arguments for its upload, such as {group}).",
    },
    panel: {
      type: 'string',
      enum: ARTIFACT_PANELS,
      description: 'open: also open the page\'s Share panel (share), for the person to share it on the network, or its Export tab (export), for them to download a file.',
    },
    cloud: {
      type: 'string',
      description:
        "share: publish the artifact to this cloud remote (its name, as `open-artifacts remote list` shows it). Requires agentMayPublish on that site or delegated sharing access.",
    },
  },
};

const DATA_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: DATA_ACTIONS, description: 'What to do: get, list, query, set, update, delete, str_replace or batch.' },
    url: { type: 'string', description: 'The artifact (open-artifacts://artifact/<id>).' },
    collection: { type: 'string', description: 'The collection: alone for list / query (query needs it), with doc_id for one document.' },
    doc_id: { type: 'string', description: 'With collection: the document to get / set / update / delete / str_replace.' },
    path: { type: 'string', description: 'collection/doc_id, instead of the two.' },
    data: { type: 'object', additionalProperties: true, description: "set / update: the document's fields." },
    file_path: { type: 'string', description: 'set / update: a JSON file holding the fields, instead of data.' },
    // No type: a sha256 string, or null.
    if_match: {
      description: 'set / update / delete / str_replace: the sha256 get returned (write only if unchanged), null (only if it does not exist) or "*" (replace whatever is there).',
    },
    field: { type: 'string', description: 'str_replace: the text field, as a dot path (body, notes.text).' },
    old: { type: 'string', description: 'str_replace: the passage to replace; it must occur exactly once.' },
    new: { type: 'string', description: 'str_replace: the passage that replaces it.' },
    where: {
      type: 'array',
      items: { type: 'object', additionalProperties: true },
      description: 'query: [{field, op, value}], all must hold. op: ==, !=, <, <=, >, >=, in, not-in (up to 30 values), array-contains.',
    },
    order_by: { type: 'object', additionalProperties: true, description: 'query: {field, dir: "asc" | "desc"}.' },
    limit: { type: 'integer', description: 'list / query: how many documents (default 100, at most 1000).' },
    cursor: { type: 'string', description: 'list / query: the next_cursor of the previous page.' },
    out_file: { type: 'string', description: 'get / list / query: write the result to this JSON file (absolute, or relative to the workspace) and return only its path and counts.' },
    writes: {
      type: 'array',
      items: { type: 'object', additionalProperties: true },
      description: 'batch: [{op: set|update|delete|str_replace, path | collection+doc_id, data | file_path, if_match?, field?, old?, new?}], at most 500.',
    },
  },
  required: ['action', 'url'],
};

const COMMENTS_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: COMMENTS_ACTIONS, description: 'What to do: read, reply, resolve, reopen or wait.' },
    url: { type: 'string', description: 'The artifact (open-artifacts://artifact/<id>). wait: optional.' },
    thread_id: { type: 'string', description: 'read / reply / resolve / reopen: the full thread ID (after ";thread=" in the message), the thread\'s number as "#12" (its pin shows it), a unique prefix of at least three characters, or a Request ID ("ask_…") for reply.' },
    text: { type: 'string', description: 'reply: the answer.' },
    resolve: { type: 'boolean', description: 'reply: resolve the thread too.' },
    all: { type: 'boolean', description: 'read: resolved threads too.' },
    since: { type: 'string', description: 'read: only threads with a message at or after this time (ISO 8601).' },
    acknowledge_duplicate: { type: 'boolean', description: 'reply: send the same text as your last reply in this thread again, on purpose.' },
    timeout_ms: { type: 'number', description: 'wait: how long (default 600000).' },
  },
  required: ['action'],
};

/** The tools' argument schemas (JSON Schema). */
export const TOOL_SCHEMAS: Record<ToolName, ToolInputSchema> = {
  Artifact: ARTIFACT_SCHEMA,
  ArtifactData: DATA_SCHEMA,
  ArtifactComments: COMMENTS_SCHEMA,
};

/** The tools' descriptions: what each action does and when to use it. Argument details are in the schemas. */
export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  Artifact: [
    'Make and change artifacts: typed folders of files that open as live pages the person can view, edit, comment on and export. Actions:',
    '- quickstart {intent, type?}: call first for a new artifact. With type (or an intent that names a type exactly) it returns the call that creates it, the steps for this app and similar artifacts that already exist; with any other intent it returns the catalog, one line per installed template and type: choose one and call quickstart again with its type.',
    '- list {scope: "mine" | "all" | "types" | "folders", type?, query?}: find existing artifacts (each with its library_folder when it is in one), the installed types, or the person\'s library folders.',
    "- publish {type_url, title, folder?, open?}: create an artifact; the result carries its root folder and the type's instructions. publish {url, files, if_match?, check?}: write files when you have no file tools of your own. A page artifact also takes capabilities (on create or write): the runtime capabilities its page may use.",
    '- move {url, library_folder, from?}: file an artifact in a library folder (fld_..., from list scope "folders"), or at the top level ("top"). Only when the person asks.',
    "- read {url, path? | paths?, limit?, cursor?}: the artifact's record, files and actions, or some of its files with their sha256 (file listings page with limit and cursor). With at: the files as that version left them. read {type_url}: a type's instructions, before creating; with path (reference/<file>), one of the reference files those instructions name.",
    '- history {url, all?}: its versions, newest first, as the page\'s History panel numbers them: who changed which files when, notes, restores. open marks a newest version its author may still add to. A doc or a Sheet keeps its versions its own way.',
    '- open {url, panel?}: show it to the person in the computer\'s browser (or the app, when it shows pages), once its content is written. When your app has a built-in browser, open view_url there instead. panel "share" or "export" opens its Share panel or Export tab for them.',
    "- call {url, name, args?}: run one of the type's actions (check, upload, ...). A long one answers {task, pending: true}; its result comes later as a message.",
    '- adopt {url | folder}: take over an artifact, or add an existing folder. Only when the person asks.',
    '- import {source}: make a local copy of an artifact shared to the web, from its copy link (https://…/a/<id>/copy) or its page link, or of a design canvas, a slide deck, a design system or a page shared on claude.ai (https://claude.ai/artifact/<id>), as an artifact of that type (design, slides, design-system or page).',
    "- share {url}: whether it is shared on the local network, and its links. Use cloud to publish to an authorized site, or open the Share panel for the person.",
    '- delete {url}: forget an artifact; its folder stays. Only when the person asks.',
  ].join('\n'),
  ArtifactData:
    'Read and write the document store of an artifact whose type keeps one (its instructions say so). get, list and query read documents with their sha256; set, update, delete, str_replace and batch write them. update merges fields, and {"__delete__": true} removes one; str_replace changes one passage of a long text field. Replacing or deleting an existing document needs if_match: the sha256 you read, or "*". Your writes show live on open pages.',
  ArtifactComments:
    'Comments and Ask-pane requests the person leaves on their artifact\'s page, kept on this computer (no outside service). read lists the threads, each with its stable number n (#12 on its pin); a message the person drew on carries annotation: marks in the artifact\'s own units (space), the things they touch (targets), and picture, the path of a PNG in the artifact folder with the marks on it (on this computer, open it with your file tools). reply answers one (thread_id is after ";thread=" in the message, the thread\'s "#12", or a Request ID "ask_…" from the Ask pane), with resolve: true when a comment thread is done; resolve and reopen change a thread\'s state. A thread or request sent to you is the person asking for your answer in it, so replying there is what they asked for. Answer only threads or requests sent to you, in one or two lines. wait blocks until the next message for this session: use it only when nothing else can wake you.',
};

/**
 * The tools' MCP annotations while every type is on this computer. All three then work only on this computer's
 * artifact folders, so none is open-world: an app's approval check (Cursor's auto-review) would otherwise take a
 * comment reply for a write to an outside service. With a remote type installed, {@link toolDefinitions} says
 * `openWorldHint: true` for the tools whose calls reach it.
 */
export const TOOL_ANNOTATIONS: Record<ToolName, ToolAnnotations> = {
  Artifact: { title: 'Artifact', openWorldHint: false },
  ArtifactData: { title: 'Artifact data', openWorldHint: false },
  ArtifactComments: { title: 'Artifact comments', destructiveHint: false, openWorldHint: false },
};

/**
 * What each action of each tool does (design 6.3): `read` only looks, `write` changes an artifact, `ui` changes what
 * the person sees, `remove` deletes or takes over, `person` is the person's own decision (sharing). A harness's
 * approval check and its profile's `policy.confirm` go by this table; a type's own actions (`Artifact call`) carry
 * their `effect` instead, wherever they are listed.
 */
export const TOOL_ACTION_KINDS: Record<ToolName, Record<string, ActionKind>> = {
  Artifact: { quickstart: 'read', list: 'read', read: 'read', history: 'read', publish: 'write', move: 'write', call: 'write', import: 'write', open: 'ui', delete: 'remove', adopt: 'remove', share: 'person' },
  // `delete` removes one document inside the artifact (an element of a board): an edit, not removing the artifact.
  ArtifactData: { get: 'read', list: 'read', query: 'read', set: 'write', update: 'write', str_replace: 'write', batch: 'write', delete: 'write' },
  ArtifactComments: { read: 'read', wait: 'read', reply: 'write', resolve: 'write', reopen: 'write' },
};

/** The kind of one tool call (`Artifact {action: "list"}` is `read`); `publish` when the action is left out. */
export function actionKindOf(tool: ToolName, action: string | undefined): ActionKind | null {
  return TOOL_ACTION_KINDS[tool]?.[action || (tool === 'Artifact' ? 'publish' : '')] ?? null;
}

/**
 * The actions of each tool that send an artifact's data to its type's address when that type is remote (design 18.2):
 * `Artifact` `open` (the open request: id, title, language) and `publish` creating one (it opens the page), `call`
 * (the arguments) and `share`; every `ArtifactData` action (the type's server keeps the documents); the
 * `ArtifactComments` actions but `wait`. Reading a type's action list (`read`, `adopt`) asks the type's address but
 * sends nothing about an artifact.
 */
export const TOOL_REMOTE_ACTIONS: Record<ToolName, readonly string[]> = {
  Artifact: ['publish', 'open', 'call', 'share'],
  ArtifactData: ['get', 'list', 'query', 'set', 'update', 'str_replace', 'batch', 'delete'],
  ArtifactComments: ['read', 'reply', 'resolve', 'reopen'],
};

/**
 * Tool definitions in MCP shape, with each action's kind and the actions that leave this computer for a remote type.
 * `remote`: which installed, enabled types are remote: `any` (some type is), `actions` (one of them answers actions,
 * so its documents and comments are there too), `media` (a media source set up here sends what it is given to a
 * service: Artifact's `call media` does), `networkSharing` (the person delegated sharing and this network can share:
 * Artifact's `share` takes `lan` and `role`). Without it, as when every type is local.
 */
export function toolDefinitions(remote: { any: boolean; actions: boolean; media?: boolean; networkSharing?: boolean } = { any: false, actions: false }): ToolDefinition[] {
  return (Object.keys(TOOL_SCHEMAS) as ToolName[]).map((name) => {
    const sharing = name === 'Artifact' && remote.networkSharing;
    // A media source that sends its input off this computer makes Artifact's `call media` reach the open world too.
    const open = name === 'Artifact' ? remote.any || remote.media === true || sharing : remote.actions;
    const schema = TOOL_SCHEMAS[name];
    return {
      name,
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: sharing ? {
        ...schema,
        properties: {
          ...schema.properties,
          lan: { type: 'boolean', description: 'share: true opens an invitation on this network, false stops network sharing. Only on request.' },
          role: { type: 'string', enum: ['viewer', 'commenter', 'editor'], description: 'share with lan true: the requested invitation (default viewer).' },
        },
      } : schema,
      annotations: open ? { ...TOOL_ANNOTATIONS[name], openWorldHint: true } : TOOL_ANNOTATIONS[name],
      actions: TOOL_ACTION_KINDS[name],
      remoteActions: [...TOOL_REMOTE_ACTIONS[name]],
    };
  });
}

/** Tool definitions in MCP shape, with each action's kind, as when every installed type is on this computer. */
export const TOOL_DEFINITIONS: ToolDefinition[] = toolDefinitions();
