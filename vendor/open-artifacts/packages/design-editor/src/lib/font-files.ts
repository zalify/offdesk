/**
 * Font files people add to a design: what a file is, the family, style and
 * weight it holds, and the `@font-face` rule that uses it. The rules live in
 * the project's font list and, once an artboard uses a family, in that
 * artboard's `<helmet>` so the page loads it wherever it opens.
 */

/** The picker's filter. */
export const FONT_FILE_TYPES = '.woff2,.woff,.ttf,.otf';
/** Larger files are refused before they are read. */
export const FONT_FILE_LIMIT = 32 * 1024 * 1024;
/** The project file that lists every added face, one rule a line. */
export const ADDED_FONTS_FILE = 'added-fonts.css';

export type FontMime = 'font/woff2' | 'font/woff' | 'font/ttf' | 'font/otf';

const FORMATS: Record<FontMime, string> = { 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'truetype', 'font/otf': 'opentype' };

/** What the first bytes say the file is; null for anything else. */
export function fontMime(head: Uint8Array): FontMime | null {
  const tag = String.fromCharCode(...head.slice(0, 4));
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'OTTO') return 'font/otf';
  if (tag === 'true' || (head[0] === 0 && head[1] === 1 && head[2] === 0 && head[3] === 0)) return 'font/ttf';
  return null;
}

export const fontFormat = (mime: FontMime): string => FORMATS[mime];

/** One face of an added family. */
export interface AddedFace {
  family: string;
  style: 'normal' | 'italic';
  /** `400`, or a range for a variable font: `100 900`. */
  weight: string;
  src: string;
  format: string;
  /** The installed face's PostScript name, tried before the file. */
  local?: string;
}

