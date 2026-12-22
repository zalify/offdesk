/**
 * The Shell: the daemon's page at `/a/<id>` that frames an artifact page
 * and draws the shared top bar (title, comments, share, export, ask agent).
 *
 * Three `postMessage` protocols meet in it, each message keyed by its `openArtifacts` field:
 *
 * - **chrome** (Shell ⇄ artifact page, in the iframe named
 *   {@link SHELL_FRAME_NAME}): the page reports what it can do and answers
 *   commands. The page side is `connectShell()` in `@openartifactsai/runtime`.
 * - **capability broker** (also Shell ⇄ page): `window.openartifacts`
 *   calls travel to the Shell, which runs them against the page's backend
 *   and answers. This is the design of frame runtime
 *   (`__frame_cap*` messages): the page asks for a capability
 *   (`cap_want` → `cap_grant`, with per-capability config so some methods
 *   need no round trip), calls it (`cap` → `cap_r`), the Shell can ask for
 *   more time (`cap_ack`), pushes events (`cap_ev`), and cuts calls that a
 *   restarted broker may never have run (`cap_rewired`, keyed by `gen`).
 *   A page whose Shell does not answer `cap_want` falls back to its own
 *   backend, so older Shells keep working.
 * - **host** (Shell ⇄ the host app that embeds the Shell, e.g. a harness's
 *   own artifact pane): the host offers sessions and a toolbar; the Shell
 *   asks it to start or open sessions. The daemon's home page speaks the
 *   same protocol with `home_hello` and `home_ready` ({@link HomeToHost}).
 * - **embed** (a framed Shell ⇄ the page artifact that shows it inside one of
 *   its elements, {@link SHELL_PARAMS.embed} on the Shell's address): the
 *   page gives the artifact its input (`embed_input`), and hears its height
 *   (`embed_size`) and messages (`embed_emit`); the Shell passes them between
 *   that page and its own page frame.
 *
 * Messages only go to, and are only accepted from, the origin each side
 * named.
 *
 * Before the rename the field was `openArtifact`: a peer that may be older (a host page on an older `harness-kit`, a
 * page served by a type server on an older `server-sdk`) gets both fields, and a message with only the older one is
 * read as if it had the new one (`withLegacyEnvelope` and `adoptLegacyEnvelope` in `legacy-wire.ts`).
 */

import type { SampleStreamEvent } from './sample.ts';
import type { SiteMediaEvent } from './media-site.ts';
import { adoptLegacyEnvelope } from './legacy-wire.ts';
import { ARTIFACT_ID } from './refs.ts';

/** Path of the daemon's Shell page for an artifact: `/a/<id>`. */
export function shellPath(id: string): string {
  return `/a/${encodeURIComponent(id)}`;
}

/** Name of the iframe the Shell puts the artifact page in. */
export const SHELL_FRAME_NAME = 'open-artifacts-shell';

/** URL parameters the Shell adds to the page URL. */
export const SHELL_PARAMS = {
  /** The Shell's origin. */
  shell: 'open_artifacts_shell',
  /** The artifact id. */
  id: 'open_artifacts_id',
  /** A comment thread to open on load. */
  comment: 'comment',
  /** A panel of the Shell to open on load: `share` (the Share panel) or `export` (its Export tab). */
  panel: 'panel',
  /**
   * `1`: a page artifact shows this Shell inside one of its elements (an embed). The framed Shell opens its embed
   * channel to the page that frames it (`embed_input`, `embed_size`, `embed_emit`) and passes the parameter on to its
   * page.
   */
  embed: 'open_artifacts_embed',
} as const;

/**
 * Slide links use stable ids. Earlier versions used a one-based page number.
 * `.only` after an id opens that slide on its own, every build shown; the page
 * reports where it is as `.only.<position>.<count>`.
 */
export const SLIDE_FRAGMENT = /^#slide-(?:~[A-Za-z0-9_-]{1,64}(?:\.only(?:\.[0-9]{1,4}\.[0-9]{1,4})?)?|[0-9]{1,4})$/;

/**
 * Another page frames a deck at this fragment to show it read only, one
 * slide at a time with a pager, and without the Shell's bar.
 */
export const INLINE_VIEW_FRAGMENT = '#view-inline';
export const DASHBOARD_PIECES = '#view-pieces';

/** A dashboard card or tab. The two embedded view modes are never content ids. */
export function isDashboardAnchor(hash: string): boolean {
  return hash !== INLINE_VIEW_FRAGMENT && hash !== DASHBOARD_PIECES && PAGE_FRAGMENT.test(hash);
}

/** An element of a whiteboard: `#element=<element id>`. The board shows it when opened at this fragment. */
export const ELEMENT_FRAGMENT = /^#element=(?!\.{1,40}$)[A-Za-z0-9_.~:@+-]{1,40}$/;

/** A group of a whiteboard: `#group=<group id>`. The board shows the whole group when opened at this fragment. */
export const GROUP_FRAGMENT = /^#group=(?!\.{1,40}$)[A-Za-z0-9_.~:@+-]{1,40}$/;

/** A page of a whiteboard: `#page-<page id>`. The board opens that page when opened at this fragment. */
export const BOARD_PAGE_FRAGMENT = /^#page-[a-z][a-z0-9]{0,23}$/;

/**
 * A readable place on a design canvas: `#page-<id>`, `#artboard-<name>`, `#play-<name>` or `#preview-<name>`, the name
 * encoded.
 */
export const DESIGN_PLACE_FRAGMENT = /^#(?:page|artboard|play|preview)-[^=&#\s]{1,400}$/;

/**
 * One artboard of a design canvas: `#artboard-<name>`, `#play-<name>` or `#preview-<name>`. A canvas framed by another
 * page at one shows that artboard alone, read-only (the Shell adds `design_view=part` to the editor's address).
 */
export const DESIGN_PART_FRAGMENT = /^#(?:artboard|play|preview)-[^=&#\s]{1,400}$/;

/**
 * A preview of one artboard: `#preview-<name>` shows that artboard alone, read-only, with no bar or editor controls,
 * also at the top level (a link or QR code opened on a phone). An interactive artboard plays there.
 */
export const DESIGN_PREVIEW_FRAGMENT = /^#preview-[^=&#\s]{1,400}$/;

/** A moment of a motion film: `#t<seconds>`, or `#watch-t<seconds>` to watch from there. The film opens at it. */
export const MOMENT_FRAGMENT = /^#(?:watch-)?t\d{1,6}(?:\.\d{1,3})?$/;

/** A film can open a page, a version, watch mode or a specific frame. */
export const FILM_PLACE_FRAGMENT = /^#(?:(?:page|version)-[a-z][a-z0-9]{0,15}(?:-(?:watch|(?:watch-)?t\d{1,6}(?:\.\d{1,3})?))?|watch|(?:watch-)?t\d{1,6}(?:\.\d{1,3})?)$/;

/**
 * A view of a page artifact, `#<name>` in letters, digits and `._~-`. The names the Shell uses itself (`comment-…`,
 * `sidebar`, `settings`, `customize`, `upgrade`, `downloads`) are not a page's.
 */
export const PAGE_FRAGMENT = /^#(?!comment-)(?!(?:sidebar|settings|customize|upgrade|downloads)$)[A-Za-z0-9._~-]{1,128}$/;

/** A Docs tab, optionally followed by a block id or heading slug in that tab. */
export const DOC_FRAGMENT = /^#[0-9a-f]{8}-[0-9a-f]{4}(?:\.[^\s#]{1,500})?$/;

/**
 * Why a page server could not show a framed page: the artifact is `not_open` there any more (its address is stale,
 * e.g. the server restarted), or this visitor is `not_granted` it.
 */
