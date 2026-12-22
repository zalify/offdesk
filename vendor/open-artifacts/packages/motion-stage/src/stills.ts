/**
 * Stills of a video artifact, drawn as its export draws them, by a headless Chromium driving the tools page (see
 * `./tools`). It needs only Node (22 or later: it uses the built-in WebSocket) and a Chromium: `CHROME_PATH`, else one
 * from Playwright's browser cache, else Chrome or Chromium where the system keeps it. It speaks the DevTools protocol
 * itself, so it installs nothing. Shared by `scripts/stills.mjs` and the `open-artifacts stills` command.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stopChild } from '@openartifactsai/server-sdk/child';
import { closeBrowserAt, removeProfile, waitForDevTools } from '@openartifactsai/server-sdk/chrome';
import {
  BAND_TRACKS,
  parseFilmAsset,
  documentsInViewRatio,
  filmExtraRatios,
  FILM_COLLECTIONS,
  isPlainObject,
  readFilmVersions,
  sameShape,
  shapeOfRatio,
  VERSION_COLLECTIONS,
  versionFilmDocuments,
  type JsonObject,
} from '@openartifactsai/motion-core';
import type { RenderMode } from './protocol.ts';
import type { SceneLevels, ScoreReport, ToolsFiles, ToolsLoad, ToolsLogLine } from './tools/types.ts';
import { flashFoundLine, LOOK_FLASH_SECONDS, type FlashScan } from './tools/flash-spans.ts';

/** A stills request that cannot be met: printed as it is, without a stack. */
export class StillsError extends Error {}

export interface StillsRequest {
  /** The artifact folder: db/ (film/, modules/, assets/) and _blobs/. */
  root: string;
  /** Played seconds. */
  times: number[];
  /** Times the film's own size, above 0 and at most 4. */
  scale: number;
  mode: RenderMode;
  /** Where the PNGs go; a new temporary folder when `null`. */
  out: string | null;
  /** A version other than the first, by its id; the first when left out. */
  version?: string;
  /** An aspect ratio the film lists besides its own (`9:16`); its own when left out. */
  ratio?: string;
  /** Print one JSON object at the end ({@link StillsJson}) instead of lines. */
  json?: boolean;
}

/** What `stills --json` prints: one object, once everything is drawn. */
export interface StillsJson {
  problems: string[];
  /** Set when the film did not load; nothing else is then filled in. */
  error?: string;
  film: { width: number; height: number; fps: number; duration: number; scenes: unknown } | null;
  /** The version drawn (`null`: the first) and the aspect ratio drawn (`null`: the film's own). */
  view: { version: string | null; ratio: string | null };
  stills: Array<{ t: number; file: string } | { t: number; error: string }>;
  score: ScoreReport | null;
  /** The band's levels per scene; null for a score with no band, or when they could not be measured. */
  levels: SceneLevels[] | null;
  heard?: string[];
  holds?: string[];
  log: ToolsLogLine[];
}

export const STILLS_MAX_SCALE = 4;

/** The tools page's file name beside a built `open-artifacts` command. */
export const STILLS_TOOLS_PAGE = 'motion-tools.html';

/** Played seconds, comma-separated (`0.8,2.4,5`); `null` when any is not a second of the film. */
export function parseStillTimes(text: string): number[] | null {
  const times = text.split(',').map((part) => (part.trim() === '' ? Number.NaN : Number(part)));
  return times.length > 0 && times.every((t) => Number.isFinite(t) && t >= 0) ? times : null;
}

/** The scale a still is drawn at, or `null` outside (0, 4]. */
export function parseStillScale(text: string | undefined): number | null {
  if (text === undefined) return 1;
  const scale = Number(text);
  return scale > 0 && scale <= STILLS_MAX_SCALE ? scale : null;
}

/** The PNG a time is written to. */
export const stillFileName = (t: number): string => 't_' + t.toFixed(3) + '.png';

