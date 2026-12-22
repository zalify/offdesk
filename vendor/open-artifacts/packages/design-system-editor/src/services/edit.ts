/**
 * Edits the views make: tokens, the index, text files and assets. Text
 * edits go through the files store (undoable, autosaved); binary moves and
 * uploads are written at once.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { assetGroupKey, assetGroupOf, assetKey, isAssetGroupName, pathProblem, serializeTokens, type AssetGroup, type AssetItem, type RawTokens } from '@openartifactsai/design-system-core';
import { useCapability } from '@openartifactsai/runtime';
import { announce } from '@openartifactsai/editor-kit';
import { planSelectionMove } from '../lib/asset-move.ts';
import { readableImage, storeAsset } from '../lib/asset-upload.ts';
import { toast } from '@openartifactsai/ui';
import { isDirty, useFiles } from '../state/files.ts';
import { deriveModel } from '../state/model.ts';
import { session } from './session.ts';
import { useView, type SectionId } from '../state/view.ts';
import { deleteFiles, flush, moveFile, publishAssetMove, whileUploading, writeFiles } from './sync.ts';
import { addFontFiles, ensureFamily, familyForFontFile, guessFontFace, namedFamilies, removeFontFile } from '../lib/type-edit.ts';
import { renamedFileName } from '../lib/file-name.ts';
import { indexText } from '../lib/index-text.ts';

const INDEX = 'design-system.json';

/** Edits `tokens.json`; true when it changed. Same-key edits in quick succession are one undo step. */
export function editTokens(update: (raw: RawTokens) => RawTokens, key?: string): boolean {
  const state = useFiles.getState();
  if (state.preview !== null || state.readOnly) return false;
  const model = deriveModel(state);
  if (model.tokensError) {
    toast.add({ title: uiText('tokens.json cannot be edited here'), description: model.tokensError });
    return false;
  }
  const next = update(model.raw);
  if (next === model.raw) return false;
  const text = serializeTokens(next);
  if (text === state.texts['tokens.json']) return false;
  state.edit({ 'tokens.json': text }, key);
  return true;
}

function editableIndex(): Record<string, unknown> | null {
  const state = useFiles.getState();
  if (state.readOnly || state.preview !== null) return null;
  const text = state.texts[INDEX];
  try {
    const index = JSON.parse(text ?? '{}');
    if (!index || typeof index !== 'object' || Array.isArray(index)) throw new Error();
    return index;
  } catch {
    toast.add({ title: uiText('design-system.json cannot be edited here'), description: uiText('It is not valid JSON. Fix it in Files first.') });
    return null;
  }
}

/** Edits the index as raw JSON (unknown keys kept). */
export function editIndex(update: (index: Record<string, unknown>) => Record<string, unknown>, key?: string): boolean {
  const raw = editableIndex();
  if (!raw) return false;
  const next = update(raw);
  if (next === raw) return false;
  useFiles.getState().edit({ [INDEX]: indexText(next) }, key);
  return true;
}

/** Writes a text file (`null` deletes it). */
export function editText(path: string, text: string | null, key?: string): void {
  useFiles.getState().edit({ [path]: text }, key);
}

/* -------------------------------------------------------------------------- */
/* Assets                                                                      */
/* -------------------------------------------------------------------------- */

type Groups = Record<string, AssetGroup>;

function groupsOf(index: Record<string, unknown>): Groups {
  return (index.assetGroups && typeof index.assetGroups === 'object' ? index.assetGroups : {}) as Groups;
}