export const FRAME_DENIED_REASONS = ['not_open', 'not_granted'] as const;
export type FrameDeniedReason = (typeof FRAME_DENIED_REASONS)[number];

/** Version of the chrome protocol. */
export const CHROME_PROTOCOL = 1;

/** The longest the Shell keeps its cover up for a page that reported `ready: false`, ms. */
export const CHROME_READY_TIMEOUT_MS = 10_000;

// ---- chrome: Shell ⇄ page ----------------------------------------------------------------------------------------

/**
 * The page's save state. `saving`: edits are on their way, including edits still waiting out the page's write debounce
 * (the Shell shows "Saving…" only when it lasts). `unsaved`: the page could not save them (the Shell shows a failure,
 * with a retry when the page offers `save_now`); never send it for edits that are merely waiting. `waiting`: edits are
 * kept on the page because they cannot be saved just now (the store is out of reach, the browser is offline); the page
 * says why in {@link ChromeReport.savedWhy}.
 */
export type ChromeSaved = 'saved' | 'saving' | 'unsaved' | 'reconnecting' | 'readonly' | 'waiting';

/** Why a page action or export format is disabled. */
export type ChromeWhy = 'older_version' | 'agent_working' | 'draft_open' | 'comments_on' | 'needs_agent' | 'unsaved' | 'other';

/**
 * A page action the Shell offers (its menu, its save indicator). Built-in
 * ids the Shell names itself: `save_now`, `open_find`, `undo`, `redo`,
 * `edit_page`, `use_page`, `comment_selection`, `open_page_list`,
 * `hand_off_code`; `chat_toggle` is not shown (the Shell has Ask).
 * Other ids show `label`.
 */
export interface ChromeAction {
  /** `^[a-z][a-z0-9_-]{0,31}$` */
  id: string;
  label?: string;
  disabled?: boolean;
  why?: ChromeWhy;
}

/** An export format the Shell lists in its Export tab (run with `export_format`). */
export interface ChromeFormat {
  /** `^[a-z0-9]{1,8}$`, e.g. `pdf`, `pptx`, `png`. */
  format: string;
  label?: string;
  description?: string;
  disabled?: boolean;
  why?: ChromeWhy;
  /** Why it is disabled, in the page's own words (at most 160 characters); wins over `why`. */
  disabledReason?: string;
  /** The page asks the person for options before exporting. */
  interactive?: boolean;
  /** The row opens something first (a dialog) instead of downloading at once: a chevron for the download arrow. `interactive` shows it too. */
  more?: boolean;
  /**
   * Kinds of the format (e.g. one slide or all; at most 16); each is its own entry, shown as `<label> · <variant label>`,
   * so a variant's label leaves out the format's name. A variant's `description` (at most 160 characters) replaces the
   * format's on its row.
   */
  variants?: { id: string; label?: string; description?: string; disabled?: boolean; disabledReason?: string }[];
}

/**
 * What the Shell draws for the page, sent with `chrome_hello`. A page whose
 * Shell draws `saved` hides its own save badge; one whose Shell does not
 * (an older Shell sends no `draws`) keeps drawing it.
 */
export type ChromeDraw = 'saved' | 'actions' | 'formats' | 'shareNotice' | 'peers';

/** What the Shell draws, in the order it sends them. */
export const CHROME_DRAWS: readonly ChromeDraw[] = ['saved', 'actions', 'formats', 'shareNotice', 'peers'];

/** A {@link ChromePeer} key: the peer's id in the page's room. */
export const CHROME_PEER_KEY = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Most peers a report lists. */
export const MAX_CHROME_PEERS = 24;

/** The largest value either side of a {@link ChromeToastPlace} takes, px: larger ones are cut to it. */
export const MAX_TOAST_PLACE = 9999;

/**
 * Where the Shell's own toasts go over the page: under the column the page keeps its notices and its toasts in, so
 * they cover neither those nor the page's controls. Whole CSS pixels, measured in the frame: `top` from its top edge
 * (the column's foot, a gap below its last notice or toast), `end` from its end edge (the right in a left-to-right
 * page) to the column's end side.
 */
export interface ChromeToastPlace {
  top: number;
  end: number;
}

/**
 * Someone else viewing the artifact, as the page knows them (another tab
 * of the viewer's own counts too). The Shell draws them beside History and
 * Share; where the page offers following (`following` in the report), each
 * has Follow, or Stop while this view follows them.
 */
export interface ChromePeer {
  /** The peer's key ({@link CHROME_PEER_KEY}), e.g. its room peer id: what `follow` names. */
  key: string;
  /** The name to show (at most 80 characters). */
  name: string;
  /** Their colour on the page (`#rrggbb`), e.g. of their selection. */
  color?: string;
  /** Another view (tab) of the viewer themself. */
  self?: boolean;
  /** They follow this view. */
  followsYou?: boolean;
}

/**
 * What became of an `export_format` request:
 * `started` (the page took it), `done` (the file was saved), `busy`
 * (another export is running, or the last was under 250 ms ago),
 * `unsupported` (the format or variant is not offered, or is disabled),
 * `declined` (the page refused or the person cancelled), `failed`.
 */
export type ChromeExportState = 'started' | 'done' | 'busy' | 'unsupported' | 'declined' | 'failed';

/**
 * What became of a `rename` that carried a `request`: `done` (the title is saved, or already was the title),
 * `refused` (this person may not rename the artifact), `failed` (it was not saved; trying again may work).
 */
export type ChromeRenameState = 'done' | 'refused' | 'failed';

export const CHROME_REQUEST = /^[A-Za-z0-9_-]{16,64}$/;

// ---- clipboard relay: page → Shell -------------------------------------------------------------------------------

/**
 * Formats the Shell writes to the clipboard for the page. A browser that
 * keeps the clipboard from framed pages (whatever the frame's `allow`) still
 * lets the top window write it right after a press in the frame; the page then
 * sends `clipboard_write` and the Shell writes in its place.
 */
export const CLIPBOARD_TYPES: readonly string[] = ['text/plain', 'text/html', 'image/png', 'image/svg+xml'];

/** A `clipboard_write` id. */
export const CLIPBOARD_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Largest clipboard content, all formats together, the Shell writes for the page. */
export const MAX_CLIPBOARD_BYTES = 64 * 1024 * 1024;

/** The tools of comment mode: picking a place (`pick`), then the marks: pen, shapes, a numbered step and text. */
export type AnnotateTool = 'pick' | 'pen' | 'rect' | 'ellipse' | 'arrow' | 'line' | 'step' | 'text';

/** Every {@link AnnotateTool}, for checking one read from outside. */
export const ANNOTATE_TOOLS: readonly AnnotateTool[] = Object.freeze(['pick', 'pen', 'rect', 'ellipse', 'arrow', 'line', 'step', 'text'] as const);

