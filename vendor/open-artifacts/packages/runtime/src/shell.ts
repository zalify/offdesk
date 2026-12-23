/**
 * Page side of the Open Artifacts Shell ("chrome") protocol.
 *
 * When a page runs inside the Shell (an iframe named `open-artifacts-shell` whose URL
 * carries `open_artifacts_shell=<shell origin>`), the Shell draws the shared top bar
 * (title, comments, share, export…). The page reports what it can do with
 * `chrome_report` and answers the Shell's commands. Outside the Shell the
 * page draws its own controls; {@link connectShell} then returns `null`.
 *
 * Messages only go to, and are only accepted from, the origin named by
 * `open_artifacts_shell`.
 */

import {
  CHROME_PEER_KEY,
  CHROME_PROTOCOL,
  LEGACY_SHELL_PARAMS,
  MAX_CHROME_PEERS,
  MAX_TOAST_PLACE,
  SHELL_PARAMS,
  adoptLegacyEnvelope,
  withLegacyEnvelope,
  pinHostTheme,
  type ChromeCommand,
  type ChromeDraw,
  type ChromeExportItem,
  type ChromeExportState,
  type ChromePeer,
  type ChromeRenameState,
  type ChromeReport,
  type ChromeToastPlace,
} from '@openartifactsai/protocol';

/** A request the Shell never answered: it went away, or the page lost its line to it. */
export class ShellNoAnswerError extends Error {
  override readonly name = 'ShellNoAnswerError';

  constructor() {
    super('The Shell did not answer.');
  }
}

export type { ChromeCommand, ChromeDraw, ChromeExportItem, ChromeExportState, ChromePeer, ChromeRenameState, ChromeReport, ChromeToastPlace };
export { CHROME_PEER_KEY, MAX_CHROME_PEERS, MAX_TOAST_PLACE };

/** A connected Shell. */
export interface ShellConnection {
  /** The Shell's origin. */
  readonly origin: string;
  /** The artifact's id from the Shell, `null` when it gave none (see {@link shellArtifactId}). */
  readonly artifactId?: string | null;
  /**
   * What the Shell draws for the page (its last `chrome_hello`). While it
   * has `saved`, the page leaves its own save badge out. Empty until the
   * Shell says hello, and for Shells older than `draws`.
   */
  readonly draws: ReadonlySet<ChromeDraw>;
  /** Called after each `chrome_hello` (the Shell's `draws` may have changed). */
  onHello(handler: (draws: ReadonlySet<ChromeDraw>) => void): () => void;
  /**
   * The embedding host's sidebar beside the artifact: shown (`true`) or hidden (`false`); `null` when it has none, did
   * not say, or the Shell has not said hello. {@link ShellConnection.onHello} hears its changes.
   */
  readonly hostSidebar: boolean | null;
  /** Asks the host to show or hide its sidebar; nothing happens when {@link ShellConnection.hostSidebar} is `null`. */
  showHostSidebar(show: boolean): void;
  /** The Shell writes the clipboard for the page ({@link ShellConnection.writeClipboard}); false until it says hello. */
  readonly writesClipboard: boolean;
  /**
   * Has the Shell write these formats to the clipboard, for a browser that
   * keeps the clipboard from framed pages. Call it on the person's press,
   * without awaiting anything first: the Shell can only write right after
   * one. An image may still be drawing (a promise). Rejects with the Shell's
   * reason, or when the Shell does not write the clipboard.
   */
  writeClipboard(items: Record<string, Blob | PromiseLike<Blob>>): Promise<void>;
  /** Answers an `export_format` command: `started`, then `done` or `declined` (or at once `busy`/`unsupported`). */
  exportState(request: string, state: ChromeExportState, reason?: string): void;
  /** Answers a `rename` command that carried a `request`: whether the new title was saved. */
  renameState(request: string, state: ChromeRenameState): void;
  /** Sends the full report; call again whenever any part changes. */
  report(report: ChromeReport): void;
  currentSheetPage(page: string | null): void;
  copySheetLink(page: string): void;
  /**
   * The page a design canvas shows; with `hash` (`#play-<name>`, a framed part view's `#artboard-<name>`, or a
   * preview's `#preview-<name>`), the artboard shown on its own, for the Shell's address.
   */
  currentDesignPage(page: string | null, hash?: string): void;
  currentDocPlace(hash: string): void;
  currentAnchor?(hash: string): void;
  copyDashboardLink?(hash: string): void;
  currentSlide(hash: string): void;
  copySlideLink(hash: string): void;
  /** Has the Shell copy the link to a whiteboard element (its address at `#element=<id>`). */
  copyElementLink(id: string): void;
  /** Has the Shell copy the link to a whiteboard group (its address at `#group=<id>`). */
  copyGroupLink(group: string): void;
  /** Has the Shell copy the link to a page of a whiteboard or a design canvas (its address at `#page-<id>`). */
  copyBoardPageLink(page: string): void;
  /** Has the Shell copy the link to a place on a design canvas: `#page-<id>`, `#artboard-<name>`, `#play-<name>` or `#preview-<name>`. */
  copyDesignPlaceLink(hash: string): void;
  /** Copy a link to a film page, version or moment. */
  copyMomentLink(hash: string): void;
  /** Report the selected cut and watch mode. Send `''` to clear a previous place. */
  currentFilmPlace(hash: string): void;
  // The optional page-defined anchor opens a draft at the context menu's target.
  requestCommentMode(on: boolean, anchor?: string): void;
  /** Handles commands; return the export items for `exports`. */
  onCommand(handler: (command: ChromeCommand) => ChromeExportItem[] | void): () => void;
  /**
   * Handles `files_changed`. Return `true` when the page applied the change
   * itself; otherwise the Shell reloads the frame after a second.
   */
  onFilesChanged(handler: (paths: string[]) => boolean): () => void;
  /** Stops listening. */
  dispose(): void;
}

