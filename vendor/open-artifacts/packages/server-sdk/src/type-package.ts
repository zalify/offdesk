/**
 * Reading a type package (`<id>-<version>.zip`, or `.oatype` before 0.34) before anything of it is kept: the one set of checks behind a local
 * `open-artifacts types install` and a site's `types.import`, so both refuse the same packages for the same reasons.
 *
 * The whole zip is read first (`checkZip`: one top folder, plain files, no `..`, absolute path, backslash, NUL or
 * name given twice by case or Unicode form, the package limits on what it declares), then the entries' paths and kinds
 * (`packageEntryProblems`, as `types check --for-share`), the manifest (`manifestPackageProblems`: the fields, no
 * `entry.start` or `entry.url`, the network list), the id (a type id, not built in, not reserved) and the declaration
 * of `index.html` (`readStaticDeclaration`: literal data, never run). A template (a type with `base`) is held to its
 * own rules too (`templateManifestProblems`, `templateFileProblems`: built-in bases, no `scripts/` or `bin/`, no
 * program anywhere, JavaScript only in its starter), as `types check --for-share` holds it. Nothing is written and nothing from the package
 * runs; the caller unpacks `files` with `unpackZip` once it has decided to keep it.
 */

import { createHash } from 'node:crypto';
import {
  adoptLegacyManifest,
  BUILTIN_TYPE_IDS,
  DeclarationError,
  OpenArtifactsError,
  RESERVED_TYPE_IDS,
  TYPE_ID,
  TYPE_PACKAGE_LIMITS,
  manifestPackageProblems,
  networkOrigins,
  packageEntryProblems,
  readStaticDeclaration,
  templateFileProblems,
  templateManifestProblems,
  type ArtifactTypeManifest,
  type TypeCheckProblem,
} from '@openartifactsai/protocol';
import { checkZip, unpackZipFile, ZipRefusal, type CheckedZipFile } from './zip.ts';

/** A package read and checked: what it is, and its files (not unpacked). */
export interface CheckedTypePackage {
  /** The id it would install under (`as`, else the manifest's `slug`). */
  id: string;
  uid: string;
  name: string;
  version: string;
  description: string;
  manifest: ArtifactTypeManifest & Record<string, unknown>;
  /** The zip's one top folder (with `lenient`, the manifest's `slug` for a zip whose files sit at its top). */
  top: string;
  files: CheckedZipFile[];
  /** With `lenient`: what of the zip was left out (a Finder zip's `__MACOSX/`, dotfiles), by name in the zip. */
  skipped: string[];
  /** Whether `index.html` is there and carries a `// artifact.json` declaration (a frame type). */
  declared: boolean;
  /** The capabilities the declaration names. */
  capabilities: string[];
  /** The https origins `openArtifacts.network` lets its pages reach. */
  network: string[];
  /** The type's instructions (`SKILL.md`, or the manifest's `skill`), or null. */
  skill: { path: string; text: string } | null;
  sha256: string;
  bytes: number;
}

const listed = (problems: TypeCheckProblem[]): string => problems.map((p) => `  - ${p.message}`).join('\n');

/** The folder name a zip whose files sit at its top is read under, until its manifest names it. */
const FLAT_TOP = 'package';

/**
 * What a lenient read leaves out of a package, by its name in the zip: Finder's `__MACOSX/` resource forks, and any
 * file or folder whose name starts with a dot (`.DS_Store`, `.git/`, `.github/`, `.gitignore`), which a type to share
 * never holds. `Thumbs.db` and `desktop.ini` too.
 */
export function leftOutOfPackage(name: string): boolean {
  const steps = name.replace(/\/$/, '').split('/');
  return steps[0] === '__MACOSX' || steps.some((step) => step.startsWith('.') && step !== '.' && step !== '..') || ['Thumbs.db', 'desktop.ini'].includes(steps.at(-1)!);
}

/**
 * Reads and checks a package's bytes (see the module comment). `source` names it in messages; `as` takes another id;
 * `fix` is the hint a refused id gets (default: install it under another id). Refusals are `OpenArtifactsError`s:
 * `too_large`, `bad_archive`, `invalid_argument`.
 */