/** What the page reports to the Shell. Every part is optional. */
export interface ChromeReport {
  /**
   * `false`: keep the Shell's loading cover over the page while it opens (it is still restoring its view); `true` or
   * left out: show it. Only a document not shown yet stays covered: once shown, `false` is ignored until the frame
   * loads a new document. A page that never sends `false` shows on its first report, as before. The Shell shows the
   * page anyway after {@link CHROME_READY_TIMEOUT_MS}, so a page that stops answering cannot keep it covered.
   */
  ready?: boolean;
  /** Current document title in a type-server shell. */
  title?: string;
  /**
   * `unread`: the viewer has comment news they have not looked at yet (a new thread or reply by someone else); the
   * Shell marks its comments button. Left out where the page does not keep track.
   *
   * `listOnly`: the comments button only shows and hides the comments list (pressed while it is open), with no menu
   * beside it: the page has no comment mode for the bar to turn on.
   *
   * `blocked`: why nothing can be commented on just now (`older_version`: an earlier version is shown); the Shell
   * disables its comments button and says why.
   *
   * `viewOnly`: the viewer may read the comments but not write them (view-only access); the Shell disables its
   * comments button and the menu beside it, saying why.
   *
   * `pins`: whether the page's comment pins show outside comment mode, for a page that lets them be hidden; the Shell
   * then offers Show / Hide comment pins, sending `comment_pins`. `pinsHeld`: why that waits just now, a comment
   * being written (`writing`) or a change to the comments on its way (`saving`).
   *
   * `annotate`: comment mode offers the mark tools (pen, shapes, text) as well as picking a place, so the Shell says
   * "Comment or mark" on its button. Left out: picking only.
   */
  comments?: { available: boolean; on: boolean; open: boolean; count: number; pageButton: boolean; unread?: boolean; listOnly?: boolean; blocked?: ChromeWhy; viewOnly?: boolean; pins?: 'shown' | 'hidden'; pinsHeld?: 'writing' | 'saving'; annotate?: boolean };
  agent?: { available: boolean; listening: boolean; busy: boolean };
  /** The page has a version history panel. */
  history?: boolean;
  /** The page can be shared. */
  share?: boolean;
  /** The page is currently shared on the LAN. */
  shareOn?: boolean;
  /** The page has export items (fetched with the `exports` command). */
  exports?: boolean;
  /** Save state; absent while the page has none (loading, or nothing to save). */
  saved?: ChromeSaved;
  /** Why edits wait (with `saved: 'waiting'`; at most 300 characters): the Shell shows it on its save state and reads it out. */
  savedWhy?: string;
  /** Leaving now loses work: the Shell asks before closing. */
  leaveLosesWork?: boolean;
  /** Page actions (at most 18). */
  actions?: ChromeAction[];
  /**
   * Export formats (at most 8, each with at most 16 variants). A Shell that
   * draws `formats` lists these and runs them with `export_format`; older
   * Shells use `exports`. The Shell adds the whole folder as a zip after
   * them (`artifact.archive`) on any page that is not read-only.
   */
  formats?: ChromeFormat[];
  /** A warning shown in the Share panel (at most 2000 characters). */
  shareNotice?: {
    text: string;
    tone: 'warning';
    /** An optional way to review the draft or data sources before sharing. */
    action?: { id: 'publish' | 'sources'; label: string };
  };
  /** `false`: the page is empty, so there is nothing to export yet. */
  hasContent?: boolean;
  /** Who else views the artifact (at most {@link MAX_CHROME_PEERS}); absent where the page does not know. */
  peers?: ChromePeer[];
  /**
   * The page offers following someone's view (the Shell sends `follow`):
   * the key of the peer this view follows, or `null` for nobody. Absent
   * where the page does not offer it.
   */
  following?: string | null;
  /** Present when the viewer may invite the others to follow. */
  leading?: boolean;
  /**
   * Where the Shell puts its own toasts while the page shows: they stack down from there, as wide as the page's (see
   * {@link ChromeToastPlace}). `null` or absent: the Shell keeps them in its corner. A side past
   * {@link MAX_TOAST_PLACE} is cut to it; a negative side, or one that is not a finite number, counts as no place.
   */
  toastPlace?: ChromeToastPlace | null;
}

/** One export entry shown by the Shell's Export tab. */
export interface ChromeExportItem {
  label: string;
  description?: string;
  disabled?: boolean;
  /** Why it is disabled, in the page's words. */
  disabledReason?: string;
  /** Asks something first instead of downloading at once (a chevron). */
  more?: boolean;
}

/** Commands the Shell sends to the page. */
export type ChromeCommand =
  | { cmd: 'goto_doc'; hash: string }
  | { cmd: 'goto_sheet'; page: string }
  | { cmd: 'goto_slide'; hash: string }
  /** A whiteboard shows the element with this id. */
  | { cmd: 'goto_element'; id: string }
  /** A whiteboard shows every element of the group with this id. */
  | { cmd: 'goto_group'; group: string }
  /** A whiteboard opens the page with this id. */
  | { cmd: 'goto_board_page'; page: string }
  /** Open a Motion page, version, or moment named by a {@link FILM_PLACE_FRAGMENT}. */
  | { cmd: 'goto_moment'; hash: string }
  /** A design canvas shows a place: a {@link DESIGN_PLACE_FRAGMENT}, or a page as `#page=<id>`. */
  | { cmd: 'goto_design'; hash: string }
  /** A page or dashboard shows the view its fragment names ({@link PAGE_FRAGMENT}). */
  | { cmd: 'goto_anchor'; hash: string }
  /** Comment mode on or off; `tool` picks the mark tool it starts with, on a page that reports `comments.annotate`. */
  | { cmd: 'comments_mode'; on?: boolean; anchor?: string; tool?: AnnotateTool }
  | { cmd: 'comments_list'; open?: boolean }
  /** Shows or hides the page's comment pins outside comment mode (a page that reports `comments.pins`). */
  | { cmd: 'comment_pins'; show: boolean }
  | { cmd: 'history' }
  | { cmd: 'exports'; id: string }
  | { cmd: 'export'; label: string }
  /** Runs a declared, enabled action. */
  | { cmd: 'action'; id: string }
  /**
   * Renames the artifact, for a page that keeps its own title (one that declares the `rename_doc` action): the Shell's
   * Edit details sends the new title here instead of to the library. With a `request` ({@link CHROME_REQUEST}) the
   * page answers with `chrome_rename` once the title is saved or not, and leaves saying so to the Shell.
   */
  | { cmd: 'rename'; title: string; request?: string }
  /**
   * Exports a declared format (and variant). `request` matches
   * {@link CHROME_REQUEST}; the page answers with `chrome_export`.
   */
  | { cmd: 'export_format'; request: string; format: string; variant?: string }
  /**
   * Follows the view of the peer with this key (one the report lists), or
   * stops following with `null`. Only sent where the report has `following`.
   */
  | { cmd: 'follow'; key: string | null }
  | { cmd: 'lead'; on: boolean }
  | { cmd: 'share_notice'; action: 'publish' | 'sources' };

// ---- capability broker: page → Shell → backend ------------------------------------------------------------------

/** Version of the capability broker protocol. */
export const CAP_PROTOCOL = 1;

/** Capability names: lower-case, like `__frame_cap_want` check. */
export const CAP_NAME = /^[a-z][a-z0-9]{0,23}$/;

/** Message of a call the Shell refuses because it was sent under an older `gen`. */
export const STALE_MESSAGE = 'not run: the artifact was updated';

/**
 * Message of a call cut by `cap_rewired`. The call may or may not have
 * reached the backend, so the page must re-read before retrying a write.
 */
export const REWIRED_MESSAGE = 'may not have run: the artifact was updated before this call was answered';

/** A rejected call, as `ArtifactError` fields. */
export interface CapError {
  code: string;
  message: string;
  /** Conflicting paths of a `conflict`. */
  paths?: unknown[];
  /** Whether trying the same call again may work (`mcp`). */
  retryable?: boolean;
}