/** How long {@link ShellConnection.writeClipboard} waits for the Shell (the content may take a while to draw). */
const CLIPBOARD_TIMEOUT_MS = 3 * 60_000;

/** Protocol version spoken by this module. */
export const SHELL_PROTOCOL = CHROME_PROTOCOL;

/**
 * True for non-HTTP(S) desktop/mobile webview origins (such as `tauri://localhost`
 * or `offdesk-ui://localhost`) whose `URL.origin` is serialized as the opaque
 * string `"null"` by browsers and cannot be passed as a strict `postMessage`
 * targetOrigin across schemes in WebKit.
 */
export function isOpaqueShellOrigin(origin: string): boolean {
  return !origin.startsWith('http://') && !origin.startsWith('https://');
}

/** `targetOrigin` to pass to `window.parent.postMessage`. */
export function shellPostOrigin(origin: string): string {
  return isOpaqueShellOrigin(origin) ? '*' : origin;
}

/** Whether an incoming `MessageEvent.origin` matches the Shell's declared origin. */
export function matchesShellOrigin(eventOrigin: string, expectedOrigin: string): boolean {
  if (eventOrigin === expectedOrigin) return true;
  if (isOpaqueShellOrigin(expectedOrigin)) {
    const scheme = expectedOrigin.split('://')[0];
    return eventOrigin === 'null' || (Boolean(scheme) && eventOrigin.startsWith(`${scheme}://`));
  }
  return false;
}

/** Reads the Shell origin from the page URL, or `null` when not inside a Shell. */
export function shellOrigin(href: string = location.href): string | null {
  if (typeof window === 'undefined' || window.parent === window) return null;
  const params = new URL(href).searchParams;
  const value = params.get(SHELL_PARAMS.shell) ?? params.get(LEGACY_SHELL_PARAMS.shell);
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.origin && parsed.origin !== 'null') return parsed.origin;
    if (parsed.protocol && parsed.host) return `${parsed.protocol}//${parsed.host}`;
    return null;
  } catch {
    return null;
  }
}

/**
 * The artifact id the Shell put on the page URL (`open_artifacts_id`), or `null` when not inside a Shell or it gave none.
 * Unlike the page's path, it stays the same across reloads on a cloud host, whose path carries a new token each time.
 */