const plainFile = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** The film's documents (film/, modules/, assets/ and its versions; never people's own data/) and the uploads its assets name. */
export function readStillsFilm(root: string, warn: (line: string) => void = () => undefined): { documents: Record<string, string>; blobs: Record<string, string> } {
  const db = join(root, 'db');
  if (!plainFile(join(db, 'film', 'meta.json'))) throw new StillsError(root + ' is not a motion artifact: it has no db/film/meta.json.');
  const documents: Record<string, string> = {};
  for (const collection of [...FILM_COLLECTIONS, ...VERSION_COLLECTIONS]) {
    const folder = join(db, collection);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) {
      if (!name.endsWith('.json')) continue;
      const path = join(folder, name);
      if (!plainFile(path)) {
        warn('skipped ' + path + ': not a plain file');
        continue;
      }
      documents[collection + '/' + name.slice(0, -'.json'.length)] = readFileSync(path, 'utf8');
    }
  }
  const blobs: Record<string, string> = {};
  const uploads = join(root, '_blobs');
  const stored = existsSync(uploads) ? readdirSync(uploads) : [];
  for (const [path, text] of Object.entries(documents)) {
    if (!path.startsWith('assets/')) continue;
    let ref = '';
    try {
      const data: unknown = JSON.parse(text);
      const asset = parseFilmAsset(path.slice(7), data);
      if (asset?.local) {
        if (asset.local.copies === false || !asset.local.preview) continue;
        ref = asset.local.preview.ref;
      } else ref = isPlainObject(data) && typeof data.ref === 'string' ? data.ref : '';
    } catch {
      continue;
    }
    const id = /^\/?_blob\/([0-9a-f]{32})$/.exec(ref)?.[1];
    if (id === undefined || id in blobs) continue;
    const file = stored.find((name) => name === id || name.startsWith(id + '.'));
    if (file !== undefined && plainFile(join(uploads, file))) blobs[id] = readFileSync(join(uploads, file)).toString('base64');
  }
  return { documents, blobs };
}

const parsed = (text: string): JsonObject | null => {
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
};

/** The documents the view draws: version `version` (the first when left out) at aspect ratio `ratio` (its own when left out). */
export function stillsDocumentsFor(documents: Readonly<Record<string, string>>, view: { version?: string; ratio?: string }): Record<string, string> {
  const isFilm = (path: string): boolean => FILM_COLLECTIONS.some((collection) => path.startsWith(collection + '/'));
  if (view.version === undefined && view.ratio === undefined) return Object.fromEntries(Object.entries(documents).filter(([path]) => isFilm(path)));
  const stored = new Map<string, JsonObject>();
  for (const [path, text] of Object.entries(documents)) {
    const value = parsed(text);
    if (value !== null) stored.set(path, value);
  }
  const versions = readFilmVersions(stored);
  const version = view.version ?? null;
  if (version !== null && !versions.records.some((record) => record.id === version)) {
    const ids = versions.records.map((record) => record.id);
    throw new StillsError(ids.length === 0 ? 'The film has no other versions.' : `No version ${version}: the film's other versions are ${ids.join(', ')}.`);
  }
  const film = versionFilmDocuments(stored, version, versions);
  let ratio = view.ratio ?? null;
  if (ratio !== null) {
    const shapes = filmExtraRatios(film);
    const asked = shapeOfRatio(ratio);
    const found = asked === null ? undefined : shapes.find((shape) => sameShape(shape, asked));
    if (found === undefined)
      throw new StillsError(shapes.length === 0 ? 'The film is laid out in its own aspect ratio only.' : `The film is not laid out in ${ratio}: it lists ${shapes.map((shape) => shape.ratio).join(', ')}.`);
    ratio = found.ratio;
  }
  const drawn = documentsInViewRatio(film, { version, ratio });
  return Object.fromEntries([...drawn].filter(([path]) => isFilm(path)).map(([path, value]) => [path, JSON.stringify(value)]));
}

const safeList = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** A Chrome or Chromium to draw with: `CHROME_PATH`, Playwright's cache, then the system's. */
export function findChromium(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CHROME_PATH) {
    if (existsSync(env.CHROME_PATH)) return env.CHROME_PATH;
    throw new StillsError('CHROME_PATH does not exist: ' + env.CHROME_PATH);
  }
  const caches = [env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), 'Library', 'Caches', 'ms-playwright'), join(homedir(), '.cache', 'ms-playwright'), '/opt/pw-browsers'].filter(
    (path): path is string => path !== undefined && path !== '' && existsSync(path),
  );
  const found: string[] = [];
  for (const cache of caches) {
    for (const build of safeList(cache).sort().reverse()) {
      const home = join(cache, build);
      if (build.startsWith('chromium_headless_shell-')) for (const sub of safeList(home)) found.push(join(home, sub, 'chrome-headless-shell'));
      else if (build.startsWith('chromium-')) {
        found.push(join(home, 'chrome-linux', 'chrome'), join(home, 'chrome-linux64', 'chrome'));
        for (const sub of safeList(home)) found.push(join(home, sub, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'));
      }
    }
  }
  found.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );
  const binary = found.find((path) => existsSync(path));
  if (binary === undefined) throw new StillsError('No Chromium found. Set CHROME_PATH to a Chrome or Chromium binary.');
  return binary;
}