/** Capability messages, Shell → page. */
export type CapToPage =
  /**
   * The answer to `cap_want`. `ok: false`: this view may not use the
   * capability (`use()` resolves to `null`). `config` carries what the page
   * may know without asking again (the artifact id, the viewer).
   */
  | { openArtifacts: 'cap_grant'; cap: string; ok: boolean; gen: number; config?: Record<string, unknown> }
  /** The answer to `cap`: a result or an error. */
  | { openArtifacts: 'cap_r'; id: string; result?: unknown; error?: CapError }
  /** The call is alive but slow (consent, a large upload): suspend its timeout. */
  | { openArtifacts: 'cap_ack'; id: string }
  /** An event of a granted capability (`artifact`/`files`, `agent`/`status`, `room`/`peers`). */
  | { openArtifacts: 'cap_ev'; cap: string; event: string; data: unknown }
  /**
   * The broker was rewired (a new backend, a new page base): calls sent
   * under another `gen` will not be answered and reject with
   * {@link REWIRED_MESSAGE}. `caps`, when present, lists the capabilities
   * the broker still serves; pending calls to any other are cut too.
   */
  | { openArtifacts: 'cap_rewired'; gen: number; caps?: string[] };

/** Capability messages, page → Shell. */
export type CapToShell =
  /**
   * Asks for a capability. `base` is the page's own API base (its directory
   * URL); the Shell only uses it when it is on the page frame's origin.
   */
  | { openArtifacts: 'cap_want'; cap: string; protocol: number; base: string }
  /**
   * A call. Sent with `includeUserActivation` where the browser supports it,
   * so the Shell can tell a click from a script (agent turns need a click).
   */
  | { openArtifacts: 'cap'; id: string; cap: string; method: string; args: unknown[]; gen: number };

/** Shell → page. */
export type ShellToPage =
  /**
   * `draws`: what this Shell draws for the page (absent from older Shells).
   * `clipboard`: the Shell takes `clipboard_write` (absent from older Shells).
   * `theme`: the embedding host's colour scheme, when it gave one: the page follows it (`data-theme` on its root).
   * `sidebar`: the embedding host has a sidebar beside the artifact, shown (`true`) or hidden (`false`); absent when it
   * has none or did not say. Sent again when that changes; the page may ask with `host_sidebar`.
   */
  | { openArtifacts: 'chrome_hello'; draws?: ChromeDraw[]; clipboard?: boolean; theme?: HostTheme; sidebar?: boolean }
  | ({ openArtifacts: 'chrome_cmd' } & ChromeCommand)
  /** Files of the artifact changed on disk (agent writes). */
  | { openArtifacts: 'files_changed'; paths: string[] }
  /** What became of a `clipboard_write`: written, or the reason it was not. */
  | { openArtifacts: 'clipboard_done'; id: string; error?: string }
  /**
   * The answer to `sample_permission`: the page's `sample` permission after the person answered (`request`), or `null`
   * once the AI models panel opened (`manage`) or when this Shell cannot ask.
   */
  | { openArtifacts: 'sample_permission_r'; id: string; state: SamplePermissionState | null }
  /**
   * On a site that answers `sample` with the viewer's own key ({@link SiteSampleConfig}): one event of a
   * `sample_call` the Shell runs. `sample` gets the call's events as the local stream carries them, ending with `done`
   * or `error`; every other method gets one `result` (or an `error` event).
   */
  | { openArtifacts: 'sample_ev'; id: string; ev: SampleStreamEvent | { t: 'result'; value: unknown } }
  /**
   * On a site that makes media ({@link SiteMediaConfig}): one event of a `media_call` the Shell runs. A call ends with
   * `made` (the files as bytes, which the inner shell stores through its frame) or `error`.
   */
  | { openArtifacts: 'media_ev'; id: string; ev: SiteMediaEvent }
  /**
   * Page translation, into `target` (a language tag: the viewer's). `probe` asks what language the page is in and
   * whether it can be translated (answered with a `translate_status` that has `usable`); `translate` translates it,
   * with the Shell's translator when `engineHost` (the page then sends its text as `translate_text`); `revert` puts
   * the page's own words back.
   */
  | { openArtifacts: 'translate'; action: 'probe' | 'translate' | 'revert'; target: string; engineHost?: boolean }
  /** The answer to a `translate_text`: the texts translated, in order, or why not (`cap`: no more for this page). */
  | { openArtifacts: 'translate_text_r'; id: number; texts?: string[]; error?: string }
  /**
   * An embedded Shell's ({@link SHELL_PARAMS.embed}): what the page that embeds the artifact gives it (JSON, or `null`),
   * on each `embed_input` the Shell takes and again after each load of the page frame. Only a page artifact's inner
   * shell reads it.
   */
  | { openArtifacts: 'embed_input'; input: unknown }
  /**
   * On a site, about an embed the Shell draws over the page ({@link EmbedOverlayMessage}), for the inner shell to pass
   * on to the page: the framed Shell said hello (`hello`), the embedded page's height (`size`) and message (`emit`), the
   * Shell will not draw it (`refused`, with a reason: `too_many`, `self`, `bad_call`), or a wheel or touch scroll over
   * it, for the page to scroll by (`scroll`, px).
   */
  | EmbedEvent
  | CapToPage;

/**
 * A box in a window's viewport, px: an embed's element on a site (`embed_place`), in the inner shell's viewport when
 * the inner shell sends it.
 */
export interface EmbedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What the Shell tells a site's inner shell about an embed it draws over the page (`key`: the inner shell's name for
 * it). See {@link ShellToPage}.
 */
export type EmbedEvent =
  | { openArtifacts: 'embed_event'; key: string; event: 'hello' }
  | { openArtifacts: 'embed_event'; key: string; event: 'size'; height: number | null }
  | { openArtifacts: 'embed_event'; key: string; event: 'emit'; data: unknown }
  | { openArtifacts: 'embed_event'; key: string; event: 'refused'; reason: string }
  | { openArtifacts: 'embed_event'; key: string; event: 'scroll'; dx: number; dy: number };

/**
 * A site's inner shell, for a page that shows another artifact of the site in one of its elements: on a site the page
 * cannot frame the app origin, so the Shell draws that artifact's Shell itself, over the page, where the element is.
 *
 * - `embed_frame`: draw artifact `id` (of `type`, called `title`) at `part` (`''` or a `#…` fragment), view-only
 *   unless `editable`, in the colour scheme `scheme`, with the page's `input`. Sent again when the scheme or input
 *   changes; another id, part or editable replaces the frame.
 * - `embed_place`: where the element is (`rect`) and the part of it that shows (`clip`, `null`: none), in the inner
 *   shell's viewport; `inert`: the page is in comment mode, and the embed takes no pointer.
 * - `embed_drop`: the embed is gone (`key: null`: every one, as when the page frame loads another document).
 */
export type EmbedOverlayMessage =
  | {
      openArtifacts: 'embed_frame';
      key: string;
      id: string;
      type: string;
      title: string;
      part: string;
      editable: boolean;
      scheme: 'light' | 'dark';
      input: unknown;
    }
  | { openArtifacts: 'embed_place'; key: string; rect: EmbedRect; clip: EmbedRect | null; inert: boolean }
  | { openArtifacts: 'embed_drop'; key: string | null };

/** Where a page's translation is, as the page tells the Shell. */
export interface TranslateStatus {
  state: 'idle' | 'translating' | 'translated' | 'reverted' | 'downloading' | 'error';
  /** The page's language (after `translated`: the one it is now in); `null` when it could not tell. */
  lang?: string | null;
  /** Only in the answer to `probe`: the page has words it could translate into the target. */
  usable?: boolean;
  /** With `error`: `no-source-lang`, `engine-unavailable`, `engine-timeout`, `no-output`, or an exception's name. */
  error?: string;
  /** Texts done of all, while `translating`; percent of the language pack while `downloading` (`total` 100). */
  progress?: { done: number; total: number };
}

/** A page's `sample` permission as `permissions.state("sample")` says it. */
export type SamplePermissionState = 'granted' | 'prompt' | 'denied';

