/**
 * Fonts people add to a design, from a file or from the fonts installed on
 * their computer. The files are uploaded as assets and listed, one
 * `@font-face` rule each, in the project's font list; an artboard that uses
 * a family gets its rules too, so the page loads the font wherever it opens.
 */

import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  ADDED_FONTS_FILE,
  addedFamilies,
  cleanFamily,
  faceFromFileName,
  faceOfFile,
  facesOf,
  FONT_FILE_LIMIT,
  fontFaceRule,
  fontFormat,
  fontMime,
  readAddedFonts,
  sharedRefusal,
  withAddedFaces,
  writeAddedFonts,
  type AddedFace,
  type FontMime,
  type FontRefusal,
  isPostScriptName,
} from '../lib/font-files.ts';
import { artifactPath, maybeSession } from './session.ts';

/** Whether this page may list the fonts installed here. */
export type LocalFontAccess = 'unsupported' | 'prompt' | 'granted' | 'denied';

interface InstalledFace {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob(): Promise<Blob>;
}

interface AddedFontsState {
  faces: AddedFace[];
  loaded: boolean;
  access: LocalFontAccess;
  /** Installed families, once the page may see them. */
  installed: string[];
}

export const useAddedFonts = create<AddedFontsState>(() => ({ faces: [], loaded: false, access: 'unsupported', installed: [] }));

let installedFaces: InstalledFace[] = [];

type FontWindow = Window & { queryLocalFonts?: () => Promise<InstalledFace[]> };

const registered = new Set<string>();

/** Lets the editor's own menus and previews draw the added faces. */
function register(faces: readonly AddedFace[]): void {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  for (const face of faces) {
    const rule = fontFaceRule(face);
    if (registered.has(rule)) continue;
    registered.add(rule);
    const local = face.local ? `local("${face.local}"), ` : '';
    const loaded = new FontFace(face.family, `${local}url("${face.src}") format("${face.format}")`, { style: face.style, weight: face.weight, display: 'swap' });
    document.fonts.add(loaded);
    void loaded.load().catch(() => {});
  }
}

let loading: Promise<void> | null = null;

/** Reads the project's font list once, and whether installed fonts can be listed. */
export function loadAddedFonts(): Promise<void> {
  loading ??= (async () => {
    const session = maybeSession();
    let text = '';
    if (session) {
      // Read only a file that is there: most designs have no added fonts.
      const path = artifactPath(ADDED_FONTS_FILE);
      if (await session.artifact.list().then(files => path in files, () => false)) text = await session.artifact.readText(path).catch(() => '');
    }
    const faces = readAddedFonts(text);
    register(faces);
    const access = await localFontAccess();
    useAddedFonts.setState({ faces, loaded: true, access });
    if (access === 'granted') await showInstalledFonts({ quiet: true });
  })();
  return loading;
}

async function localFontAccess(): Promise<LocalFontAccess> {
  if (typeof window === 'undefined' || !(window as FontWindow).queryLocalFonts) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name: 'local-fonts' as PermissionName });
    return status.state === 'granted' ? 'granted' : status.state === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'prompt';
  }
}

export const addedFamilyNames = (faces: readonly AddedFace[]): string[] => addedFamilies(faces);

/** The rules an artboard needs to show this family; none for a family no one added. */
export const fontFacesFor = (family: string): string[] => facesOf(useAddedFonts.getState().faces, family).map(fontFaceRule);

async function saveFaces(added: readonly AddedFace[]): Promise<void> {
  const session = maybeSession();
  if (!session) throw new Error('no session');
  const faces = withAddedFaces(useAddedFonts.getState().faces, added);
  await session.artifact.publish({ [artifactPath(ADDED_FONTS_FILE)]: { content: writeAddedFonts(faces) } });
  register(added);
  useAddedFonts.setState({ faces });
}

async function upload(data: ArrayBuffer | Blob, mime: FontMime, name: string): Promise<string | FontRefusal> {
  const assets = maybeSession()?.assets;
  if (!assets) return 'failed';
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  if (blob.size > FONT_FILE_LIMIT || (assets.maxBytes !== undefined && blob.size > assets.maxBytes)) return 'too-large';
  try {
    return (await assets.upload(blob, { name })).url;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 'too_large' || code === 'too-large' ? 'too-large' : 'failed';
  }
}

async function readFontFile(file: File, known: readonly string[]): Promise<AddedFace | FontRefusal> {
  if (file.size > FONT_FILE_LIMIT) return 'too-large';
  const data = await file.arrayBuffer();
  const mime = fontMime(new Uint8Array(data, 0, Math.min(4, data.byteLength)));
  if (!mime) return 'not-a-font';
  const usable = await new FontFace('font-check', data).load().then(() => true, () => false);
  if (!usable) return 'not-a-font';
  const face = faceOfFile(file.name, mime, data, known);
  if (!face.family) return 'not-a-font';
  const src = await upload(data, mime, file.name);
  if (src === 'too-large' || src === 'failed' || src === 'not-a-font') return src;
  return { ...face, src, format: fontFormat(mime) };
}

