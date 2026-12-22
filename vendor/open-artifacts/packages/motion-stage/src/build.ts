import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { extname, resolve } from 'node:path';
import { build } from 'esbuild';
import { BUILTIN_FONT_FILES, BUILTIN_FONT_FILES_DIR } from '@openartifactsai/motion-core';
import { inScript } from './host.ts';
import { ANIM_PLAYER_ID, MOTIFS_ID, OFFLINE_RUNTIME_ID } from './offline/data.ts';

export interface BuiltScript {
  script: string;
  /** Absolute paths of the source files that went into it, for a dev server to watch. */
  inputs: string[];
}

const here = fileURLToPath(new URL('.', import.meta.url));
const entryExtension = extname(fileURLToPath(import.meta.url));

/** Both scripts run as classic scripts: the stage in a srcdoc frame, the player in a page saved to disk. */
async function bundle(entry: string): Promise<BuiltScript> {
  const result = await build({
    entryPoints: [resolve(here, entry.replace(/\.ts$/, entryExtension))],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    write: false,
    logLevel: 'silent',
    absWorkingDir: here,
    metafile: true,
    // A classic script has no import.meta: the model's font file URLs, which the stage never reads, are made against a base that parses.
    define: { 'import.meta.url': '"file:///"' },
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error('esbuild gave no output for ' + entry);
  const inputs = Object.keys(result.metafile.inputs).map((input) => resolve(here, input));
  return { script: output.text, inputs };
}

/** The stage runtime built afresh, with its inputs: for a dev server, which builds it again when one changes. */
export const buildStageRuntimeFresh = (): Promise<BuiltScript> => bundle('./runtime/main.ts');

let runtime: Promise<string> | null = null;
let player: Promise<string> | null = null;

/** The stage runtime, the script the frame runs before any film code: built once per process. */
export function buildStageRuntime(): Promise<string> {
  runtime ??= bundle('./runtime/main.ts').then((built) => built.script, (error: unknown) => {
    runtime = null;
    throw error;
  });
  return runtime;
}

/** The standalone player, which mounts the stage runtime from the page's `#stage-runtime` element. */
export function buildOfflinePlayer(): Promise<string> {
  player ??= bundle('./offline/main.ts').then((built) => built.script, (error: unknown) => {
    player = null;
    throw error;
  });
  return player;
}

let animPlayer: Promise<string> | null = null;

/** The player for animation files: a script of its own, sent to the stage only for a film whose code names `kit.animFile`. */
export function buildAnimPlayer(): Promise<string> {
  animPlayer ??= Promise.all([bundle('./anim-player/main.ts'), readFile(createRequire(import.meta.url).resolve('lottie-web/LICENSE.md'), 'utf8')]).then(
    ([built, license]) => '/*! lottie-web\n' + license.trim().replace(/\*\//g, '* /') + '\n*/\n' + built.script,
    (error: unknown) => {
      animPlayer = null;
      throw error;
    },
  );
  return animPlayer;
}

let motifs: Promise<string> | null = null;

/** The motifs (`kit.motifs`): a script of their own, sent to the stage only for a film whose code names them. */
export function buildMotifs(): Promise<string> {
  motifs ??= bundle('./motifs/main.ts').then((built) => built.script, (error: unknown) => {
    motifs = null;
    throw error;
  });
  return motifs;
}

let driver: Promise<string> | null = null;

function buildToolsDriver(): Promise<string> {
  driver ??= bundle('./tools/main.ts').then((built) => built.script, (error: unknown) => {
    driver = null;
    throw error;
  });
  return driver;
}

/**
 * Film code reaches nothing outside the page, and the page nothing outside itself. The page compiles the flash
 * analysis's WebAssembly (the film's stage frame keeps its own, stricter policy).
 */
export const TOOLS_CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

/**
 * The tools page: one self-contained HTML file, the stage runtime and its driver inside it, that shows no UI and
 * sets `window.filmTools` (see `./tools`) for a headless browser to load a film into and take stills from.
 */
export async function buildToolsPage(): Promise<string> {
  const files = new Set([...BUILTIN_FONT_FILES.keys(), ...Array.from(BUILTIN_FONT_FILES.values(), face => face.licence)]);
  const fontData = Object.fromEntries(await Promise.all([...files].map(async file => {
    const bytes = await readFile(new URL(file, BUILTIN_FONT_FILES_DIR));
    return [file, file.endsWith('.woff2') ? 'data:font/woff2;base64,' + bytes.toString('base64') : bytes.toString('utf8')];
  })));
  const [runtime, tools, anim, drawn] = await Promise.all([buildStageRuntime(), buildToolsDriver(), buildAnimPlayer(), buildMotifs()]);
  return (
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${TOOLS_CONTENT_SECURITY_POLICY}">` +
    '<title>Film tools</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#111}</style></head><body>' +
    `<script type="text/plain" id="${OFFLINE_RUNTIME_ID}">${inScript(runtime)}</script>` +
    `<script type="text/plain" id="${ANIM_PLAYER_ID}">${inScript(anim)}</script>` +
    `<script type="text/plain" id="${MOTIFS_ID}">${inScript(drawn)}</script>` +
    `<script type="application/json" id="card-fonts">${JSON.stringify(fontData).replaceAll('<', '\\u003c')}</script>` +
    `<script>${inScript(tools)}</script></body></html>`
  );
}