/** Page → Shell. */
export type PageToShell =
  | { openArtifacts: 'sheet_page' | 'copy_sheet_link'; page: string | null }
  /**
   * The page a design canvas shows; `hash`, a {@link DESIGN_PLACE_FRAGMENT}, while an artboard is shown on its own (and
   * the artboard a framed part view shows, {@link DESIGN_PART_FRAGMENT}).
   */
  | { openArtifacts: 'design_page'; page: string | null; hash?: string }
  | { openArtifacts: 'doc_place'; hash: string }
  | { openArtifacts: 'current_slide'; hash: string }
  /** The view a page or dashboard shows, as its fragment ({@link PAGE_FRAGMENT}), or `''` for its start view. */
  | { openArtifacts: 'page_anchor'; hash: string }
  | { openArtifacts: 'copy_dashboard_link'; hash: string }
  | { openArtifacts: 'copy_slide_link'; hash: string }
  /** Copy the link to a whiteboard element (the Shell's address at `#element=<id>`). */
  | { openArtifacts: 'copy_element_link'; id: string }
  | { openArtifacts: 'copy_group_link'; group: string }
  /** Copy the link to a page of a whiteboard or design canvas (the Shell's address at `#page-<id>`). */
  | { openArtifacts: 'copy_board_page_link'; page: string }
  /** Copy the link to a place on a design canvas (the Shell's address at a {@link DESIGN_PLACE_FRAGMENT}). */
  | { openArtifacts: 'copy_design_place_link'; hash: string }
  /** Copy the Shell URL for a Motion page, version, or moment ({@link FILM_PLACE_FRAGMENT}). */
  | { openArtifacts: 'copy_moment_link'; hash: string }
  /** The selected Motion cut and watch mode. An empty fragment returns to the original with editing tools. */
  | { openArtifacts: 'film_place'; hash: string }
  /** Show or hide the embedding host's sidebar (only when `chrome_hello` said it has one). */
  | { openArtifacts: 'host_sidebar'; show: boolean }
  | { openArtifacts: 'request_comment_mode'; on: boolean; anchor?: string }
  | { openArtifacts: 'chrome_report'; protocol: number; report: ChromeReport }
  | { openArtifacts: 'chrome_exports'; id: string; items: ChromeExportItem[] }
  /** What became of an `export_format` request (`started`, then `done` or `declined`; or at once `busy`/`unsupported`). */
  | { openArtifacts: 'chrome_export'; request: string; state: ChromeExportState; reason?: string }
  /** What became of a `rename` that carried this `request`. */
  | { openArtifacts: 'chrome_rename'; request: string; state: ChromeRenameState }
  /** The page applied `files_changed` itself; the Shell does not reload it. */
  | { openArtifacts: 'files_changed_ok' }
  /**
   * Sent to `*` by the small document a page server answers a framed navigation with when it cannot show the page
   * ({@link FRAME_DENIED_REASONS}). It carries no secret. The Shell takes it only from its own frame, asks for the
   * page's address again once, and shows the problem when that fails too.
   */
  | { openArtifacts: 'frame_denied'; reason: FrameDeniedReason }
  /**
   * Write these formats ({@link CLIPBOARD_TYPES}) to the clipboard. Sent at
   * once on the person's press, while the Shell may still write; the content
   * follows in `clipboard_data` (an image can take a while to draw).
   */
  | { openArtifacts: 'clipboard_write'; id: string; types: string[] }
  /** The content of a `clipboard_write`, one Blob per format, or why there is none. */
  | { openArtifacts: 'clipboard_data'; id: string; items?: Record<string, Blob>; error?: string }
  /**
   * The page's `permissions.request("sample")` (`request`: the Shell asks the person, as a call's consent dialog does,
   * without a model call) or `permissions.manage()` (`manage`: the Shell opens its AI models panel). Answered with
   * `sample_permission_r`.
   */
  | { openArtifacts: 'sample_permission'; id: string; op: 'request' | 'manage' }
  /**
   * On a site that answers `sample` with the viewer's own key: the inner shell hands the page's `sample` methods to
   * the Shell, which calls the endpoint from the browser (the key never reaches the page, the inner shell or the site).
   * `method`: `sample` (args: input, tier, options), `toolResults` (args: the `sample` call's id, the results),
   * `cancel` (args: that id), `state`, `limits`. `images`: whether the page declared `sample: {images: true}`.
   * Answered with `sample_ev`.
   */
  | { openArtifacts: 'sample_call'; id: string; method: 'sample' | 'toolResults' | 'cancel' | 'state' | 'limits'; args: unknown[]; images?: boolean }
  /**
   * On a site that makes media: the inner shell hands the page's `media` methods to the Shell, which makes the files in
   * the browser (with the viewer's own key, or the site's own source) and hands them back as bytes (`media_ev`): the
   * key never reaches the page, the inner shell or the site. `method`: `call` (args: the request, then the uploads it
   * names as {@link SiteMediaInput}s), `cancel` (args: that call's id), `limits`; and `stored` (args: `{result}` or
   * `{error}`), once the inner shell stored what a call made (`made`) and answered the page: the Shell then records the
   * call.
   */
  | { openArtifacts: 'media_call'; id: string; method: 'call' | 'cancel' | 'limits' | 'stored'; args: unknown[] }
  /**
   * Where the page's translation is. `fresh`: a new document came into the page's frame, so what the Shell knew of
   * the last one no longer holds.
   */
  | { openArtifacts: 'translate_status'; status: TranslateStatus; fresh?: boolean }
  /** Texts for the Shell's translator to translate (after `translate` with `engineHost`); answered with `translate_text_r`. */
  | { openArtifacts: 'translate_text'; id: number; texts: string[] }
  /**
   * An embedded page's height, px ({@link MAX_EMBED_HEIGHT} at most), for the embed to take; `null`: it fills the
   * height the embed gives it. An embedded Shell passes it on to the page that embeds the artifact.
   */
  | { openArtifacts: 'embed_size'; height: number | null }
  /** An embedded page's message (JSON of at most {@link MAX_EMBED_EMIT_BYTES}) for the page that embeds it. */
  | { openArtifacts: 'embed_emit'; data: unknown }
  /** On a site: an embed for the Shell to draw over the page ({@link EmbedOverlayMessage}). */
  | EmbedOverlayMessage
  | CapToShell;

// ---- host: Shell ⇄ embedding host --------------------------------------------------------------------------------

/** Version of the host protocol, sent in `shell_hello`; a host may answer the version it speaks in `host_hello`. */
export const HOST_PROTOCOL = 1;

/** Most destinations a host offers in `host_hello`. */
export const MAX_HOST_DESTINATIONS = 8;

/** The host's colour scheme, for the Shell and the page to follow. */
export interface HostTheme {
  scheme: 'light' | 'dark';
  /** An accent colour (`#rrggbb`). */
  accent?: string;
}

/** The custom properties a host accent sets on the Shell's root and the page's. */
export const HOST_ACCENT_VARS = ['--open-artifacts-accent', '--open-artifacts-accent-fg', '--open-artifacts-accent-soft'] as const;

/**
 * The CSS variables a host's accent sets (`--open-artifacts-accent`, its text colour and soft tint); none for no accent
 * or one that is not `#rrggbb`.
 */
export function accentVars(accent: string | null): Record<string, string> {
  if (!accent || !/^#[0-9a-f]{6}$/i.test(accent)) return {};
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16) / 255);
  const lin = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  return {
    '--open-artifacts-accent': accent.toLowerCase(),
    '--open-artifacts-accent-fg': luminance > 0.4 ? '#0b1220' : '#ffffff',
    '--open-artifacts-accent-soft': `${accent.toLowerCase()}1f`,
  };
}

/** The root a host theme is pinned on (the Shell's or the page's `<html>`); structural, so this module needs no DOM. */
export interface HostThemeRoot {
  dataset: { theme?: string };
  style: { setProperty(name: string, value: string): void; removeProperty(name: string): void };
}

