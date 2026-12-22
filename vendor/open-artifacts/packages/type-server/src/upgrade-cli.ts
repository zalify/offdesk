/**
 * `upgrade <dir> [--dry-run] [--json]`: marks a motion film written in the older format as current (`"prompt":"2"` in
 * its `scenes.json`, every other key as it was) and prints what in it is still written the older way, apart from what
 * it holds that stays as it is. The write is one all-or-nothing db write, recorded in the version history like any agent's edit, so it can be restored. A folder
 * that holds films in its subfolders (and no `db/` of its own) has each of them upgraded in turn.
 *
 * The plan is `planFilmUpgrade` (`@openartifactsai/motion-core`): it reads the film's text and runs none of its code.
 */

import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { planFilmUpgrade, type UpgradeNote } from '@openartifactsai/motion-core';
import { DbStore } from '@openartifactsai/server-sdk/db';
import { readDbFiles } from './db-host.ts';
import { catchUpHistory } from './history-host.ts';
import { History } from './history.ts';
import { checkContextOf, runCheck } from './project-check.ts';
import { detectType } from './server.ts';
import { TYPES, historyTracksOf, type CheckFinding } from './types.ts';

export const UPGRADE_USAGE = 'upgrade <dir> [--dry-run] [--json]';

/** What upgrading one film did (or, with `dry_run`, would do). `--json` prints this, `root` aside. */
export interface UpgradeReport {
  root: string;
  /** The film was written in the older format and is (or would be) marked current. */
  upgraded: boolean;
  /** It was current already. */
  already: boolean;
  /** Document paths written, under `db/` (none on a dry run). */
  wrote: string[];
  findings: CheckFinding[];
  notes: UpgradeNote[];
  /** Why nothing was written, when that is not because the film is current. */
  reason?: string;
  /** The film cannot be upgraded as it is: it is reported, and the command exits 1. */
  failed?: boolean;
}

/** Said of a film with no `scenes.json`: it sets `window.CUT` itself, a form older still. */
const NO_SCENES_REASON =
  'This film has no modules/scenes.json: it sets window.CUT itself, an older form still. Nothing was written; rewrite it into scenes by the guide for older films (later.md).';

/** How the upgrade's one write is made: on the folder by default, through an open artifact's own write in a server. */
export type UpgradeWrite = (writes: readonly Record<string, unknown>[]) => Promise<void>;

/** Writes on the folder, keeping the version before and the version after in its history. */
async function writeOnDisk(root: string, writes: readonly Record<string, unknown>[]): Promise<void> {
  // The version before the upgrade is recorded first, so restoring it brings the film back as it was.
  const history = new History(root);
  const tracks = historyTracksOf('motion');
  await catchUpHistory(history, root, true, undefined, tracks);
  new DbStore(root).writeDb([...writes]);
  await catchUpHistory(history, root, true, undefined, tracks);
}

/** Upgrades the film at `root` (an absolute path to a motion artifact folder). */
export async function upgradeFilm(root: string, { dryRun = false, write }: { dryRun?: boolean; write?: UpgradeWrite } = {}): Promise<UpgradeReport> {
  const type = await detectType(root);
  if (type !== 'motion') return { root, upgraded: false, already: false, wrote: [], findings: [], notes: [], reason: `${root} is not a motion artifact.`, failed: true };
  const files = readDbFiles(root);
  const plan = planFilmUpgrade(files);
  const base = { root, notes: plan.notes, wrote: [] as string[] };
  switch (plan.kind) {
    case 'already':
      return { ...base, upgraded: false, already: true, findings: (await runCheck(root, type)).findings };
    case 'no-scenes':
      return { ...base, upgraded: false, already: false, findings: (await runCheck(root, type)).findings, reason: NO_SCENES_REASON };
    case 'unreadable':
      return { ...base, upgraded: false, already: false, findings: (await runCheck(root, type)).findings, reason: `${plan.reason} Nothing was written.`, failed: true };
    case 'upgrade':
      break;
    default: {
      const never: never = plan;
      return never;
    }
  }
  const writes = [{ op: 'set', path: plan.write.path, data: plan.write.data }];
  const store = new DbStore(root);
  const refusal = TYPES.motion.writesProblem?.(writes, (path) => store.readDoc(path), (collection) => store.listCollection(collection).map((doc) => doc.data)) ?? null;
  if (refusal) return { ...base, upgraded: false, already: false, findings: [], reason: `${refusal.message} Nothing was written.`, failed: true };
  if (dryRun) {
    // What the check would say once it is written: the same files, the scenes module as it would be.
    const after = new Map(files);
    after.set(plan.write.path, `${JSON.stringify(plan.write.data, null, 2)}\n`);
    return { ...base, upgraded: true, already: false, findings: TYPES.motion.check(after, await checkContextOf(root, type)) };
  }
  await (write ?? ((list) => writeOnDisk(root, list)))(writes);
  return { ...base, upgraded: true, already: false, wrote: [plan.write.path], findings: (await runCheck(root, type)).findings };
}