/** A family name a rule can hold: no quotes, braces or separators, at most 80 characters. */
export function cleanFamily(name: string): string {
  return name.replace(/["\\;{}<>,]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** CSS weights of the words fonts are named with, written without spaces. */
const WEIGHT_OF: Record<string, number> = {
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900,
};
/** Longest first, so "extrabold" is not read as "bold". */
const WEIGHT_NAMES = Object.keys(WEIGHT_OF).sort((a, b) => b.length - a.length);

/** Style and weight words at the end of a file name ("-BoldItalic", "_VariableFont_wght"). */
const FACE_WORDS = /(?:[\s_-]*(?:thin|hairline|extra[\s_-]?light|ultra[\s_-]?light|light|regular|normal|book|medium|semi[\s_-]?bold|demi[\s_-]?bold|extra[\s_-]?bold|ultra[\s_-]?bold|bold|black|heavy|italic|oblique|variablefont|variable|vf|[1-9]00))+$/i;

const isLower = (letter: string): boolean => letter !== letter.toUpperCase() && letter === letter.toLowerCase();
const isUpper = (letter: string): boolean => letter !== letter.toLowerCase() && letter === letter.toUpperCase();

/** "OpenSans" → "Open Sans", "IBMPlexMono" → "IBM Plex Mono", "noto_serif" → "noto serif". */
function spaceWords(stem: string): string {
  const letters = [...stem.replace(/[-_]+/g, ' ')];
  let out = '';
  letters.forEach((letter, at) => {
    const before = letters[at - 1] ?? '';
    const after = letters[at + 1] ?? '';
    if (isUpper(letter) && (isLower(before) || (isUpper(before) && isLower(after)))) out += ' ';
    out += letter;
  });
  return out.replace(/\s+/g, ' ').trim();
}

/** The weight the words at the end of a file name give: a number, a range for a variable font, or a named weight. */
function weightOfWords(words: string): string {
  if (words.includes('variable') || words.includes('vf')) return '100 900';
  const number = words.match(/[1-9]00/);
  if (number) return number[0];
  const named = WEIGHT_NAMES.find((name) => words.includes(name));
  return String(named ? WEIGHT_OF[named] : 400);
}

/**
 * The face a file name describes ("Inter-SemiBoldItalic.woff2"): the family
 * spelled as a family already known to the design when it is one.
 */
export function faceFromFileName(name: string, known: readonly string[]): Pick<AddedFace, 'family' | 'style' | 'weight'> {
  let base = name.replace(/\.[^.]+$/, '').replace(/\[[^\]]*\]/g, '');
  // "Name-VariableFont_wght,opsz": the axes after the marker say nothing about the face.
  const marker = base.toLowerCase().indexOf('variablefont_');
  if (marker >= 0) base = base.slice(0, marker + 'variablefont'.length);
  const stem = base.replace(FACE_WORDS, '') || base;
  const squash = (text: string) => text.replace(/[\s_-]+/g, '').toLowerCase();
  const words = squash(base.slice(stem.length));
  const spaced = spaceWords(stem);
  const titled = spaced.split(' ').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  const family = known.find((one) => squash(one) === squash(stem)) ?? titled;
  const italic = words.includes('italic') || words.includes('oblique');
  return { family: cleanFamily(family), style: italic ? 'italic' : 'normal', weight: weightOfWords(words) };
}

/** Reads the big-endian fields of an sfnt font (TrueType, OpenType). */
function sfntReader(data: ArrayBuffer) {
  const view = new DataView(data);
  const tables: Record<string, number> = {};
  const count = view.getUint16(4);
  for (let entry = 12; entry < 12 + count * 16; entry += 16) {
    const tag = String.fromCharCode(view.getUint8(entry), view.getUint8(entry + 1), view.getUint8(entry + 2), view.getUint8(entry + 3));
    tables[tag] = view.getUint32(entry + 8);
  }
  return { view, table: (tag: string): number | undefined => tables[tag] };
}

const fontWeight = (value: number): string => String(Math.min(1000, Math.max(1, value)));

/**
 * The family and weight a TrueType or OpenType file names for itself (its
 * `name`, `OS/2` and `fvar` tables); null when it names none.
 */
export function faceFromFontTables(data: ArrayBuffer): Pick<AddedFace, 'family' | 'weight'> | null {
  const { view, table } = sfntReader(data);
  const nameTable = table('name');
  if (nameTable === undefined) return null;
  const stringsAt = nameTable + view.getUint16(nameTable + 4);
  // Windows Unicode names only, US English preferred: family (1) and typographic family (16).
  const names: Partial<Record<1 | 16, { text: string; english: boolean }>> = {};
  const records = view.getUint16(nameTable + 2);
  for (let index = 0; index < records; index++) {
    const [platform, , language, nameId, length, offset] = [0, 2, 4, 6, 8, 10].map((field) => view.getUint16(nameTable + 6 + index * 12 + field));
    if (platform !== 3 || (nameId !== 1 && nameId !== 16)) continue;
    const english = language === 0x409;
    if (names[nameId] && !english) continue;
    const bytes = new Uint8Array(data, stringsAt + offset!, Math.min(length!, 160));
    names[nameId] = { text: new TextDecoder('utf-16be').decode(bytes), english };
  }
  const os2 = table('OS/2');
  const weightClass = os2 === undefined ? 0 : view.getUint16(os2 + 4);
  // The typographic family groups weights a legacy family name splits; trust it unless the font says otherwise.
  const legacyOnly = os2 !== undefined && view.getUint16(os2 + 6) !== 5;
  const family = (legacyOnly ? undefined : names[16]?.text) ?? names[1]?.text;
  if (family === undefined) return null;
  let weight = weightClass ? fontWeight(weightClass) : '400';
  const fvar = table('fvar');
  if (fvar !== undefined) {
    const axesAt = fvar + view.getUint16(fvar + 4);
    const axisSize = view.getUint16(fvar + 10);
    for (let index = 0; index < view.getUint16(fvar + 8); index++) {
      const axis = axesAt + index * axisSize;
      // Axis values are 16.16 fixed point: minimum at +4, maximum at +12.
      if (view.getUint32(axis) === 0x77676874) weight = `${fontWeight(Math.trunc(view.getInt32(axis + 4) / 65536))} ${fontWeight(Math.trunc(view.getInt32(axis + 12) / 65536))}`;
    }
  }
  return { family: cleanFamily(family), weight };
}

/** The face a file holds: from its own tables when it has them, else from its name. */
export function faceOfFile(fileName: string, mime: FontMime, data: ArrayBuffer, known: readonly string[]): Pick<AddedFace, 'family' | 'style' | 'weight'> {
  const fromName = faceFromFileName(fileName, known);
  if (mime !== 'font/ttf' && mime !== 'font/otf') return fromName;
  try {
    const fromTables = faceFromFontTables(data);
    return fromTables && fromTables.family ? { ...fromName, ...fromTables } : fromName;
  } catch {
    return fromName;
  }
}

/** The rule for a face, on one line. */
export function fontFaceRule(face: AddedFace): string {
  const local = face.local === undefined ? '' : `local("${face.local}"),`;
  return `@font-face{font-family:"${face.family}";font-style:${face.style};font-weight:${face.weight};font-display:swap;src:${local}url("${face.src}") format("${face.format}")}`;
}

/** A rule this module wrote; null for anything else. */
export function readFontFaceRule(line: string): AddedFace | null {
  const text = line.trim();
  if (!text.startsWith('@font-face{') || !text.endsWith('}')) return null;
  const fields = new Map<string, string>();
  for (const part of text.slice('@font-face{'.length, -1).split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) return null;
    fields.set(part.slice(0, colon), part.slice(colon + 1));
  }
  const quoted = (value: string | undefined) => (value && value.length > 1 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : null);
  const family = quoted(fields.get('font-family'));
  const style = fields.get('font-style');
  const weight = fields.get('font-weight') ?? '';
  if (fields.size !== 5 || fields.get('font-display') !== 'swap' || !family || cleanFamily(family) !== family) return null;
  if ((style !== 'normal' && style !== 'italic') || !/^\d+( \d+)?$/.test(weight)) return null;
  let src = fields.get('src') ?? '';
  let local: string | undefined;
  if (src.startsWith('local("')) {
    const end = src.indexOf('"),');
    local = src.slice('local("'.length, end);
    if (end < 0 || !isPostScriptName(local)) return null;
    src = src.slice(end + 3);
  }
  const url = /^url\("([^"]+)"\) format\("(\w+)"\)$/.exec(src);
  if (!url) return null;
  return { family, style, weight, src: url[1]!, format: url[2]!, ...(local ? { local } : {}) };
}