/** The roots whose accent properties a host theme set, so a later theme without an accent takes back only those. */
const accentPinned = new WeakSet<HostThemeRoot>();

/**
 * Pins a host theme on `root`: `data-theme`, and the accent's properties ({@link accentVars}). A theme without an
 * accent (or with one that is not `#rrggbb`) removes the accent an earlier theme set here, never one the page set
 * itself. Anything but a `light` or `dark` scheme changes nothing; a missing theme is no change either.
 */
export function pinHostTheme(root: HostThemeRoot, theme: { scheme?: unknown; accent?: unknown } | null | undefined): void {
  if (!theme || (theme.scheme !== 'light' && theme.scheme !== 'dark')) return;
  root.dataset.theme = theme.scheme;
  const vars = accentVars(typeof theme.accent === 'string' ? theme.accent : null);
  if (Object.keys(vars).length) {
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    accentPinned.add(root);
  } else if (accentPinned.delete(root)) {
    for (const name of HOST_ACCENT_VARS) root.style.removeProperty(name);
  }
}

/**
 * A place the host can send an export to ("Save to project files", "Send to Google Slides"). The Shell lists them in
 * its Export tab; picking one sends the agent a page request that names the destination.
 */
export interface HostDestination {
  id: string;
  label: string;
}

/** What the host can do for the Shell. */
export interface HostCaps {
  /** The host can start and open agent sessions. */
  sessions?: boolean;
  /** The host draws its own toolbar: the Shell hides its close button. */
  toolbar?: boolean;
  /** The home page only: the host shows artifacts itself, so a click on one sends `open_artifact` instead of navigating. */
  artifacts?: boolean;
  /**
   * The host has its own way between artifacts (its own library, tabs or windows): the Shell hides "Switch artifact" and
   * "All artifacts", which would navigate its view away from this artifact.
   */
  switcher?: boolean;
  /**
   * The host has a home to go back to (its library): the Shell's bar starts with a home button, which sends `close`, in
   * place of its close button at the right. Ignored with `toolbar`.
   */
  home?: boolean;
  /**
   * The host opens pages in the computer's browser, and its view opens no tabs of its own: the title menu offers "Open in
   * browser", which sends `open_browser`, in place of "Open in new tab".
   */
  browser?: boolean;
}

/** What the home page lists when a host asks for less than the whole library (`host_hello`'s `library`). */
export interface HostLibraryFilter {
  /** Only artifacts whose owner session is of this harness. */
  harness?: string;
  /**
   * Only artifacts whose owner session works in this folder, whose folder is under it, or that were made for a project
   * this folder is in or holds ({@link ArtifactView.project}).
   */
  workspace?: string;
}

/** Longest text a host message field carries (a prompt, a comment, a path, a link). */
export const MAX_HOST_TEXT = 8000;

/** URL parameter of a top-level view's one-time ticket on the Shell's address (`host.open`'s `embed_url`). */
export const VIEW_TICKET_PARAM = 'oa_view';

/** Longest `input` of an `embed_input`: its JSON text, in UTF-8 bytes. */
export const MAX_EMBED_INPUT_BYTES = 262_144;

/** Longest `data` of an `embed_emit`: its JSON text, in UTF-8 bytes. */
export const MAX_EMBED_EMIT_BYTES = 65_536;

/** The tallest `height` of an `embed_size`, px. */
export const MAX_EMBED_HEIGHT = 100_000;

/** Most embeds one page shows at once (each is a whole Shell and editor). */
export const MAX_EMBEDS = 12;

/** An embed's key on a site ({@link EmbedOverlayMessage}): the inner shell's name for it. */
export const EMBED_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/** The part of an artifact an embed shows: a fragment of its address, `#` included. */
export const EMBED_PART = /^#[^\s#]{1,512}$/;

/** The largest coordinate or size of an {@link EmbedRect}, px. */
export const MAX_EMBED_RECT = 1_000_000;

/** Host → Shell. */
export type HostToShell =
  /**
   * The host's answer to `shell_hello` (or `home_hello`); sent again when its theme changes. `harness`: the harness
   * the host belongs to, whose sessions it can open (the home page reads it). `protocol`: the host protocol version
   * it speaks. `destinations`: at most {@link MAX_HOST_DESTINATIONS}.
   */
  | {
      openArtifacts: 'host_hello';
      caps: HostCaps;
      agentName?: string;
      harness?: string;
      protocol?: number;
      theme?: HostTheme;
      destinations?: HostDestination[];
      /** The home page only: list just these artifacts. */
      library?: HostLibraryFilter;
      /**
       * The host has a sidebar beside the artifact: shown (`true`) or hidden (`false`). Send `host_hello` again when it
       * opens or closes. A host that says it gets `sidebar` messages.
       */
      sidebar?: boolean;
    }
  /** Show this place of the artifact (a fragment from `place`, or a link's own); the Shell answers with `place`. */
  | { openArtifacts: 'goto'; hash: string }
  /**
   * From a page that shows the artifact inside one of its elements: the input it gives the artifact (JSON of at most
   * {@link MAX_EMBED_INPUT_BYTES}, or `null`), after each `shell_hello` and when it changes. Taken only by a framed
   * Shell whose address has {@link SHELL_PARAMS.embed} and that holds no view ticket, only from its parent window;
   * that window's origin then gets the Shell's `embed_size` and `embed_emit`.
   */
  | { openArtifacts: 'embed_input'; input: unknown };