/**
 * The films `upgrade <dir>` works on: the folder itself when it is a motion artifact, else its subfolders that are
 * (when it has no `db/` of its own), in name order. Empty when there are none.
 */
export async function filmsUnder(root: string): Promise<string[]> {
  if ((await detectType(root)) === 'motion') return [root];
  if (existsSync(join(root, 'db'))) return [];
  let entries: string[];
  try {
    entries = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name);
  } catch {
    return [];
  }
  const films: string[] = [];
  for (const name of entries.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const dir = join(root, name);
    if ((await detectType(dir)) === 'motion') films.push(dir);
  }
  return films;
}

const errorsOf = (report: UpgradeReport): CheckFinding[] => report.findings.filter((finding) => finding.level === 'error');

/** One film's report for people. */
export function upgradeText(report: UpgradeReport, dryRun: boolean): string {
  const lines: string[] = [report.root];
  if (report.already) lines.push('  Already in the current format ("prompt":"2"); nothing was written.');
  else if (report.upgraded)
    lines.push(dryRun ? '  Would mark it current: "prompt":"2" in modules/scenes.json (--dry-run: nothing was written).' : `  Marked it current: "prompt":"2" in ${report.wrote.join(', ')}. The version before is in its history.`);
  if (report.reason) lines.push(`  ${report.reason}`);
  const errors = errorsOf(report);
  const warnings = report.findings.length - errors.length;
  if (report.findings.length > 0 || report.upgraded || report.already) lines.push(`  check: ${errors.length} error(s), ${warnings} warning(s)`);
  for (const finding of report.findings) lines.push(`    ${finding.level}: ${finding.file ? `${finding.file}: ` : ''}${finding.message}`);
  const older = report.notes.filter((note) => note.kind === 'older');
  const kept = report.notes.filter((note) => note.kind === 'keep');
  if (older.length > 0) {
    lines.push('  Still written the older way (change these as you next work on it):');
    for (const note of older) lines.push(`    - ${note.message}`);
  }
  if (kept.length > 0) {
    lines.push('  Also in this film (nothing to change):');
    for (const note of kept) lines.push(`    - ${note.message}`);
  }
  return lines.join('\n');
}

const asJson = ({ upgraded, already, wrote, findings, notes, reason }: UpgradeReport): Record<string, unknown> => ({
  upgraded,
  already,
  wrote,
  findings,
  notes,
  ...(reason !== undefined ? { reason } : {}),
});

/** `upgrade <dir> [--dry-run] [--json]` (positional: everything after `upgrade`). */
export async function cmdUpgrade(positional: readonly string[], flags: ReadonlyMap<string, string | true>): Promise<number> {
  const [dir, extra] = positional;
  if (dir === undefined) {
    console.error(`Pass the artifact folder: ${UPGRADE_USAGE}`);
    return 1;
  }
  if (extra !== undefined) {
    console.error(`Unexpected argument: ${extra}`);
    return 1;
  }
  const root = resolve(dir);
  const dryRun = flags.has('dry-run');
  const films = await filmsUnder(root);
  if (films.length === 0) {
    console.error(`${root} is not a motion artifact, and no folder in it is one.`);
    return 1;
  }
  const reports: UpgradeReport[] = [];
  for (const film of films) reports.push(await upgradeFilm(film, { dryRun }));
  const batch = films.length > 1 || films[0] !== root;
  if (flags.has('json')) {
    const out = batch ? { films: reports.map((report) => ({ root: report.root, ...asJson(report) })) } : asJson(reports[0]!);
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log(reports.map((report) => upgradeText(report, dryRun)).join('\n\n'));
    if (batch) {
      const count = (test: (report: UpgradeReport) => boolean): number => reports.filter(test).length;
      console.log(
        `\n${reports.length} film(s): ${count((r) => r.upgraded)} ${dryRun ? 'to upgrade' : 'upgraded'}, ${count((r) => r.already)} current already, ${count((r) => !r.upgraded && !r.already && !r.failed)} with no scenes.json, ${count((r) => r.failed === true)} not upgraded.`,
      );
    }
  }
  return reports.some((report) => report.failed === true) ? 1 : 0;
}
