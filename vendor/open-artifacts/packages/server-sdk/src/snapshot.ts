/**
 * The `snapshot` action's camera: headless Chrome over the DevTools protocol,
 * driven with Node's own WebSocket (nothing to install). It loads a page at a
 * given size, waits for it to draw, and returns a PNG or an inline JPEG preview.
 *
 * Chrome is `$OPEN_ARTIFACTS_CHROME`, else the usual install places; `findChrome()`
 * answers `null` when there is none, and the action says so.
 *
 * Shared by the type server's `snapshot` action (`@openartifactsai/type-server`
 * re-exports it) and frame-host's (frame/snapshot-action.ts). Node only: the
 * frame core and a hosted site never import it.
 */

import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { OpenArtifactsError } from '@openartifactsai/protocol';
import { stopChild } from './child.ts';
import { activePortEndpoint, closeBrowserAt, removeProfile, waitForDevTools } from './chrome.ts';
import { watchInnerPage, type DevTools, type InnerLook, type InnerPage } from './snapshot-look.ts';

/** Chromium browsers on Windows, each as its folder under a Program Files root (or under LOCALAPPDATA) and its program. */
const WINDOWS_BROWSERS = [
  ['Google\\Chrome\\Application', 'chrome.exe'],
  ['Microsoft\\Edge\\Application', 'msedge.exe'],
];

/**
 * Where those browsers install on Windows, in order of preference: Chrome before Edge, and for each, the machine-wide
 * install under both Program Files roots (64-bit, as Edge's own installer and every ARM64 Windows put it, and (x86)),
 * then the per-user one under LOCALAPPDATA (Chrome's installer when the user is no administrator). The roots come
 * from the environment, so Windows on another drive is found too; C:\ stands in only when a variable is unset.
 */
export function windowsCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const roots = [
    env.ProgramW6432,
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    'C:\\Program Files',
    'C:\\Program Files (x86)',
    env.LOCALAPPDATA,
  ].filter((root): root is string => !!root);
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const [folder, program] of WINDOWS_BROWSERS) {
    for (const root of roots) {
      const path = win32.join(root, folder, program);
      // Windows paths ignore case, and ProgramW6432 is ProgramFiles in a 64-bit process.
      if (seen.has(path.toLowerCase())) continue;
      seen.add(path.toLowerCase());
      paths.push(path);
    }
  }
  return paths;
}

export const CANDIDATES: readonly string[] = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge',
  ...windowsCandidates(),
];

/** The Chrome to run: `$OPEN_ARTIFACTS_CHROME` when set, else the first one found; `null` when there is none. */
export function findChrome(): string | null {
  const given = process.env.OPEN_ARTIFACTS_CHROME;
  if (given) return existsSync(given) ? given : null;
  return CANDIDATES.find((path) => existsSync(path)) ?? null;
}

/** What to photograph. */
export interface SnapshotRequest {
  url: string;
  width: number;
  height: number;
  /** An expression that is truthy once the page has drawn (default: loaded and something on screen). */
  ready?: string;
  /** Wait this long after `ready`, for frames and fonts, ms. Default 1500. */
  settleMs?: number;
  /**
   * An expression that gives the part of the page to take, `{ x, y, width, height }` in CSS pixels, or `null` while it
   * is not there yet. Waited for like `ready`, and measured again after settling; the whole viewport when it never is.
   */
  area?: string;
  /**
   * An expression read once the picture is taken (it may give a promise, waited for up to 10 s): what
   * {@link snapshotPageAndRead} returns with the PNG.
   */
  read?: string;
  /** Give up after this long, ms. Default 45 s. */
  timeoutMs?: number;
  /**
   * The `prefers-color-scheme` the page is drawn with (`Emulation.setEmulatedMedia`, every frame of the page). Default:
   * none emulated, which headless Chrome draws as light.
   */
  scheme?: 'light' | 'dark';
  /**
   * The page inside a viewer ({@link watchInnerPage}): what went wrong in its own frames, what can be clicked there,
   * and its clicks, a picture after each. {@link snapshotPageAndRead} answers it as `inner`.
   */
  page?: InnerPage;
}

const DEFAULT_READY =
  "document.readyState === 'complete' && !!document.body && (document.body.innerText.trim().length > 0 || document.querySelector('img,canvas,svg,iframe,video') !== null)";

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * How long to wait for Chrome to say where it serves DevTools. A cold start on a loaded CI runner can take 20 s or more
 * (the Linux runner also logs a D-Bus warning while it starts), so 20 s failed intermittently. A real failure still
 * shows up: a Chrome that exits with an error is reported at once, and the whole picture stays under the 45 s budget.
 */
const CHROME_START_MS = 40_000;

interface CdpMessage {
  id?: number;
  method?: string;
  sessionId?: string;
  result?: Record<string, unknown>;
  error?: { message: string };
  params?: Record<string, unknown>;
}