/** Shell → host. */
export type ShellToHost =
  /**
   * Sent to `*` on load when the Shell is framed; the host answers with `host_hello`. `protocol`: the host protocol
   * version ({@link HOST_PROTOCOL}). A site's artifact sends it only to the listed portal that frames it
   * (`ShellCloud.portals`), again when the title changes, and takes no answer.
   */
  | { openArtifacts: 'shell_hello'; version: string; protocol: number; artifact: string; id: string; title: string; type: string }
  /** The Shell took `host_hello` (sent to the host's origin). */
  | { openArtifacts: 'shell_ready'; artifact: string }
  /**
   * Start a new agent session with this prompt about the artifact. To a host whose origin no adapter declared
   * (`caps.open.origins`), `prompt` is empty.
   */
  | { openArtifacts: 'new_session'; prompt: string; artifact: string }
  /** Show the session that owns the artifact. */
  | { openArtifacts: 'open_session'; session: string | null; harness: string }
  /** Close the Shell's pane. */
  | { openArtifacts: 'close' }
  /**
   * Where the artifact is now: a slide, a Docs tab or block, a sheet. The
   * host can keep the fragment and send it back with `goto`. Sent after
   * `shell_ready`, whenever the place changes, and in answer to `goto`.
   */
  | { openArtifacts: 'place'; artifact: string; hash: string }
  /** A comment was sent to the agent; the host may show the session. To an undeclared host's origin `text` is empty. */
  | { openArtifacts: 'comment_summon'; text: string }
  /**
   * The person followed a link out of the Shell (an `http(s)` address): the host opens it by its own rules (a browser,
   * its own tab, or not). Only to a declared host; a page inside the Shell that opens a window is the host's view's
   * own new-window request.
   */
  | { openArtifacts: 'open_external'; url: string }
  /** The page asked to show (`true`) or hide the host's sidebar; sent only to a host that told `sidebar` in `host_hello`. */
  | { openArtifacts: 'sidebar'; show: boolean }
  /**
   * "Open in browser" in the title menu (offered when the host's caps have `browser`): the host opens `url`, the Shell's
   * own address with the place it shows (no view ticket), in the computer's browser. Sent to any host that asked for it,
   * declared or not: it carries only the address the host framed and the place `place` tells it.
   */
  | { openArtifacts: 'open_browser'; url: string }
  /**
   * An export was saved to this file (absolute path, by the page's server on the computer that runs it). Only to a
   * declared host. Exports that are browser downloads (the folder's zip, a page with no server) are not reported:
   * the host's view handles them as downloads.
   */
  | { openArtifacts: 'saved_file'; path: string }
  /**
   * The page's save state ({@link ChromeSaved}; `null` before the page said one, or while a page loads) and whether
   * leaving now would lose work (the page's `leaveLosesWork`), so a host can warn before it closes its view. Sent right
   * after `shell_ready` and whenever either changes. A host that does not know it ignores it.
   */
  | { openArtifacts: 'saved'; state: ChromeSaved | null; leaveLosesWork: boolean }
  /**
   * The AI mark, for a view whose Shell bar is hidden (`?toolbar=0`, an inline view): the artifact used a model.
   * `source`: the newest call's source, by name; `running`: calls running now; `calls` and `tokens`: today's (tokens
   * `null` when none were reported); `approx`: some of today's token numbers were estimated or not reported. Sent on
   * each call's start and end. Only to a declared host.
   */
  | { openArtifacts: 'model_use'; artifact: string; source: string; running: number; calls: number; tokens: number | null; approx: boolean }
  /**
   * For a view whose Shell bar is hidden: the page started using a model without a dialog, because its type's
   * permission (`scope: 'type'`) or "Always allow" (`'all'`) let it. The Shell bar would show a notice with "Manage" and
   * "Not this page"; a host that shows its own may send the person to the Shell page. Only to a declared host.
   */
  | { openArtifacts: 'model_notice'; artifact: string; source: string; scope: 'type' | 'all' }
  /**
   * An embedded Shell's, to the origin the last `embed_input` came from: its page's height (`embed_size`, px up to
   * {@link MAX_EMBED_HEIGHT}, or `null`) and messages (`embed_emit`, JSON of at most {@link MAX_EMBED_EMIT_BYTES}), as
   * the page said them. Until an `embed_input` came, the Shell keeps the last height and the first 32 messages.
   */
  | { openArtifacts: 'embed_size'; height: number | null }
  | { openArtifacts: 'embed_emit'; data: unknown };

/** The save states {@link ChromeSaved} names, for checking a message's. */
const CHROME_SAVED: readonly ChromeSaved[] = ['saved', 'saving', 'unsaved', 'reconnecting', 'readonly'];

/**
 * Home page → host. The home page sends `home_hello` to `*` on load when it is framed; the host answers with
 * `host_hello` (with `sessions`, it can show an artifact's owner session), and the home page confirms with
 * `home_ready` to the host's origin. Then it may ask for sessions as the Shell does.
 */
export type HomeToHost =
  | { openArtifacts: 'home_hello' }
  | { openArtifacts: 'home_ready' }
  /** Show this artifact (sent instead of navigating when the host's caps have `artifacts`). The verb "open artifact". */
  | { openArtifacts: 'open_artifact'; url: string; id: string; title: string; type: string }
  | Extract<ShellToHost, { openArtifacts: 'open_session' | 'new_session' }>;

const hostText = (value: unknown, max = MAX_HOST_TEXT): string => (typeof value === 'string' ? value.slice(0, max) : '');
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * `value` as plain JSON: parsed back from its JSON text, so what a structured clone carried beyond JSON (a `Date`, a
 * `Map`, a typed array) becomes what JSON makes of it. `undefined` when it has no JSON text (`undefined` itself, a
 * function, a `BigInt`, a cycle) or that text is longer than `maxBytes` in UTF-8.
 */
export function embedJsonOf(value: unknown, maxBytes: number): unknown {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return undefined;
  }
  if (typeof text !== 'string' || text.length > maxBytes) return undefined;
  // A UTF-16 unit is at most three bytes in UTF-8: only a text that may be too long is counted.
  if (text.length * 3 > maxBytes && new TextEncoder().encode(text).length > maxBytes) return undefined;
  return JSON.parse(text);
}

/** An `embed_size` height: a finite number of px from 0 to {@link MAX_EMBED_HEIGHT}, or `null`; `undefined` for anything else. */
export function embedHeightOf(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_EMBED_HEIGHT ? value : undefined;
}

/** An embedded page's `embed_size` or `embed_emit`, reduced to its checked fields; `null` when it is none. */
export function pageEmbedOf(received: unknown): Extract<PageToShell, { openArtifacts: 'embed_size' | 'embed_emit' }> | null {
  const value = adoptLegacyEnvelope(received);
  if (!isRecord(value)) return null;
  if (value.openArtifacts === 'embed_size') {
    const height = embedHeightOf(value.height);
    return height === undefined ? null : { openArtifacts: 'embed_size', height };
  }
  if (value.openArtifacts === 'embed_emit') {
    const data = embedJsonOf(value.data, MAX_EMBED_EMIT_BYTES);
    return data === undefined ? null : { openArtifacts: 'embed_emit', data };
  }
  return null;
}