export async function checkTypePackage(bytes: Uint8Array, source: string, o: { as?: string | null; idFix?: string; lenient?: boolean } = {}): Promise<CheckedTypePackage> {
  let checked: ReturnType<typeof checkZip>;
  try {
    checked = checkZip(bytes, {
      noun: 'a type package',
      maxFiles: TYPE_PACKAGE_LIMITS.files,
      maxBytes: TYPE_PACKAGE_LIMITS.totalBytes,
      maxFileBytes: TYPE_PACKAGE_LIMITS.fileBytes,
      folders: true,
      // A zip someone made by hand (or GitHub's): files at its top, and the dotfiles and Finder's `__MACOSX/` a type
      // to share never holds, left out rather than refused.
      ...(o.lenient ? { flatTop: FLAT_TOP, skip: leftOutOfPackage } : {}),
    });
  } catch (error) {
    if (error instanceof ZipRefusal) throw new OpenArtifactsError(error.code === 'too_large' ? 'too_large' : 'bad_archive', `${source}: ${error.message}`);
    throw error;
  }
  const paths = checked.files.map((f) => f.path);
  const entryProblems = packageEntryProblems([
    { path: `${checked.top}/`, kind: 'dir', size: 0 },
    ...checked.files.map((f) => ({ path: `${checked.top}/${f.path}`, kind: 'file' as const, size: f.entry.size })),
  ]);
  if (entryProblems.length) throw new OpenArtifactsError('bad_archive', `${source} is not a type package that can be installed:\n${listed(entryProblems)}`);
  const read = async (path: string): Promise<string | null> => {
    const item = checked.files.find((f) => f.path === path);
    if (!item) return null;
    try {
      return (await unpackZipFile(bytes, item)).toString('utf8');
    } catch (error) {
      if (error instanceof ZipRefusal) throw new OpenArtifactsError('bad_archive', `${source}: ${error.message}`);
      throw error;
    }
  };
  const manifestText = await read('artifact-type.json');
  if (manifestText === null) {
    throw new OpenArtifactsError('bad_archive', `${source} has no artifact-type.json ${checked.flat ? 'at its top' : `in its folder ${checked.top}/`}.`, {
      fix: 'A type package is one type folder (artifact-type.json and the rest), zipped. For a template that is a folder of a GitHub repository, give its address instead (owner/repo/path/to/it).',
    });
  }
  let manifest: ArtifactTypeManifest & Record<string, unknown>;
  try {
    const parsed = JSON.parse(manifestText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not a JSON object');
    // A package made before the rename keeps its hints under `openArtifact`: read as `openArtifacts`.
    manifest = adoptLegacyManifest(parsed as ArtifactTypeManifest & Record<string, unknown>);
  } catch (error) {
    throw new OpenArtifactsError('bad_archive', `${source}: artifact-type.json does not parse (${(error as Error).message}).`);
  }
  // The folders too (`scripts/`), as `types check` lists a folder's entries: the template rules judge them.
  const folders = [...new Set(paths.flatMap((p) => p.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`)))];
  const manifestProblems = [
    ...manifestPackageProblems(manifest, paths),
    ...templateManifestProblems(manifest, [...folders, ...paths]).filter((p) => p.level === 'error'),
    ...templateFileProblems(manifest, [...folders, ...paths]),
  ];
  if (manifestProblems.length) throw new OpenArtifactsError('bad_archive', `${source} is not a type package that can be installed:\n${listed(manifestProblems)}`);
  const id = o.as ?? String(manifest.slug);
  const fix = o.idFix ?? 'Install it under another id with --as <id>.';
  const refuse = (message: string): OpenArtifactsError => new OpenArtifactsError('invalid_argument', message, { fix });
  if (!TYPE_ID.test(id)) throw refuse(`${JSON.stringify(id)} is not a type id: letters, digits, ".", "_" and "-", at most 64.`);
  if (BUILTIN_TYPE_IDS.includes(id)) throw refuse(`${id} is a built-in type's id: an installed type never takes one.`);
  if (RESERVED_TYPE_IDS.includes(id)) throw refuse(`${id} is reserved.`);

  let capabilities: string[] = [];
  let declared = false;
  const html = await read('index.html');
  if (html !== null) {
    try {
      const decl = readStaticDeclaration(html);
      if (decl) {
        if (decl.lexical.length) throw new DeclarationError(`${decl.lexical.join(', ')} declared with let or const`, 0, 0);
        capabilities = Object.keys(decl.capabilities);
        declared = true;
      }
    } catch (error) {
      if (error instanceof DeclarationError) throw new OpenArtifactsError('bad_archive', `${source}: the // artifact.json declaration of index.html is not literal data (${error.message}).`);
      throw error;
    }
  }
  const skillPath = manifest.skill === false ? null : typeof manifest.skill === 'string' ? manifest.skill : 'SKILL.md';
  const skillText = skillPath ? await read(skillPath) : null;
  return {
    id,
    uid: String(manifest.uid),
    name: String(manifest.name),
    version: String(manifest.version),
    description: String(manifest.description),
    manifest,
    top: checked.flat ? String(manifest.slug || FLAT_TOP) : checked.top,
    files: checked.files,
    skipped: checked.skipped,
    declared,
    capabilities,
    network: networkOrigins(manifest),
    skill: skillText !== null && skillPath ? { path: skillPath, text: skillText } : null,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
  };
}