/** A page's answer to `area`, in whole pixels inside the viewport; `null` when it is not an area of at least 2×2. */
function areaIn(value: unknown, view: { width: number; height: number }): { x: number; y: number; width: number; height: number } | null {
  if (!value || typeof value !== 'object') return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const left = Math.max(0, Math.round(x as number));
  const top = Math.max(0, Math.round(y as number));
  const right = Math.min(view.width, Math.round((x as number) + (width as number)));
  const bottom = Math.min(view.height, Math.round((y as number) + (height as number)));
  return right - left >= 2 && bottom - top >= 2 ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** Loads `request.url` in a fresh headless Chrome and returns the PNG of the viewport, or of `request.area` in it. */
export async function snapshotPage(chrome: string, request: SnapshotRequest): Promise<Buffer> {
  return (await snapshotPageAndRead(chrome, request)).png;
}

/**
 * {@link snapshotPage}, and the value of `request.read` after the picture (undefined without one, or when it failed);
 * with `request.page`, what the camera saw of the page inside the viewer, its pictures as PNGs.
 */
export async function snapshotPageAndRead(
  chrome: string, request: SnapshotRequest,
): Promise<{ png: Buffer; read: unknown; inner?: Omit<InnerLook, 'pictures'> & { pictures: Buffer[] } }> {
  const { data, read, inner } = await capturePage(chrome, request, 'png');
  const png = Buffer.from(data, 'base64');
  return inner ? { png, read, inner: { ...inner, pictures: inner.pictures.map((p) => Buffer.from(p, 'base64')) } } : { png, read };
}

/** A bounded preview for chat. Slides opt into the editor's single-page thumbnail surface before it starts. */
export async function snapshotPreview(request: SnapshotRequest, frameCapture = false): Promise<{ image: string; read: unknown }> {
  const chrome = findChrome();
  if (!chrome) throw new OpenArtifactsError('unsupported', 'Preview needs Chrome, Chromium or Edge on this computer.', { status: 400 });
  const timeoutMs = Math.min(request.timeoutMs ?? 25_000, 25_000);
  const { data, read } = await capturePage(chrome, { ...request, timeoutMs }, 'jpeg', frameCapture);
  const image = `data:image/jpeg;base64,${data}`;
  if (image.length > 1024 * 1024) throw new OpenArtifactsError('too_large', 'Preview exceeds 1 MiB.', { status: 413 });
  return { image, read };
}

/** A page in a fresh headless Chrome, over DevTools: what {@link withChromePage} hands its work. */
export interface ChromePage {
  /** A DevTools command to the page's session; `browser: true` sends it to the browser instead. */
  send(method: string, params?: Record<string, unknown>, browser?: boolean): Promise<Record<string, unknown>>;
  /** The value of `expression` in the page (undefined when it threw or could not be read); `awaitPromise` waits for one. */
  evaluate(expression: string, awaitPromise?: boolean): Promise<unknown>;
  /** Listens to the page session's events; the answer stops listening. */
  on(listener: (method: string, params: Record<string, unknown>) => void): () => void;
  /** Resolves on the page's next `load` event. */
  loaded(): Promise<void>;
  /** The whole connection: a command to any session (the browser's without one), and every session's events. */
  devtools: DevTools;
  /** The page session's id, for {@link devtools}. */
  sessionId: string;
}

/** How {@link withChromePage} starts its Chrome and how long it lets the work run. */
export interface ChromePageOptions {
  width: number;
  height: number;
  /** The whole run, Chrome's start included, ms; past it the work is abandoned with `timeoutMessage`. */
  timeoutMs: number;
  timeoutMessage: string;
}

/**
 * Starts a fresh headless Chrome (a temporary profile: no cookies, sign-ins or extensions of anyone's), opens one page
 * at `width` × `height` with downloads refused, runs `work` on it, and ends Chrome and removes the profile, whatever
 * happened. `work` is abandoned past `timeoutMs`.
 */
export async function withChromePage<T>(chrome: string, options: ChromePageOptions, work: (page: ChromePage) => Promise<T>): Promise<T> {
  const profile = mkdtempSync(join(tmpdir(), 'open-artifacts-snapshot-'));
  const stderr = join(profile, 'chrome-stderr.log');
  const fd = openSync(stderr, 'a');
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      // Keep this temporary profile independent of the macOS login keychain.
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
      `--window-size=${options.width},${options.height}`,
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-component-update',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', fd] },
  );
  closeSync(fd);
  let ws: WebSocket | null = null;
  let endpoint: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = async (): Promise<void> => {
    clearTimeout(timer);
    try {
      ws?.close();
    } catch {
      /* already closed */
    }
    // The browser may be a process this one never started (see ./chrome.ts): end it over DevTools first, then the
    // child. Chrome's helper processes can still be writing into the profile just after the browser is gone: wait for
    // the child to exit before removing the folder, and never fail a picture already taken over a temporary folder.
    const browser = endpoint ?? activePortEndpoint(profile);
    if (browser) await closeBrowserAt(browser);
    await stopChild(child, { graceMs: 0, settleMs: 3000 });
    removeProfile(profile);
  };
  const run = async (): Promise<T> => {
    const readStderr = (): string => {
      try {
        return readFileSync(stderr, 'utf8');
      } catch {
        return ''; // not written yet
      }
    };
    endpoint = await waitForDevTools({ child, profile, stderr: readStderr, timeoutMs: Math.min(CHROME_START_MS, options.timeoutMs) });
    const socket = new WebSocket(endpoint);
    ws = socket;
    await new Promise<void>((opened, failed) => {
      socket.addEventListener('open', () => opened(), { once: true });
      socket.addEventListener('error', () => failed(new Error('could not connect to Chrome')), { once: true });
    });
    let nextId = 1;
    const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; method: string }>();
    const listeners = new Set<(message: CdpMessage) => void>();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as CdpMessage;
      if (message.id !== undefined) {
        const waiting = pending.get(message.id);
        pending.delete(message.id);
        if (!waiting) return;
        if (message.error) waiting.reject(new Error(`${waiting.method}: ${message.error.message}`));
        else waiting.resolve(message.result ?? {});
      } else {
        for (const listener of listeners) listener(message);
      }
    });
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> =>
      new Promise((resolveSend, reject) => {
        const id = nextId++;
        pending.set(id, { resolve: resolveSend, reject, method });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });

    const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width: options.width, height: options.height, deviceScaleFactor: 1, mobile: false }, sessionId);
    // A page that starts a download while it is open saves nothing on this computer.
    await send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
    const on: ChromePage['on'] = (listener) => {
      const wrapped = (message: CdpMessage): void => {
        if (message.sessionId === sessionId && message.method) listener(message.method, message.params ?? {});
      };
      listeners.add(wrapped);
      return () => void listeners.delete(wrapped);
    };
    const page: ChromePage = {
      send: (method, params = {}, browser = false) => send(method, params, browser ? undefined : sessionId),
      evaluate: async (expression, awaitPromise = false) => {
        const out = (await send('Runtime.evaluate', { expression, returnByValue: true, ...(awaitPromise ? { awaitPromise: true } : {}) }, sessionId).catch(() => null)) as {
          result?: { value?: unknown };
        } | null;
        return out?.result?.value;
      },
      on,
      devtools: {
        send,
        listen: (listener) => {
          const wrapped = (message: CdpMessage): void => {
            if (message.method) listener(message.method, message.params ?? {}, message.sessionId);
          };
          listeners.add(wrapped);
          return () => void listeners.delete(wrapped);
        },
      },
      sessionId,
      loaded: () =>
        new Promise<void>((done) => {
          const stop = on((method) => {
            if (method !== 'Page.loadEventFired') return;
            stop();
            done();
          });
        }),
    };
    return work(page);
  };
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(options.timeoutMessage)), options.timeoutMs);
      }),
    ]);
  } finally {
    await cleanup();
  }
}