/** A PostScript name a `local()` source can name: letters, digits, `.`, `_`, `-`, up to 63 of them. */
export function isPostScriptName(name: string): boolean {
  return name.length > 0 && name.length <= 63 && [...name].every((letter) => /[A-Za-z0-9._-]/.test(letter));
}

/** The faces in the project's font list. */
export function readAddedFonts(text: string): AddedFace[] {
  return text.split('\n').map(readFontFaceRule).filter((face): face is AddedFace => face !== null);
}

/** The font list with these faces added; a face of the same family, style and weight is replaced. */
export function withAddedFaces(current: readonly AddedFace[], added: readonly AddedFace[]): AddedFace[] {
  const key = (face: AddedFace) => [face.family.toLowerCase(), face.style, face.weight].join();
  const replaced = new Set(added.map(key));
  return [...current.filter((face) => !replaced.has(key(face))), ...added];
}

export const writeAddedFonts = (faces: readonly AddedFace[]): string => faces.map((face) => `${fontFaceRule(face)}\n`).join('');

/** The families in the font list, each once, in the order they were added. */
export function addedFamilies(faces: readonly AddedFace[]): string[] {
  const out: string[] = [];
  for (const face of faces) if (!out.some((name) => sameName(name, face.family))) out.push(face.family);
  return out;
}

export const facesOf = (faces: readonly AddedFace[], family: string): AddedFace[] => faces.filter((face) => sameName(face.family, family));

/**
 * An artboard's template (the markup inside `<x-dc>`) with these rules in its
 * head: at the top of the first `<style>` in its `<helmet>`, else in a new
 * `<helmet>` after everything else, so no element moves and every address
 * stays as it was. The same text when it has them all.
 */
export function withFontFaces(template: string, rules: readonly string[]): string {
  const missing = rules.filter((rule) => !template.includes(rule));
  if (!missing.length) return template;
  const lines = missing.map((rule) => `${rule}\n`).join('');
  const helmet = /<helmet(?:\s[^>]*)?>([\s\S]*?)<\/helmet>/i.exec(template);
  const style = helmet && /<style(?:\s[^>]*)?>/i.exec(helmet[1]!);
  if (helmet && style) {
    const at = helmet.index + helmet[0].indexOf(helmet[1]!) + style.index + style[0].length;
    return `${template.slice(0, at)}\n${lines}${template.slice(at)}`;
  }
  const tail = /\s*$/.exec(template)!.index;
  return `${template.slice(0, tail)}\n<helmet><style>\n${lines}</style></helmet>${template.slice(tail)}`;
}

/** Why a file was not added. */
export type FontRefusal = 'not-a-font' | 'too-large' | 'failed';

/** The one reason all refused files share, else `failed`. */
export function sharedRefusal(refused: readonly FontRefusal[]): FontRefusal | undefined {
  if (!refused.length) return undefined;
  return refused.every((reason) => reason === refused[0]) ? refused[0] : 'failed';
}