// The film's code gets no network: every host resolves to nothing, through a proxy that is not there.
const CHROMIUM_ARGS = [
  '--headless=new',
  '--remote-debugging-port=0',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-component-update',
  '--mute-audio',
  '--hide-scrollbars',
  '--force-color-profile=srgb',
  '--font-render-hinting=none',
  '--disable-lcd-text',
  // Use the same antialiasing at rotated 2D edges across fresh processes. WebGL stays available.
  '--disable-accelerated-2d-canvas',
  '--window-size=1920,1080',
  '--host-resolver-rules=MAP * ^NOTFOUND',
  '--proxy-server=http://127.0.0.1:9',
  '--proxy-bypass-list=<-loopback>',
];

/**
 * Starts Chromium on `profile`; `child` is known at once, `url` (its DevTools address) once it says where it serves.
 * The browser may be a process this one never started (see server-sdk's chrome.ts): it is ended over DevTools.
 */
function launch(binary: string, profile: string): { child: ChildProcess; url: Promise<string> } {
  // Keep this temporary profile independent of the macOS login keychain: under a HOME that has none, Chrome stops to
  // ask the person for one.
  const keychain = process.platform === 'darwin' ? ['--use-mock-keychain'] : [];
  const child = spawn(binary, [...CHROMIUM_ARGS, ...keychain, '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    said += String(chunk);
  });
  return { child, url: waitForDevTools({ child, profile, stderr: () => said, timeoutMs: 30000, name: 'Chromium' }) };
}

interface Browser {
  navigate(to: string): Promise<unknown>;
  evaluate<T>(expression: string): Promise<T>;
  /** Hangs up; the browser itself is ended with `closeBrowserAt`. */
  close(): void;
}

interface Waiter {
  done(value: unknown): void;
  fail(error: Error): void;
}

interface DevToolsReply {
  id?: number;
  result?: unknown;
  error?: { message: string };
}