/** A name not taken in the group. */
function freeName(names: readonly string[], name: string): string {
  if (!names.includes(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) if (!names.includes(`${stem}-${n}${ext}`)) return `${stem}-${n}${ext}`;
}

/** Names in a group, uploads and files together. */
function namesIn(group: string): string[] {
  const model = deriveModel(useFiles.getState());
  return model.assets.find((g) => (g.items[0]?.group ?? g.name) === group)?.items.map((item) => item.name) ?? [];
}

/** A clean group name (a folder under `assets/`). */
export function cleanGroupName(name: string): string {
  const group = name.trim().replace(/[/\\]/g, '-').replace(/^\.+/, '').slice(0, 80);
  return isAssetGroupName(group) ? group : '';
}

/** Adds an empty group. */
export function addAssetGroup(name: string): string | null {
  const group = cleanGroupName(name);
  if (!group) return null;
  const added = editIndex((index) => {
    const groups = groupsOf(index);
    const key = assetGroupKey(groups, group);
    if (Object.hasOwn(groups, key)) return index;
    const order = Array.isArray(index.groups) ? (index.groups as string[]) : [];
    return { ...index, groups: [...new Set([...order, key])], assetGroups: { ...groups, [key]: { name: group, order: [], files: {} } } };
  });
  return added ? group : null;
}

export type ImportedFile = { file: File; asset: AssetItem } | { file: File; fontPath: string };

/** Media uploads use the index, while supporting files stay readable under assets/<group>/. */
export function uploadAssets(group: string, files: readonly File[], keepFolderPaths = false, added?: ImportedFile[]): Promise<number> {
  return whileUploading(() => storeAssets(group, files, keepFolderPaths, added));
}

async function storeAssets(group: string, files: readonly File[], keepFolderPaths: boolean, added?: ImportedFile[]): Promise<number> {
  if (!isAssetGroupName(group) || !editableIndex()) return 0;
  let written = 0;
  const records: { file: File; name: string; blob: string; size: number; type: string }[] = [];
  for (const file of files) {
    if (useFiles.getState().readOnly) break;
    try {
      const subpath = keepFolderPaths && file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1).join('/') : '';
      const name = subpath || file.name;
      if (pathProblem(`assets/${group}/${name}`)) throw new Error(uiText('Choose a project file name without reserved names or characters.'));
      if (!await readableImage(file)) throw new Error(uiText('The image could not be read.'));
      if (useFiles.getState().readOnly) break;
      if (!session().assets || !/\.(?:avif|gif|jpe?g|png|svg|webp|mp4|webm|pdf)$/i.test(name)) {
        const prefix = `assets/${group}/`;
        const taken = [...namesIn(group), ...Object.keys(useFiles.getState().listing).filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length))];
        const dest = freeName(taken, name);
        const path = prefix + dest;
        if (await writeFiles([{ path, data: file }])) {
          added?.push({ file, asset: { group, path, name: dest } });
          written++;
        }
        continue;
      }
      const record = await storeAsset(file,
        async () => {
          const current = await useCapability('assets');
          return useFiles.getState().readOnly ? null : current;
        },
        (delay) => {
          announce(uiFormat`Retrying ${file.name} in a moment.`);
          return new Promise((ready) => setTimeout(ready, delay));
        },
      );
      records.push({ file, name, blob: record.id, size: record.sizeBytes, type: record.contentType || file.type });
    } catch (error) {
      toast.add({ title: uiFormat`Could not upload ${file.name}`, description: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!records.length || useFiles.getState().readOnly) return written;
  const indexed = editIndex((index) => {
    const groups = groupsOf(index);
    const key = assetGroupKey(groups, group);
    const current: AssetGroup = groups[key] ?? { name: group, order: [], files: {} };
    const filesByKey = { ...current.files };
    const names = namesIn(group);
    for (const { file, ...record } of records) {
      const name = freeName(names, record.name);
      filesByKey[assetKey(name)] = { ...record, name };
      added?.push({ file, asset: { ...record, name, group } });
      names.push(name);
    }
    const order = Array.isArray(index.groups) ? (index.groups as string[]) : [];
    return {
      ...index,
      groups: order.includes(key) ? order : [...order, key],
      // New uploads go last, after everything shown now (file-backed tiles included).
      assetGroups: { ...groups, [key]: { ...current, order: names, files: filesByKey } },
    };
  });
  return written + (indexed ? records.length : 0);
}

/** Sets the tile order of a group. */
export function reorderAssets(group: string, names: readonly string[]): void {
  editIndex((index) => {
    const groups = groupsOf(index);
    const key = assetGroupKey(groups, group);
    const current: AssetGroup = groups[key] ?? { name: group, order: [], files: {} };
    return { ...index, assetGroups: { ...groups, [key]: { ...current, order: [...names] } } };
  });
}

/** Renames an asset; a file-backed one is moved on disk. Answers the name it now has. */
export async function renameAsset(item: AssetItem, to: string): Promise<string> {
  const name = renamedFileName(item.name, to.trim());
  if (name === item.name) return item.name;
  if (namesIn(item.group).includes(name)) {
    toast.add({ title: uiFormat`${name} already exists in ${item.group}` });
    return item.name;
  }
  if (item.path) {
    const target = `${item.path.slice(0, item.path.length - item.name.length)}${name}`;
    if (!(await moveFile(item.path, target))) return item.name;
  }
  editIndex((index) => {
    const groups = groupsOf(index);
    const key = assetGroupKey(groups, item.group);
    const current = groups[key];
    if (!current) return index;
    const files = { ...current.files };
    const record = files[assetKey(item.name)];
    if (record) {
      delete files[assetKey(item.name)];
      files[assetKey(name)] = { ...record, name };
    }
    return { ...index, assetGroups: { ...groups, [key]: { ...current, files, order: (current.order ?? []).map((n) => (n === item.name ? name : n)) } } };
  });
  return name;
}

/** An upload is undoable. Moving files and updating their groups must succeed together. */
export async function removeAssets(items: readonly AssetItem[]): Promise<boolean> {
  if (!items.length || useFiles.getState().readOnly) return false;
  const archive = items.some((item) => item.path);
  if (archive) await flush();
  const state = useFiles.getState();
  if (state.readOnly) return false;
  if (archive && isDirty(state)) {
    toast.add({ title: uiText('Wait for the current edits to save before moving assets.') });
    return false;
  }
  const index = editableIndex();
  if (!index) return false;
  const live = new Map(deriveModel(state).assets.flatMap(({ items }) => items.map((item) => [`${item.group}/${item.name}`, item] as const)));
  const byGroup = new Map<string, Set<string>>();
  const moves = new Map<string, string>();
  const taken = Object.keys(state.listing);
  for (const item of items) {
    const found = live.get(`${item.group}/${item.name}`);
    if (!found || found.path !== item.path || found.blob !== item.blob) {
      toast.add({ title: uiText('Some files changed. Select them again.') });
      return false;
    }
    const names = byGroup.get(item.group) ?? new Set<string>();
    names.add(item.name);
    byGroup.set(item.group, names);
    if (item.path) {
      const dest = freeName(taken, `archived/${item.path}`);
      moves.set(item.path, dest);
      taken.push(dest);
    }
  }

  const groups = { ...groupsOf(index) };
  for (const [name, removed] of byGroup) {
    const key = assetGroupKey(groups, name);
    const group = groups[key] ?? { name, files: {}, order: [] };
    const files = { ...group.files };
    for (const [id, upload] of Object.entries(files)) {
      if (removed.has(upload.name)) delete files[id];
    }
    groups[key] = { ...group, files, order: (group.order ?? []).filter((file) => !removed.has(file)) };
  }
  const update = { ...index, assetGroups: groups };
  if (archive) return publishAssetMove(moves, update);
  return editIndex(() => update);
}

/** Re-read the index after pending writes. A selection move and a group rename
 * both submit their file operations and index together. */
async function assetMoveState() {
  await flush();
  const state = useFiles.getState();
  if (state.preview || state.readOnly) return null;
  if (isDirty(state)) {
    toast.add({ title: uiText('Wait for the current edits to save before moving assets.') });
    return null;
  }
  const raw = editableIndex();
  return raw && { state, raw, model: deriveModel(state) };
}

export async function moveSelectedAssets(selection: readonly AssetItem[], to: string, create: boolean): Promise<boolean> {
  const latest = await assetMoveState();
  if (!latest) return false;
  const { raw, model } = latest;
  const plan = planSelectionMove(groupsOf(raw), model.index.groups, model.assets, selection, to, create);
  if ('error' in plan) {
    toast.add({ title: plan.error === 'name' ? uiText('Choose a valid group name.')
      : plan.error === 'collision' ? uiText('A group or file with that name already exists.')
        : uiText('Files changed during the move. Try again after they sync.') });
    return false;
  }
  return publishAssetMove(plan.moves, { ...raw, groups: plan.groups, assetGroups: plan.assetGroups });
}

/** Rename/archive an entire group, including its README. */
export async function relocateAssets(from: string, to: string | null): Promise<boolean> {
  const latest = await assetMoveState();
  if (!latest) return false;
  const { state, raw, model: { assets, index } } = latest;
  const source = assets.find((entry) => entry.name === from);
  const dest = assets.find((entry) => entry.name === to);
  if (!source || from === to) return false;
  if (to !== null && (!to || cleanGroupName(to) !== to || pathProblem(`assets/${to}/file`))) {
    toast.add({ title: uiText('Choose a valid group name.') });
    return false;
  }
  if (dest) {
    toast.add({ title: uiText('A group or file with that name already exists.') });
    return false;
  }
  const groups = { ...groupsOf(raw) };
  const srcKey = assetGroupKey(groups, from);
  const src = groups[srcKey] ?? { name: from, order: [], files: {} };
  const moves = new Map<string, string>();
  for (const path of Object.keys(state.listing)) {
    if (!path.startsWith('assets/')) continue;
    const { group, name } = assetGroupOf(path);
    if (group !== from) continue;
    const target = to ? `assets/${to}/${name}` : freeName(Object.keys(state.listing), `archived/${path}`);
    moves.set(path, target);
  }
  let order = [...index.groups];
  if (to !== null) {
    const key = assetGroupKey(groups, to);
    groups[key] = { ...src, name: to };
    order = order.map((id) => id === srcKey ? key : id);
    if (!order.includes(key)) order.push(key);
  }
  delete groups[srcKey];
  order = order.filter((id) => id !== srcKey);
  return publishAssetMove(moves, { ...raw, groups: order, assetGroups: groups });
}

/** Font file extensions. */
const FONT = /\.(woff2?|ttf|otf|ttc)$/i;

/**
 * Uploads font files to `fonts/` and lists them in `type.fonts` (family,
 * weight and style read from the file name), adding a family stack for
 * each new family. Returns the families added.
 */
export function uploadFonts(files: readonly File[], added?: ImportedFile[]): Promise<string[]> {
  return whileUploading(() => storeFonts(files, added));
}

async function storeFonts(files: readonly File[], added?: ImportedFile[]): Promise<string[]> {
  const fonts = files.filter((file) => FONT.test(file.name));
  if (useFiles.getState().readOnly) return [];
  if (!fonts.length) {
    toast.add({ title: uiText('Choose .woff2, .woff, .ttf or .otf files') });
    return [];
  }
  const taken = Object.keys(useFiles.getState().listing);
  // A file whose name matches a family the system already names joins it (`InterDisplay-Bold` → "Inter Display").
  const named = namedFamilies(deriveModel(useFiles.getState()).raw);
  const entries = fonts.map((file) => {
    const wanted = `fonts/${file.name.replace(/[/\\\s]+/g, '-')}`;
    const path = freeName(taken, wanted);
    taken.push(path);
    const face = guessFontFace(file.name);
    return { path, file, face: { ...face, family: familyForFontFile(file.name, named) ?? face.family } };
  });
  if (!(await writeFiles(entries.map((entry) => ({ path: entry.path, data: entry.file }))))) return [];
  for (const { file, path } of entries) added?.push({ file, fontPath: path });
  const families = [...new Set(entries.map((entry) => entry.face.family))];
  editTokens((raw) => {
    let next = addFontFiles(
      raw,
      entries.map((entry) => ({ family: entry.face.family, file: entry.path, weight: entry.face.weight, style: entry.face.style })),
    );
    for (const family of families) next = ensureFamily(next, family, `"${family}", sans-serif`).raw;
    return next;
  });
  toast.add({ title: fonts.length === 1 ? uiText('Added 1 font file') : uiFormat`Added ${fonts.length} font files`, description: families.join(', ') });
  return families;
}

/**
 * Takes dropped brand files: fonts go to `fonts/`, everything else into an
 * asset group named after its top folder (or "Other").
 */
export async function importBrandFiles(files: readonly File[]): Promise<ImportedFile[]> {
  const fonts = files.filter((file) => FONT.test(file.name));
  const others = files.filter((file) => !FONT.test(file.name) && !file.name.startsWith('.'));
  const added: ImportedFile[] = [];
  if (fonts.length) await uploadFonts(fonts, added);
  const byGroup = new Map<string, File[]>();
  for (const file of others) {
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    const parts = relative.split('/').filter(Boolean);
    const group = cleanGroupName(parts.length >= 2 ? parts[0]! : 'Other') || 'Other';
    byGroup.set(group, [...(byGroup.get(group) ?? []), file]);
  }
  for (const [group, list] of byGroup) await uploadAssets(group, list, true, added);
  return added;
}

const TYPING_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

/**
 * After files dropped on the page have landed, goes where they went: Typography when they were all fonts, else Assets.
 * Not when nothing landed, the person moved to another section meanwhile (`startedIn` is where they dropped), is
 * typing in a field, or has a dialog open (a toast is not one, though it is marked up as a dialog).
 */
export function goWhereFilesLanded(added: readonly ImportedFile[], startedIn: SectionId): void {
  if (!added.length || useView.getState().section !== startedIn) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && (TYPING_TAGS.has(active.tagName) || active.isContentEditable)) return;
  if (document.querySelector('[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"]:not([aria-modal="false"])')) return;
  useView.getState().go(added.every((item) => 'fontPath' in item) ? 'typography' : 'assets');
}

/** Remove exactly the item that landed, even when a duplicate was given a new name. */
export async function removeImportedFile(item: ImportedFile): Promise<boolean> {
  if ('fontPath' in item) {
    if (!(await deleteFiles([item.fontPath])).length) return false;
    editTokens((raw) => removeFontFile(raw, item.fontPath));
  } else {
    return removeAssets([item.asset]);
  }
  return true;
}
