/**
 * The empty page's start: the files a person picks are stored as uploads at once and listed by name; Build sends the
 * agent one request with the picked format and those files, and the page keeps saying what became of it.
 */

import {
  MAX_IMPORT_FILE_BYTES,
  buildPrompt,
  buildSelection,
  findDashboardFormKey,
  importedFileKind,
  remixFormName,
  DEFAULT_DASHBOARD_FORM,
  type ImportedFile,
  type ImportedFileKind,
} from '@openartifactsai/data-core';
import { toast } from '@openartifactsai/ui';
import { askAgent, sayAgentResult } from '../drafts/request.ts';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { resolveStoredAssetUrl, uploadAsset } from '../platform/assets.ts';
import { storingFiles, useEmptyPage, type PickedImport } from '../state/empty-page.ts';
import { importFailedMessage, largeImportMessage, unreadableImportMessage } from './words.ts';

interface PickedFile {
  file: File;
  kind: ImportedFileKind;
}

/** The files the import takes, or `null` after saying why it takes none of them. */
function checkPicked(files: readonly File[]): PickedFile[] | null {
  const picked: PickedFile[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    const kind = importedFileKind(file.name, file.type);
    if (kind === null) unreadable.push(file.name);
    else picked.push({ file, kind });
  }
  if (unreadable.length > 0) {
    toast.add({ title: unreadableImportMessage(unreadable), timeout: 8000 });
    return null;
  }
  const large = picked.find(({ file }) => file.size > MAX_IMPORT_FILE_BYTES);
  if (large !== undefined) {
    toast.add({ title: largeImportMessage(large.file.name, MAX_IMPORT_FILE_BYTES), timeout: 8000 });
    return null;
  }
  return picked;
}

let keys = 0;

function update(key: string, change: Partial<PickedImport>): void {
  useEmptyPage.setState((state) => ({ files: state.files.map((file) => (file.key === key ? { ...file, ...change } : file)) }));
}

async function store(key: string, { file }: PickedFile): Promise<void> {
  let url: string | null = null;
  try {
    const stored = await uploadAsset(file, { name: file.name });
    url = 'refused' in stored ? null : resolveStoredAssetUrl(stored);
  } catch {
    url = null;
  }
  if (url === null) {
    update(key, { state: 'failed' });
    toast.add({ title: importFailedMessage(file.name), timeout: 8000 });
  } else update(key, { state: 'stored', url });
}

/**
 * Stores the picked files as uploads and lists them on the page, each under its name, a file of the same name taking
 * the place of the one picked before. Resolves once every one is stored or failed.
 */
export async function addFiles(files: readonly File[]): Promise<void> {
  if (files.length === 0) return;
  const picked = checkPicked(files);
  if (picked === null) return;
  const added = picked.map((item) => ({ item, entry: { key: `file-${++keys}`, name: item.file.name, kind: item.kind, state: 'storing' as const } }));
  const names = new Set(added.map(({ entry }) => entry.name));
  useEmptyPage.setState((state) => ({ files: [...state.files.filter((file) => !names.has(file.name)), ...added.map(({ entry }) => entry)], sent: null }));
  await Promise.all(added.map(({ item, entry }) => store(entry.key, item)));
}

/** Takes a picked file off the list: Build no longer sends it. */
export function removeFile(key: string): void {
  useEmptyPage.setState((state) => ({ files: state.files.filter((file) => file.key !== key) }));
}

/** The stored files Build sends. */
function storedFiles(files: readonly PickedImport[]): ImportedFile[] {
  return files.flatMap((file) => (file.state === 'stored' && file.url ? [{ name: file.name, url: file.url, kind: file.kind }] : []));
}

/** "Scrollyteller · sales.csv, Budget.xlsx": the format, then the files Build sends. */
export function buildSummary(form: string, files: readonly ImportedFile[]): string {
  const name = remixFormName(findDashboardFormKey(form) ?? DEFAULT_DASHBOARD_FORM);
  return files.length > 0 ? `${name} · ${files.map((file) => file.name).join(', ')}` : name;
}

/**
 * Sends the agent the picked format and the stored files. Call it in Build's click, before anything awaits, so the
 * host sends it rather than staging it. True when the request went out.
 */
export async function buildDashboard(): Promise<boolean> {
  const state = useEmptyPage.getState();
  if (state.sending || storingFiles(state)) return false;
  const files = storedFiles(state.files);
  const selection = buildSelection(state.form, files);
  const summary = buildSummary(state.form, files);
  useEmptyPage.setState({ sending: true });
  try {
    const result = await askAgent({ title: selection.label, request: buildPrompt(state.form, files), selection });
    if (result.status === 'failed' || result.drafted) sayAgentResult(result);
    if (result.status === 'failed') return false;
    const { name, wakesIdle } = useAgentActivity.getState();
    useEmptyPage.setState({ sent: { status: result.status, summary, agent: name, wakesIdle } });
    return true;
  } finally {
    useEmptyPage.setState({ sending: false });
  }
}