/** Keep Chrome's base64 data intact for previews. Only PNG callers need the decoded bytes. */
async function capturePage(
  chrome: string, request: SnapshotRequest, format: 'png' | 'jpeg', frameCapture = false,
): Promise<{ data: string; read: unknown; inner?: InnerLook }> {
  const options = { width: request.width, height: request.height, timeoutMs: request.timeoutMs ?? 45_000, timeoutMessage: 'the page took too long to draw' };
  return withChromePage(chrome, options, async (page) => {
    if (frameCapture) {
      await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `if (window === window.top) document.addEventListener('readystatechange', () => {
          document.documentElement?.setAttribute('data-frame-capture', '');
        }, { once: true });`,
      });
    }
    if (request.scheme) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: request.scheme }] });
    // The page inside a viewer: watched from before it loads (./snapshot-look.ts).
    const inner = request.page ? await watchInnerPage(page.devtools, page.sessionId, request.page) : null;
    const loaded = page.loaded();
    const navigated = (await page.send('Page.navigate', { url: request.url })) as { errorText?: string };
    if (navigated.errorText) throw new Error(`the page did not load: ${navigated.errorText}`);
    await Promise.race([loaded, sleep(15_000)]);
    const ready = request.ready ?? DEFAULT_READY;
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      if ((await page.evaluate(`!!(${ready})`)) === true) break;
      await sleep(150);
    }
    let clip = request.area ? areaIn(await page.evaluate(request.area), request) : null;
    while (request.area && !clip && Date.now() < until) {
      await sleep(250);
      clip = areaIn(await page.evaluate(request.area), request);
    }
    await sleep(request.settleMs ?? 1500);
    if (inner) await inner.prepare();
    if (clip && request.area) clip = areaIn(await page.evaluate(request.area), request) ?? clip;
    const capture = async (): Promise<string> => ((await page.send('Page.captureScreenshot', {
      format,
      ...(format === 'jpeg' ? { quality: 84 } : {}),
      ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    })) as { data: string }).data;
    const readNow = async (): Promise<unknown> =>
      request.read ? Promise.race([page.evaluate(request.read, true), sleep(10_000).then(() => undefined)]) : undefined;
    const data = await capture();
    const read = await readNow();
    return inner ? { data, read, inner: await inner.finish(capture, request.read ? readNow : undefined, data) } : { data, read };
  });
}