const embedNumber = (value: unknown, min: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= MAX_EMBED_RECT ? value : undefined;

/** An {@link EmbedRect}: finite coordinates and sizes of at most {@link MAX_EMBED_RECT} px, sizes not negative. */
export function embedRectOf(value: unknown): EmbedRect | null {
  if (!isRecord(value)) return null;
  const x = embedNumber(value.x, -MAX_EMBED_RECT);
  const y = embedNumber(value.y, -MAX_EMBED_RECT);
  const width = embedNumber(value.width, 0);
  const height = embedNumber(value.height, 0);
  return x === undefined || y === undefined || width === undefined || height === undefined ? null : { x, y, width, height };
}

/** A site inner shell's `embed_frame`, `embed_place` or `embed_drop`, reduced to its checked fields; `null` when it is none. */
export function embedOverlayOf(received: unknown): EmbedOverlayMessage | null {
  const value = adoptLegacyEnvelope(received);
  if (!isRecord(value)) return null;
  const key = typeof value.key === 'string' && EMBED_KEY.test(value.key) ? value.key : null;
  switch (value.openArtifacts) {
    case 'embed_frame': {
      if (!key || typeof value.id !== 'string' || !ARTIFACT_ID.test(value.id)) return null;
      const part = value.part === undefined || value.part === '' ? '' : typeof value.part === 'string' && EMBED_PART.test(value.part) ? value.part : null;
      if (part === null || typeof value.editable !== 'boolean' || (value.scheme !== 'light' && value.scheme !== 'dark')) return null;
      const input = value.input === undefined ? null : embedJsonOf(value.input, MAX_EMBED_INPUT_BYTES);
      if (input === undefined) return null;
      return {
        openArtifacts: 'embed_frame',
        key,
        id: value.id,
        type: hostText(value.type, 100),
        title: hostText(value.title, 500),
        part,
        editable: value.editable,
        scheme: value.scheme,
        input,
      };
    }
    case 'embed_place': {
      const rect = embedRectOf(value.rect);
      const clip = value.clip === null ? null : embedRectOf(value.clip);
      if (!key || !rect || (value.clip !== null && !clip)) return null;
      return { openArtifacts: 'embed_place', key, rect, clip, inert: value.inert === true };
    }
    case 'embed_drop':
      return value.key === null ? { openArtifacts: 'embed_drop', key: null } : key ? { openArtifacts: 'embed_drop', key } : null;
    default:
      return null;
  }
}

/** The Shell's `embed_event` for a site's inner shell, reduced to its checked fields; `null` when it is none. */
export function embedEventOf(received: unknown): EmbedEvent | null {
  const value = adoptLegacyEnvelope(received);
  if (!isRecord(value) || value.openArtifacts !== 'embed_event') return null;
  const key = typeof value.key === 'string' && EMBED_KEY.test(value.key) ? value.key : null;
  if (!key) return null;
  switch (value.event) {
    case 'hello':
      return { openArtifacts: 'embed_event', key, event: 'hello' };
    case 'size': {
      const height = embedHeightOf(value.height);
      return height === undefined ? null : { openArtifacts: 'embed_event', key, event: 'size', height };
    }
    case 'emit': {
      const data = embedJsonOf(value.data, MAX_EMBED_EMIT_BYTES);
      return data === undefined ? null : { openArtifacts: 'embed_event', key, event: 'emit', data };
    }
    case 'refused': {
      const reason = hostText(value.reason, 64);
      return reason ? { openArtifacts: 'embed_event', key, event: 'refused', reason } : null;
    }
    case 'scroll': {
      const dx = embedNumber(value.dx, -MAX_EMBED_RECT);
      const dy = embedNumber(value.dy, -MAX_EMBED_RECT);
      return dx === undefined || dy === undefined ? null : { openArtifacts: 'embed_event', key, event: 'scroll', dx, dy };
    }
    default:
      return null;
  }
}

/** A Shell's message to its host, reduced to its fields; `null` when it is none. */
export function shellToHostOf(received: unknown): ShellToHost | null {
  const value = adoptLegacyEnvelope(received);
  if (!isRecord(value)) return null;
  switch (value.openArtifacts) {
    case 'shell_hello':
      return {
        openArtifacts: 'shell_hello',
        version: hostText(value.version, 64),
        protocol: Number.isInteger(value.protocol) ? (value.protocol as number) : 1,
        artifact: hostText(value.artifact, 200),
        id: hostText(value.id, 100),
        title: hostText(value.title, 500),
        type: hostText(value.type, 100),
      };
    case 'shell_ready':
      return { openArtifacts: 'shell_ready', artifact: hostText(value.artifact, 200) };
    case 'new_session':
      return { openArtifacts: 'new_session', prompt: hostText(value.prompt), artifact: hostText(value.artifact, 200) };
    case 'open_session':
      return { openArtifacts: 'open_session', session: typeof value.session === 'string' ? value.session.slice(0, 200) : null, harness: hostText(value.harness, 64) };
    case 'close':
      return { openArtifacts: 'close' };
    case 'place':
      return { openArtifacts: 'place', artifact: hostText(value.artifact, 200), hash: hostText(value.hash, 2000) };
    case 'comment_summon':
      return { openArtifacts: 'comment_summon', text: hostText(value.text) };
    case 'open_external': {
      const url = hostText(value.url, 4000);
      return /^https?:\/\//i.test(url) ? { openArtifacts: 'open_external', url } : null;
    }
    case 'open_browser': {
      const url = hostText(value.url, 4000);
      return /^https?:\/\//i.test(url) ? { openArtifacts: 'open_browser', url } : null;
    }
    case 'sidebar':
      return typeof value.show === 'boolean' ? { openArtifacts: 'sidebar', show: value.show } : null;
    case 'saved_file': {
      const path = hostText(value.path, 4096);
      return path ? { openArtifacts: 'saved_file', path } : null;
    }
    case 'saved': {
      const state = value.state === null || value.state === undefined ? null : CHROME_SAVED.includes(value.state as ChromeSaved) ? (value.state as ChromeSaved) : undefined;
      return state === undefined ? null : { openArtifacts: 'saved', state, leaveLosesWork: value.leaveLosesWork === true };
    }
    case 'model_use': {
      const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
      return {
        openArtifacts: 'model_use',
        artifact: hostText(value.artifact, 200),
        source: hostText(value.source, 200),
        running: count(value.running),
        calls: count(value.calls),
        tokens: value.tokens === null || value.tokens === undefined ? null : count(value.tokens),
        approx: value.approx === true,
      };
    }
    case 'model_notice':
      return value.scope === 'type' || value.scope === 'all'
        ? { openArtifacts: 'model_notice', artifact: hostText(value.artifact, 200), source: hostText(value.source, 200), scope: value.scope }
        : null;
    case 'embed_size':
    case 'embed_emit':
      return pageEmbedOf(value);
    default:
      return null;
  }
}

/** A host's message to the Shell, reduced to its fields; `null` when it is none. */
export function hostToShellOf(received: unknown): HostToShell | null {
  const value = adoptLegacyEnvelope(received);
  if (!isRecord(value)) return null;
  if (value.openArtifacts === 'goto') {
    const hash = hostText(value.hash, 2000);
    return hash ? { openArtifacts: 'goto', hash } : null;
  }
  if (value.openArtifacts === 'embed_input') {
    // No input is `null` input.
    const input = value.input === undefined ? null : embedJsonOf(value.input, MAX_EMBED_INPUT_BYTES);
    return input === undefined ? null : { openArtifacts: 'embed_input', input };
  }
  if (value.openArtifacts !== 'host_hello') return null;
  const caps = isRecord(value.caps) ? value.caps : {};
  const hello: Extract<HostToShell, { openArtifacts: 'host_hello' }> = {
    openArtifacts: 'host_hello',
    caps: {
      ...(caps.sessions === true ? { sessions: true } : {}),
      ...(caps.toolbar === true ? { toolbar: true } : {}),
      ...(caps.artifacts === true ? { artifacts: true } : {}),
      ...(caps.switcher === true ? { switcher: true } : {}),
      ...(caps.home === true ? { home: true } : {}),
      ...(caps.browser === true ? { browser: true } : {}),
    },
  };
  if (typeof value.agentName === 'string' && value.agentName.trim()) hello.agentName = value.agentName.trim().slice(0, 80);
  if (typeof value.harness === 'string' && value.harness) hello.harness = value.harness.slice(0, 64);
  if (Number.isInteger(value.protocol)) hello.protocol = value.protocol as number;
  if (isRecord(value.theme) && (value.theme.scheme === 'light' || value.theme.scheme === 'dark')) {
    hello.theme = { scheme: value.theme.scheme, ...(typeof value.theme.accent === 'string' && /^#[0-9a-f]{6}$/i.test(value.theme.accent) ? { accent: value.theme.accent } : {}) };
  }
  if (Array.isArray(value.destinations)) {
    hello.destinations = value.destinations
      .filter((d): d is Record<string, unknown> => isRecord(d) && typeof d.id === 'string' && !!d.id && typeof d.label === 'string' && !!d.label.trim())
      .slice(0, MAX_HOST_DESTINATIONS)
      .map((d) => ({ id: (d.id as string).slice(0, 64), label: (d.label as string).trim().slice(0, 80) }));
  }
  if (isRecord(value.library)) {
    const library: HostLibraryFilter = {};
    if (typeof value.library.harness === 'string' && value.library.harness) library.harness = value.library.harness.slice(0, 64);
    if (typeof value.library.workspace === 'string' && value.library.workspace) library.workspace = value.library.workspace.slice(0, 4096);
    if (library.harness || library.workspace) hello.library = library;
  }
  if (typeof value.sidebar === 'boolean') hello.sidebar = value.sidebar;
  return hello;
}

/** Any message of either Shell protocol. */
export type ShellMessage = ShellToPage | PageToShell | HostToShell | ShellToHost | HomeToHost;

/**
 * True for an object with a string `openArtifacts` field. A message received from a peer that may be older goes through
 * {@link adoptLegacyEnvelope} first, which gives an `openArtifact`-only message its `openArtifacts` field.
 */
export function isShellMessage(value: unknown): value is ShellMessage {
  return !!value && typeof value === 'object' && typeof (value as { openArtifacts?: unknown }).openArtifacts === 'string';
}