/** Says how adding went: the families now in the Font menu, and why any file was left out. */
function report(families: readonly string[], refused: readonly FontRefusal[]): void {
  if (families.length > 1) toast.add({ title: fontsAddedMessage(families.length) });
  const reason = sharedRefusal(refused);
  if (reason) toast.add({ title: refusalMessage(reason, refused.length) });
}

/** Adds font files; returns the families they hold. */
export async function addFontFiles(files: readonly File[], known: readonly string[]): Promise<string[]> {
  const results = await Promise.all(files.map((file) => readFontFile(file, [...known, ...addedFamilies(useAddedFonts.getState().faces)]).catch((): FontRefusal => 'failed')));
  const faces = results.filter((result): result is AddedFace => typeof result !== 'string');
  const refused = results.filter((result): result is FontRefusal => typeof result === 'string');
  if (faces.length) {
    try {
      await saveFaces(faces);
    } catch {
      report([], [...refused, ...faces.map((): FontRefusal => 'failed')]);
      return [];
    }
  }
  const families = addedFamilies(faces);
  report(families, refused);
  return families;
}

/** Asks to list installed fonts; says so when the page may not, unless `quiet`. */
export async function showInstalledFonts(options: { quiet?: boolean } = {}): Promise<boolean> {
  const query = (window as FontWindow).queryLocalFonts;
  if (!query) return false;
  try {
    installedFaces = await query();
  } catch {
    installedFaces = [];
  }
  if (!installedFaces.length) {
    useAddedFonts.setState({ access: await localFontAccess() });
    if (!options.quiet) toast.add({ title: uiText('This page isn\u2019t allowed to see your fonts. To find one, type its full name.') });
    return false;
  }
  const installed = [...new Set(installedFaces.map((face) => face.family))].sort((a, b) => a.localeCompare(b));
  useAddedFonts.setState({ access: 'granted', installed });
  return true;
}

/** Whether this family is installed here, once installed fonts are listed. */
export const isInstalledFamily = (family: string): boolean => installedFaces.some((face) => face.family.toLowerCase() === family.toLowerCase());

/** Whether installed fonts are listed, so a family missing from the list is known to be missing. */
export const installedListed = (): boolean => installedFaces.length > 0;

/** Whether the design carries this family's files. */
export const isAddedFamily = (family: string): boolean => facesOf(useAddedFonts.getState().faces, family).length > 0;

/**
 * Copies an installed family's normal and italic faces into the design, so
 * everyone who opens it sees the font. Returns false when nothing was copied.
 */
export async function copyInstalledFamily(family: string): Promise<boolean> {
  const faces = installedFaces.filter((face) => face.family.toLowerCase() === family.toLowerCase());
  const added: AddedFace[] = [];
  const refused: FontRefusal[] = [];
  for (const one of faces) {
    const blob = await one.blob().catch(() => null);
    if (!blob) {
      refused.push('failed');
      continue;
    }
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    // A collection (.ttc) can't be used on a page; the family stays local.
    const mime = fontMime(head);
    if (!mime) continue;
    const { style, weight } = faceFromFileName(`x-${one.style.replace(/\s+/g, '')}`, []);
    const src = await upload(blob, mime, `${one.postscriptName || one.fullName}.${fontFormat(mime) === 'truetype' ? 'ttf' : fontFormat(mime) === 'opentype' ? 'otf' : fontFormat(mime)}`);
    if (src === 'too-large' || src === 'failed' || src === 'not-a-font') {
      refused.push(src);
      continue;
    }
    added.push({ family: cleanFamily(family), style, weight, src, format: fontFormat(mime), ...(isPostScriptName(one.postscriptName) ? { local: one.postscriptName } : {}) });
  }
  if (added.length) {
    try {
      await saveFaces(added);
    } catch {
      refused.push(...added.map((): FontRefusal => 'failed'));
      added.length = 0;
    }
  }
  report([], refused);
  return added.length > 0;
}

export function fontsAddedMessage(count: number): string {
  return count === 1 ? uiText('1 font added to the Font menu.') : uiFormat`${count} fonts added to the Font menu.`;
}

export function refusalMessage(reason: FontRefusal, count: number): string {
  if (reason === 'not-a-font') {
    return count === 1 ? uiText('One file can\u2019t be used. Add a .ttf, .otf, .woff, or .woff2 font.') : uiFormat`${count} files can\u2019t be used. Add .ttf, .otf, .woff, or .woff2 fonts.`;
  }
  if (reason === 'too-large') {
    return count === 1
      ? uiText('One font file is over the 32 MB limit. Try its .woff2 version, which is smaller.')
      : uiFormat`${count} font files are over the 32 MB limit. Try their .woff2 versions, which are smaller.`;
  }
  return count === 1 ? uiText('One font file couldn\u2019t be added. Try again, or try another file.') : uiFormat`${count} font files couldn\u2019t be added. Try again, or try other files.`;
}