/** The DevTools protocol over one WebSocket, commands sent to one page's session. */
async function connect(url: string): Promise<Browser> {
  const socket = new WebSocket(url);
  await new Promise<void>((done, fail) => {
    socket.onopen = () => done();
    socket.onerror = () => fail(new Error('could not reach Chromium at ' + url));
  });
  let id = 0;
  const pending = new Map<number, Waiter>();
  socket.onmessage = (event: MessageEvent) => {
    const message = JSON.parse(String(event.data)) as DevToolsReply;
    const waiter = message.id === undefined ? undefined : pending.get(message.id);
    if (waiter === undefined || message.id === undefined) return;
    pending.delete(message.id);
    if (message.error) waiter.fail(new Error(message.error.message));
    else waiter.done(message.result);
  };
  const send = <T>(method: string, params: object = {}, sessionId?: string): Promise<T> =>
    new Promise<T>((done, fail) => {
      pending.set(++id, { done: (value) => done(value as T), fail });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const { targetId } = await send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  return {
    navigate: (to) => send('Page.navigate', { url: to }, sessionId),
    async evaluate<T>(expression: string): Promise<T> {
      const { result, exceptionDetails } = await send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    close() {
      socket.close();
    },
  };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const signed = (db: number): string => (db > 0 ? '+' : '') + String(db);
const seconds = (t: number): string => String(Math.round(t * 100) / 100);

/** What an error line names before its first ": ", or null when it has no such head. */
function errorHead(text: string): string | null {
  const colon = text.indexOf(':');
  return colon > 0 && text[colon + 1] === ' ' ? text.slice(0, colon) : null;
}

const within = (part: string, most: number): boolean => part.length >= 1 && part.length <= most;
const isWordChars = (part: string): boolean => /^\w+$/.test(part);
/** A file of the film: up to 80 letters, digits, `_`, `.` or `-`, then `.js`. */
const isScriptFile = (head: string): boolean => head.endsWith('.js') && within(head.slice(0, -3), 80) && /^[\w.-]+$/.test(head.slice(0, -3));

/** `kit.move: <what> must …`: the call itself was wrong, not the film. */
function isMoveMisuse(rest: string): boolean {
  const space = rest.search(/\s/);
  return space > 0 && rest.startsWith(' must ', space);
}

/** The most seconds a look spends reading how a reel uses its frame. */
const LOOK_SPACE_SECONDS = 45;

const CHECK_PLACES = ['words over content', 'words cut off', 'screen cut off', 'empty space', 'small main thing', 'nothing moves'];
/** Lines listed late, by how they start: a picture that failed, an empty card, small crowding, a file that is not there. */
const LATE_STARTS: readonly (readonly [string, number])[] = [
  ["a picture didn't load ", 3],
  ['an empty card ', 4],
  ...['text over text ', 'words touch an edge ', 'words crowd an edge ', 'words leave their shape '].map((start) => [start, 5] as const),
  ['kit.assets: no asset', 6],
];

/**
 * How early a logged error is listed (lower first): the film's own errors, then what the checks found, a file that
 * is not there last.
 */
export function lookErrorRank(text: string): number {
  const head = errorHead(text);
  const rest = head === null ? '' : text.slice(head.length + 2);
  if (head !== null) {
    if (head === 'render' || head === 'kit.motifs' || isScriptFile(head)) return 0;
    if (head.startsWith('scene ') && within(head.slice('scene '.length), 80)) return 0;
    if (head === 'kit.motifs.join' && ['chapter ', 'chapters ', 'the join at '].some((start) => rest.startsWith(start))) return 2.2;
    if (head.startsWith('kit.motifs.') && isWordChars(head.slice('kit.motifs.'.length))) return 1;
    if (head === 'kit.move') return isMoveMisuse(rest) ? 1 : 4.5;
  }
  if (text.startsWith('text over text from ')) return 1.5;
  if (text.startsWith('words stacked at ')) return 2.2;
  for (const what of ['words', 'numbers']) for (const where of ['from', 'in the film']) if (text.startsWith(`too many ${what} ${where}`)) return 1.6;
  const place = CHECK_PLACES.find((each) => text.startsWith(`${each} from `));
  if (place !== undefined) return place.startsWith('words') || place.startsWith('screen') ? 2.2 : 4.5;
  return LATE_STARTS.find(([start]) => text.startsWith(start))?.[1] ?? 2;
}

/** The film's log in the order a look lists it: errors by {@link lookErrorRank}, in the order they came within a rank, then the rest. */
export function orderLookLog<T extends { level: string; text: string }>(log: readonly T[]): T[] {
  const rank = (entry: T): number => (entry.level === 'error' ? lookErrorRank(entry.text) : 10);
  return [...log.entries()].sort(([a, left], [b, right]) => rank(left) - rank(right) || a - b).map(([, entry]) => entry);
}

export function levelsLine(scene: SceneLevels): string {
  const tracks = BAND_TRACKS.flatMap((track) => {
    const level = scene.tracks[track];
    return level === undefined ? [] : [track + ' ' + signed(level[0]) + ' (loudest ' + signed(level[1]) + ')'];
  });
  return (
    'levels ' + scene.scene + ' ' + seconds(scene.at) + '-' + seconds(scene.at + scene.dur) + 's: all ' + signed(scene.all) + ' dB; ' +
    (tracks.length === 0 ? 'no track heard' : tracks.join(', '))
  );
}

/**
 * Draws the stills asked for with the tools page's HTML (`buildToolsPage`, or the copy a build ships), printing
 * through `say`: the film's problems, its size and length, each PNG's path, the score's counts, the band's levels
 * scene by scene (when the score has a band) and the film's own warnings and errors; with `json`, all of it as one
 * {@link StillsJson} at the end. Resolves to the exit code: 1 when the film did not load.
 */
export async function drawStills(request: StillsRequest, toolsPage: string, say: (line: string) => void = (line) => console.log(line)): Promise<number> {
  const root = resolve(request.root);
  const film = readStillsFilm(root, (line) => console.warn(line));
  const view = { ...(request.version !== undefined ? { version: request.version } : {}), ...(request.ratio !== undefined ? { ratio: request.ratio } : {}) };
  const files: ToolsFiles = { documents: stillsDocumentsFor(film.documents, view), blobs: film.blobs, mode: request.mode };
  const binary = findChromium();
  const work = mkdtempSync(join(tmpdir(), 'film-tools-'));
  const out = request.out === null ? mkdtempSync(join(tmpdir(), 'film-stills-')) : resolve(request.out);
  mkdirSync(out, { recursive: true });
  const page = join(work, 'tools.html');
  writeFileSync(page, toolsPage);
  const json = request.json === true;
  const report: StillsJson = { problems: [], film: null, view: { version: request.version ?? null, ratio: request.ratio ?? null }, stills: [], score: null, levels: null, log: [] };
  const line = (text: string): void => {
    if (!json) say(text);
  };
  let child: ChildProcess | null = null;
  let url: string | null = null;
  let browser: Browser | null = null;
  try {
    const launched = launch(binary, join(work, 'profile'));
    child = launched.child;
    url = await launched.url;
    browser = await connect(url);
    await browser.navigate(pathToFileURL(page).href);
    for (let i = 0; i < 100 && (await browser.evaluate<string>('typeof window.filmTools')) !== 'object'; i++) await new Promise((next) => setTimeout(next, 100));
    const loaded = await browser.evaluate<ToolsLoad>('window.filmTools.load(' + JSON.stringify(files) + ')');
    report.problems = loaded.problems;
    for (const problem of loaded.problems) line('problem: ' + problem);
    if ('error' in loaded) throw new Error('the film did not load: ' + loaded.error.message);
    const { width, height, fps, duration, scenes } = loaded.meta;
    report.film = { width, height, fps, duration, scenes };
    line(JSON.stringify(report.film));
    for (const [index, t] of request.times.entries()) {
      try {
        // Each frame is checked as a look checks it; what it finds comes back in the film's log.
        const ask = { scale: request.scale, check: true, toDraw: request.times.slice(index + 1) };
        const png = await browser.evaluate<string>('window.filmTools.frame(' + String(t) + ', ' + JSON.stringify(ask) + ')');
        const file = join(out, stillFileName(t));
        writeFileSync(file, Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
        report.stills.push({ t, file });
        line(file);
      } catch (error) {
        report.stills.push({ t, error: messageOf(error) });
        line('frame ' + String(t) + ' failed: ' + messageOf(error));
      }
    }
    report.score = await browser.evaluate<ScoreReport | null>('window.filmTools.scoreReport()');
    line('score: ' + JSON.stringify(report.score));
    // Levels are extra: a page that cannot measure them leaves them out and the stills stand.
    const mix = await browser
      .evaluate<{ levels: SceneLevels[] | null; faults: string[] } | null>('window.filmTools.sound?.() ?? null')
      .catch(() => null);
    report.levels = mix
      ? mix.levels
      : await browser.evaluate<SceneLevels[] | null>('window.filmTools.soundLevels?.() ?? null').catch(() => null);
    if (mix?.faults.length) {
      report.heard = mix.faults;
      for (const note of mix.faults) line('sound \u00b7 ' + note);
    }
    if (request.times.length > 1) {
      const notes = await browser.evaluate<string[]>('window.filmTools.holds?.(3500) ?? []').catch(() => []);
      if (notes.length) {
        report.holds = notes;
        for (const note of notes) line('picture \u00b7 ' + note);
      }
    }
    for (const scene of report.levels ?? []) line(levelsLine(scene));
    // A look over a reel made with the motifs also reads how it uses its frame, start to end; what it finds is logged.
    if (request.times.length > 1) await browser.evaluate('window.filmTools.space(' + String(LOOK_SPACE_SECONDS * 1000) + ')').catch(() => null);
    report.log = orderLookLog((await browser.evaluate<ToolsLogLine[]>('window.filmTools.consoleLog()')).filter((entry) => entry.level !== 'log'));
    // A look at more than one moment is a look over the film: it also scans the film for flashing, for a few seconds.
    if (request.times.length > 1) {
      const scan = await browser.evaluate<FlashScan>('window.filmTools.flashes(' + String(LOOK_FLASH_SECONDS * 1000) + ')').catch(() => null);
      if (scan?.found) report.log.unshift({ level: 'error', text: flashFoundLine(scan.found) });
    }
    for (const entry of report.log) line('film ' + entry.level + ': ' + entry.text);
    if (json) say(JSON.stringify(report));
    return 0;
  } catch (error) {
    console.error(messageOf(error));
    if (json) say(JSON.stringify({ ...report, error: messageOf(error) }));
    return 1;
  } finally {
    // The browser first, over DevTools, then the child started (gone already when the browser started itself again),
    // then the folder its profile is in, which a browser just closed can still hold for a moment.
    browser?.close();
    if (url !== null) await closeBrowserAt(url);
    if (child !== null) await stopChild(child, { graceMs: 3000 });
    removeProfile(work);
  }
}
