/**
 * What the server knows of the Docs type beyond its store: the marker and a new doc's files, the check of a folder,
 * and the view context its page publishes.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type DiskDoc, docFromDisk, footnoteNumbers, isAtom, noteKeyOf, renderVisual, shapeProblems } from '@openartifactsai/docs-core';
import { drawingIds } from './visuals.ts';
import type { CheckFinding } from '../types.ts';
import { DOC_DIR, DOC_FORMAT, MANIFEST_FILE, type Manifest, TABS_DIR, isDocFormat, scaffoldDoc } from './store.ts';

export const DOC_MARKER = MANIFEST_FILE;

/** The largest view context a page may publish, in bytes of JSON. */
const MAX_CONTEXT_BYTES = 64 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const scaffoldDocType = (title: string): Record<string, string> => scaffoldDoc(title.trim() || 'Untitled doc');

/** A doc's manifest and tab files (paths under `doc/`), the files its check reads. */
export function readDocFiles(root: string): Map<string, string> {
  const files = new Map<string, string>();
  const dir = join(root, DOC_DIR);
  try {
    files.set(MANIFEST_FILE, readFileSync(join(dir, MANIFEST_FILE), 'utf8'));
  } catch {
    return files;
  }
  let names: string[] = [];
  try {
    names = readdirSync(join(dir, TABS_DIR)).filter((name) => name.endsWith('.json'));
  } catch {
    // No tabs folder: the check says so.
  }
  for (const name of names) {
    try {
      files.set(`${TABS_DIR}/${name}`, readFileSync(join(dir, TABS_DIR, name), 'utf8'));
    } catch {
      // Unreadable: reported as missing.
    }
  }
  return files;
}

/** Checks the manifest, that every tab it lists has a readable file, and that each tab's blocks fit the editor. */
export function checkDoc(files: ReadonlyMap<string, string>): CheckFinding[] {
  const findings: CheckFinding[] = [];
  const text = files.get(MANIFEST_FILE);
  if (text === undefined) return [{ file: MANIFEST_FILE, level: 'error', message: `There is no ${MANIFEST_FILE}: open the folder as a doc to start one.` }];
  let manifest: Manifest;
  try {
    manifest = JSON.parse(text) as Manifest;
  } catch (error) {
    return [{ file: MANIFEST_FILE, level: 'error', message: `${MANIFEST_FILE} is not JSON: ${(error as Error).message}` }];
  }
  if (!isRecord(manifest) || !isDocFormat(manifest.format) || !isRecord(manifest.tabs)) {
    return [{ file: MANIFEST_FILE, level: 'error', message: `${MANIFEST_FILE} is not a docs manifest (format "${DOC_FORMAT}", tabs).` }];
  }
  const drawings = isRecord(manifest.visuals) ? manifest.visuals : {};
  if (manifest.visuals !== undefined && !isRecord(manifest.visuals))
    findings.push({ file: MANIFEST_FILE, level: 'error', message: 'The list of drawings is unreadable.' });
  const checked = new Set<string>();
  const tabs = Object.entries(manifest.tabs);
  if (tabs.length === 0) findings.push({ file: MANIFEST_FILE, level: 'error', message: 'The doc lists no tab; a doc keeps at least one.' });
  for (const [id, tab] of tabs) {
    const file = `${TABS_DIR}/${id}.json`;
    if (!isRecord(tab) || typeof tab.name !== 'string' || typeof tab.order !== 'string' || typeof tab.node !== 'string') {
      findings.push({ file: MANIFEST_FILE, level: 'error', message: `Tab ${id} needs a name, an order and a node.` });
      continue;
    }
    if (tab.subtabOf !== undefined && !manifest.tabs[tab.subtabOf]) findings.push({ file: MANIFEST_FILE, level: 'warning', message: `Tab ${id} sits under ${tab.subtabOf}, which is not a tab.` });
    const body = files.get(file);
    if (body === undefined) {
      findings.push({ file, level: 'error', message: `Tab "${tab.name}" has no content file.` });
      continue;
    }
    let disk: DiskDoc;
    try {
      disk = JSON.parse(body) as DiskDoc;
      if (!Number.isInteger(disk.rev) || !Array.isArray(disk.blocks)) throw new Error('it needs rev and blocks');
    } catch (error) {
      findings.push({ file, level: 'error', message: `Tab "${tab.name}" is not readable: ${(error as Error).message}` });
      continue;
    }
    let blocks;
    try {
      blocks = docFromDisk(disk).blocks;
    } catch (error) {
      findings.push({ file, level: 'error', message: `Tab "${tab.name}" holds a block the doc does not read: ${(error as Error).message}` });
      continue;
    }
    if (blocks.length === 0) findings.push({ file, level: 'error', message: `Tab "${tab.name}" holds no block; the editor needs at least one.` });
    for (const problem of shapeProblems(blocks)) findings.push({ file, level: 'error', message: problem.message });
    // Warn on empty or orphaned footnotes (a mark with an empty note, or a note paragraph with no mark in the text).
    const numbers = footnoteNumbers(blocks);
    const notesByKey = new Map<number, typeof blocks>();
    for (const block of blocks) {
      const key = noteKeyOf(block);
      if (key === null) continue;
      const list = notesByKey.get(key) ?? [];
      list.push(block);
      notesByKey.set(key, list);
    }
    for (const [key, num] of numbers) {
      const notes = notesByKey.get(key) ?? [];
      const hasText = notes.some((note) => (note.inline ?? []).some((item) => isAtom(item) || item.ch.trim() !== ''));
      if (!hasText) {
        findings.push({ file, level: 'warning', message: `Tab "${tab.name}" has an empty footnote (#${num}). Add its note text or remove the mark.` });
      }
    }
    for (const [key, notes] of notesByKey) {
      if (!numbers.has(key) && notes.some((note) => note.suggest?.op !== 'del')) {
        findings.push({ file, level: 'warning', message: `Tab "${tab.name}" has a footnote note with no mark in the text (footnote ${key}).` });
      }
    }
    for (const key of drawingIds(blocks)) {
      if (checked.has(key)) continue;
      checked.add(key);
      const drawing = Object.hasOwn(drawings, key) ? drawings[key] : undefined;
      if (!drawing || drawing.id !== key || !Number.isSafeInteger(drawing.pub) || drawing.pub < 0 || typeof drawing.code !== 'string') {
        findings.push({ file, level: 'error', message: `Tab "${tab.name}" points to a missing or unreadable drawing (${key}).` });
        continue;
      }
      if (drawing.pub || drawing.proposal) {
        try {
          renderVisual(drawing.pub ? drawing.visual : JSON.parse(drawing.code));
        } catch (error) {
          findings.push({ file: MANIFEST_FILE, level: 'error', message: `Drawing ${key} cannot be shown. ${(error as Error).message}` });
        }
      } else {
        findings.push({ file, level: 'warning', message: `Drawing ${key} has no publication yet. Correct its draft and publish it.` });
      }
    }
  }
  return findings;
}

/** What the page publishes: a small record (tab, selection, what is on screen); plain objects only. */
export function validateDocContext(value: unknown): unknown {
  if (!isRecord(value)) return null;
  return JSON.stringify(value).length <= MAX_CONTEXT_BYTES ? value : null;
}