export function shellArtifactId(href: string = location.href): string | null {
  if (!shellOrigin(href)) return null;
  const params = new URL(href).searchParams;
  return (params.get(SHELL_PARAMS.id) ?? params.get(LEGACY_SHELL_PARAMS.id))?.trim() || null;
}

/** Connects to the Shell, or returns `null` when the page is standalone. */
export function connectShell(): ShellConnection | null {
  const origin = shellOrigin();
  if (!origin) return null;
  const artifactId = shellArtifactId();

  let lastReport: ChromeReport = {};
  let draws: ReadonlySet<ChromeDraw> = new Set();
  let writesClipboard = false;
  let hostSidebar: boolean | null = null;
  let clipboardSeq = 0;
  /** `clipboard_write`s waiting for `clipboard_done`, by id. */
  const clipboardWaiting = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
  const helloHandlers = new Set<(draws: ReadonlySet<ChromeDraw>) => void>();
  const commandHandlers = new Set<(command: ChromeCommand) => ChromeExportItem[] | void>();
  const filesHandlers = new Set<(paths: string[]) => boolean>();

  const targetOrigin = shellPostOrigin(origin);
  const post = (message: Record<string, unknown>): void => {
    // Both envelope keys: a Shell from before the rename reads `openArtifact`.
    window.parent.postMessage(withLegacyEnvelope({ ...message, openArtifacts: String(message.openArtifacts) }), targetOrigin);
  };
  const sendReport = () => post({ openArtifacts: 'chrome_report', protocol: SHELL_PROTOCOL, report: lastReport });

  const onMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent || !matchesShellOrigin(event.origin, origin)) return;
    const data = adoptLegacyEnvelope(event.data) as { openArtifacts?: unknown } | null;
    if (!data || typeof data !== 'object' || typeof data.openArtifacts !== 'string') return;

    switch (data.openArtifacts) {
      case 'chrome_hello': {
        const said = (data as { draws?: unknown }).draws;
        draws = new Set(Array.isArray(said) ? (said.filter((d) => typeof d === 'string') as ChromeDraw[]) : []);
        writesClipboard = (data as { clipboard?: unknown }).clipboard === true;
        const sidebar = (data as { sidebar?: unknown }).sidebar;
        hostSidebar = typeof sidebar === 'boolean' ? sidebar : null;
        // The embedding host's colour scheme and accent, when the Shell passes one on: the page follows it,
        // with the same properties as the Shell (an accent dropped since is taken back).
        if (typeof document !== 'undefined') pinHostTheme(document.documentElement, (data as { theme?: { scheme?: unknown; accent?: unknown } }).theme);
        for (const handler of helloHandlers) handler(draws);
        sendReport();
        break;
      }
      case 'chrome_cmd': {
        const command = data as unknown as ChromeCommand & { openArtifacts: string };
        for (const handler of commandHandlers) {
          const items = handler(command);
          if (command.cmd === 'exports' && items) {
            post({ openArtifacts: 'chrome_exports', id: command.id, items });
          }
        }
        break;
      }
      case 'clipboard_done': {
        const { id, error } = data as { id?: unknown; error?: unknown };
        const waiting = typeof id === 'string' ? clipboardWaiting.get(id) : undefined;
        if (!waiting) break;
        clipboardWaiting.delete(id as string);
        if (typeof error === 'string') waiting.reject(new Error(error || 'The clipboard was not written.'));
        else waiting.resolve();
        break;
      }
      case 'files_changed': {
        const paths = Array.isArray((data as { paths?: unknown }).paths) ? ((data as { paths: string[] }).paths) : [];
        let handled = false;
        for (const handler of filesHandlers) handled = handler(paths) || handled;
        if (handled) post({ openArtifacts: 'files_changed_ok' });
        break;
      }
      default:
        break;
    }
  };
  window.addEventListener('message', onMessage);

  return {
    origin,
    artifactId,
    get draws() {
      return draws;
    },
    onHello(handler) {
      helloHandlers.add(handler);
      return () => helloHandlers.delete(handler);
    },
    get writesClipboard() {
      return writesClipboard;
    },
    get hostSidebar() {
      return hostSidebar;
    },
    showHostSidebar(show) {
      if (hostSidebar !== null) post({ openArtifacts: 'host_sidebar', show });
    },
    writeClipboard(items) {
      if (!writesClipboard) return Promise.reject(new Error('The Shell does not write the clipboard.'));
      const id = `c${++clipboardSeq}`;
      const types = Object.keys(items);
      // Sent before anything is awaited: the Shell starts its write while the press still counts.
      post({ openArtifacts: 'clipboard_write', id, types });
      const done = new Promise<void>((resolve, reject) => {
        // A Shell that went away never answers.
        const timer = setTimeout(() => {
          if (clipboardWaiting.delete(id)) reject(new ShellNoAnswerError());
        }, CLIPBOARD_TIMEOUT_MS);
        clipboardWaiting.set(id, {
          resolve: () => (clearTimeout(timer), resolve()),
          reject: (error) => (clearTimeout(timer), reject(error)),
        });
      });
      void Promise.all(types.map((type) => Promise.resolve(items[type]!))).then(
        (blobs) => post({ openArtifacts: 'clipboard_data', id, items: Object.fromEntries(types.map((type, i) => [type, blobs[i]!])) }),
        (error: unknown) => post({ openArtifacts: 'clipboard_data', id, error: error instanceof Error ? error.message : String(error) }),
      );
      return done;
    },
    exportState(request, state, reason) {
      post({ openArtifacts: 'chrome_export', request, state, ...(reason ? { reason } : {}) });
    },
    renameState(request, state) {
      post({ openArtifacts: 'chrome_rename', request, state });
    },
    requestCommentMode(on, anchor) {
      post({ openArtifacts: 'request_comment_mode', on, ...(anchor ? { anchor } : {}) });
    },
    copySlideLink(hash) {
      post({ openArtifacts: 'copy_slide_link', hash });
    },
    copyElementLink(id) {
      post({ openArtifacts: 'copy_element_link', id });
    },
    copyGroupLink(group) {
      post({ openArtifacts: 'copy_group_link', group });
    },
    copyBoardPageLink(page) {
      post({ openArtifacts: 'copy_board_page_link', page });
    },
    copyDesignPlaceLink(hash) {
      post({ openArtifacts: 'copy_design_place_link', hash });
    },
    currentAnchor(hash) {
      post({ openArtifacts: 'page_anchor', hash });
    },
    copyDashboardLink(hash) {
      post({ openArtifacts: 'copy_dashboard_link', hash });
    },
    copyMomentLink(hash) {
      post({ openArtifacts: 'copy_moment_link', hash });
    },
    currentFilmPlace(hash) {
      post({ openArtifacts: 'film_place', hash });
    },
    currentSheetPage(page) { post({ openArtifacts: 'sheet_page', page }); },
    copySheetLink(page) { post({ openArtifacts: 'copy_sheet_link', page }); },
    currentDesignPage(page, hash) {
      post({ openArtifacts: 'design_page', page, ...(hash ? { hash } : {}) });
    },
    currentDocPlace(hash) { post({ openArtifacts: 'doc_place', hash }); },
    currentSlide(hash) {
      post({ openArtifacts: 'current_slide', hash });
    },
    report(report) {
      lastReport = report;
      sendReport();
    },
    onCommand(handler) {
      commandHandlers.add(handler);
      return () => commandHandlers.delete(handler);
    },
    onFilesChanged(handler) {
      filesHandlers.add(handler);
      return () => filesHandlers.delete(handler);
    },
    dispose() {
      window.removeEventListener('message', onMessage);
      for (const waiting of clipboardWaiting.values()) waiting.reject(new Error('The Shell connection closed.'));
      clipboardWaiting.clear();
      commandHandlers.clear();
      filesHandlers.clear();
      helloHandlers.clear();
    },
  };
}
