/**
 * What the strip does with versions and aspect ratios: show one, duplicate, rename, move and delete a version (with an
 * Undo), start a blank one, and ask the agent for more versions, variations of one, to finish one, or more ratios.
 */

import { announce, agentResultMessage, sendFailure } from '@openartifactsai/editor-kit';
import type { AgentSendResult } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import {
  DIFFERENT_VERSION_START,
  MAIN_FILM_VIEW,
  VERSION_SETTINGS,
  blankVersionWrites,
  finishVersionRequest,
  finishVersionSay,
  moveVersionWrites,
  promoteVersionWrites,
  variationCount,
  variationWrites,
  varyVersionRequest,
  varyVersionSay,
  pageForVersion,
  pageOf,
  versionAfterRemoval,
  versionPlace,
  versionToPromote,
  type FilmVersions,
  type JsonObject,
  MORE_VERSIONS_SAY,
  REQUEST_TOASTS,
  addRatiosRequest,
  addRatiosSay,
  addVersionWrites,
  deleteVersionWrites,
  newVersionId,
  readFilmVersions,
  renameVersionWrite,
  versionCreateBlock,
  versionDocuments,
  versionSource,
  versionWriteRefusal,
  moreVersionsRequest,
  sameShape,
  type RatioShape,
} from '@openartifactsai/motion-core';
import { sendAgentRequest, type RequestOutcome } from '../agent/send.ts';
import { pushUndo } from '../engine/undo.ts';
import { REQUEST_SUBJECT } from '../agent/words.ts';
import { storedFilmDocuments, writeStoredFilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { TOO_MANY_FILES } from '../style/words.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { showView } from './lens.ts';
import { useVersions, versionLabel } from './store.ts';
import * as words from './words.ts';

export const labelOf = (id: string | null): string => versionLabel(useVersions.getState().versions, id, words.ORIGINAL, words.versionNumber);

/** Why the agent can't be asked now, or `null`. */
export function askBlocked(): string | null {
  const { activity, asked } = useWorking.getState();
  if (activity === 'working') return words.ASK_WHEN_DONE;
  if (asked !== null) return words.ASK_WAITING;
  return null;
}

/** Why a version can't be added now, or `null`. */
export function addBlocked(): string | null {
  const { versions, most } = useVersions.getState();
  const block = versionCreateBlock(storedFilmDocuments(), versions, most);
  return block === 'most' ? words.AT_MOST : block === 'size' ? words.TOO_LARGE : null;
}

/** Copies version `id` (`null`: the first) into a new one after the others, and shows it. */
export function duplicateVersion(id: string | null): boolean {
  const stored = storedFilmDocuments();
  const versions = readFilmVersions(stored);
  const blocked = addBlocked();
  if (blocked !== null) {
    toast.add({ title: blocked });
    return false;
  }
  const source = versionSource(stored, versions, id);
  if (typeof source === 'string') {
    toast.add({
      title: source === 'making' ? words.STILL_MAKING : source === 'older' ? words.FIRST_OLDER : TOO_MANY_FILES(agentName()),
    });
    return false;
  }
  const created = newVersionId(versions);
  const writes = addVersionWrites(versions, created, words.copyOf(labelOf(id)), source, pageOf(versions, id));
  if (versionWriteRefusal(stored, writes) !== null) {
    toast.add({ title: words.TOO_LARGE });
    return false;
  }
  if (!writeStoredFilmDocuments(writes)) {
    toast.add({ title: words.NOT_SAVED });
    return false;
  }
  showView({ version: created, ratio: useVersions.getState().view.ratio });
  return true;
}

/** Renames version `id`; `null` renames the first. */
export function renameVersion(id: string | null, name: string): boolean {
  const write = renameVersionWrite(storedFilmDocuments(), id, name);
  if (write === null) return false;
  if (writeStoredFilmDocuments(new Map([write]))) return true;
  toast.add({ title: words.NOT_SAVED });
  return false;
}

/** Deletes version `id` whole; the toast's Undo writes it back as it was. */
export function deleteVersion(id: string): boolean {
  const stored = storedFilmDocuments();
  const versions = readFilmVersions(stored);
  const label = labelOf(id);
  const taken = versionDocuments(stored, id);
  const writes = deleteVersionWrites(stored, versions, id);
  if (useVersions.getState().view.version === id) showView({ ...useVersions.getState().view, version: versionAfterRemoval(versions, [id]) });
  if (!writeStoredFilmDocuments(writes)) {
    toast.add({ title: words.NOT_SAVED });
    return false;
  }
  const marked = writes.has('film/versions');
  const toastId = toast.add({
    title: words.deleted(label),
    actionProps: {
      children: words.UNDO,
      onClick: () => {
        toast.close(toastId);
        const back = new Map(taken);
        if (marked) back.set('film/versions', { v: 1 });
        if (!writeStoredFilmDocuments(back)) return void toast.add({ title: words.NOT_SAVED });
        announce(words.isBack(label));
      },
    },
  });
  return true;
}

/** Asks the agent for three more versions. */
export function askThreeVersions(): Promise<RequestOutcome> {
  return sendAgentRequest(moreVersionsRequest(), { say: MORE_VERSIONS_SAY });
}

/** Puts the start of a request for a different version in the person's message box, for them to finish. */
export async function askDifferentVersion(): Promise<void> {
  const agent = maybeSession()?.agent ?? null;
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(DIFFERENT_VERSION_START);
      toast.add({ title: REQUEST_TOASTS.copied });
    } catch {
      toast.add({
        title: REQUEST_TOASTS.failed,
        description: DIFFERENT_VERSION_START,
      });
    }
  };
  if (agent === null || maybeSession()?.canAsk !== true) return copy();
  let result: AgentSendResult;
  try {
    result = await agent.send({ title: words.NEW_VERSION, text: DIFFERENT_VERSION_START }, { deliver: 'stage' });
  } catch (error) {
    result = sendFailure(error);
  }
  if (result.status === 'failed') return copy();
  const { name, wakesIdle } = useWorking.getState();
  toast.add(agentResultMessage(result, REQUEST_SUBJECT, { name, wakesIdle }));
}

/** Asks the agent to lay the film out in more aspect ratios; the tiles wait for them. */
export async function askRatios(shapes: readonly RatioShape[]): Promise<RequestOutcome> {
  if (shapes.length === 0) return 'failed';
  const outcome = await sendAgentRequest(addRatiosRequest(shapes), {
    say: addRatiosSay(shapes),
  });
  if (outcome === 'sent') {
    const waiting = useVersions.getState().waiting;
    useVersions.setState({
      waiting: [...waiting, ...shapes.filter((shape) => !waiting.some((one) => sameShape(one, shape)))],
    });
  }
  return outcome;
}

export const showFirst = (): void => showView(MAIN_FILM_VIEW);

/** How many versions the strip shows, the first counted. */
const versionTotal = (versions: FilmVersions): number => versions.records.length + 1;

/** Starts an empty version after the others, and shows it. */
export function blankVersion(): boolean {
  const blocked = addBlocked();
  if (blocked !== null) {
    toast.add({ title: blocked });
    return false;
  }
  const versions = readFilmVersions(storedFilmDocuments());
  const created = newVersionId(versions);
  if (!writeStoredFilmDocuments(blankVersionWrites(versions, created, pageOf(versions, useVersions.getState().view.version)))) {
    toast.add({ title: words.NOT_SAVED });
    return false;
  }
  showView({ version: created, ratio: null });
  return true;
}

/** Why variations of version `id` can't be asked for now, or `null`. */
export function varyBlocked(id: string | null): string | null {
  const blocked = askBlocked();
  if (blocked !== null) return blocked;
  return variationCount(useVersions.getState().versions, id) > 0 ? null : addBlocked();
}

/**
 * Copies version `id` (`null`: the first) as many times as the settings say, right after it, then asks the agent to
 * vary the copies. Copies already waiting are asked for again, not made twice.
 */
export async function askVariations(id: string | null): Promise<RequestOutcome | null> {
  const blocked = varyBlocked(id);
  if (blocked !== null) {
    toast.add({ title: blocked });
    return null;
  }
  const stored = storedFilmDocuments();
  const versions = readFilmVersions(stored);
  const place = versionPlace(versions, id);
  let made = 0;
  if (variationCount(versions, id) === 0) {
    const source = versionSource(stored, versions, id);
    if (typeof source === 'string') {
      toast.add({ title: source === 'making' ? words.STILL_MAKING : source === 'older' ? words.FIRST_OLDER : TOO_MANY_FILES(agentName()) });
      return null;
    }
    const { most } = useVersions.getState();
    const copies: Array<{ id: string; name: string }> = [];
    const used = new Set(versions.used);
    let writes = new Map<string, JsonObject>();
    for (let n = 1; n <= VERSION_SETTINGS.variations; n++) {
      const now = new Map([...stored, ...writes]);
      if (versionCreateBlock(now, readFilmVersions(now), most) !== null) break;
      const copy = { id: newVersionId({ used, records: versions.records }), name: words.variationName(n) };
      used.add(copy.id);
      const next = variationWrites(stored, versions, id, source, [...copies, copy]);
      if (versionWriteRefusal(stored, next) !== null) break;
      copies.push(copy);
      writes = next;
    }
    made = copies.length;
    if (made === 0) {
      toast.add({ title: addBlocked() ?? words.TOO_LARGE });
      return null;
    }
    if (!writeStoredFilmDocuments(writes)) {
      toast.add({ title: words.NOT_SAVED });
      return null;
    }
  }
  const outcome = await sendAgentRequest(varyVersionRequest(place, versionTotal(versions) + made), { say: varyVersionSay(place) });
  if (made > 0) announce(words.variationsOnWay(made));
  return outcome;
}

/** Asks the agent to finish version `id`, which it left unfinished. */
export function finishVersion(id: string): Promise<RequestOutcome> {
  const versions = useVersions.getState().versions;
  const place = versionPlace(versions, id);
  return sendAgentRequest(finishVersionRequest(place, versionTotal(versions)), { say: finishVersionSay(place) });
}

/** Why versions can't be moved now, or `null`. */
export function moveBlocked(): string | null {
  const { activity, asked } = useWorking.getState();
  if (activity === 'working') return words.MOVES_OFF;
  if (asked !== null) return words.ASK_WAITING;
  return null;
}

const focusVersion = (id: string | null): void =>
  void requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-version-tile="${id ?? 'first'}"], [data-version-making="${id ?? 'first'}"]`)?.focus());

/** Moves version `id` (`null`: the first) one place left (`-1`) or right (`1`) in the strip; Undo puts it back. */
export function moveVersion(id: string | null, by: -1 | 1): boolean {
  const blocked = moveBlocked();
  if (blocked !== null) {
    toast.add({ title: blocked });
    return false;
  }
  const stored = storedFilmDocuments();
  const versions = readFilmVersions(stored);
  const order = pageForVersion(versions, id).versions;
  const at = order.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= order.length) return false;
  const rest = order.filter((one) => one !== id);
  const writes = moveVersionWrites(stored, versions, id, to < rest.length ? rest[to] : undefined);
  if (writes.size === 0) return false;
  const before = new Map([...writes.keys()].map((path) => [path, stored.get(path) ?? null]));
  const label = labelOf(id);
  const apply = (changes: ReadonlyMap<string, JsonObject | null>, place: number): boolean => {
    if (!writeStoredFilmDocuments(changes)) {
      toast.add({ title: words.NOT_SAVED });
      return false;
    }
    announce(words.moved(label, place + 1, order.length));
    focusVersion(id);
    return true;
  };
  if (!apply(writes, to)) return false;
  pushUndo({ label: words.MOVE_VERSION, undo: () => void apply(before, at), redo: () => void apply(writes, to) });
  return true;
}

/** Why the first version can't be deleted now, or `null`. */
export function deleteFirstBlocked(): string | null {
  const { activity, asked } = useWorking.getState();
  if (activity === 'working') return words.DELETE_WHEN_DONE;
  if (asked !== null) return words.ASK_WAITING;
  return null;
}

/** The first version can be deleted: another whole version can take its place. */
export const firstDeletable = (versions: FilmVersions): boolean => versionToPromote(versions) !== null;

/** Deletes the first version: the next whole version takes its place. The toast's Undo puts both back as they were. */
export function deleteFirstVersion(): boolean {
  const blocked = deleteFirstBlocked();
  if (blocked !== null) {
    toast.add({ title: blocked });
    return false;
  }
  const stored = storedFilmDocuments();
  const versions = readFilmVersions(stored);
  const heir = versionToPromote(versions);
  const writes = heir === null ? null : promoteVersionWrites(stored, versions, heir);
  if (heir === null || writes === null) return false;
  const label = labelOf(null);
  const before = new Map([...writes.keys()].map((path) => [path, stored.get(path) ?? null]));
  if (useVersions.getState().view.version === heir) showView({ ...useVersions.getState().view, version: null });
  if (!writeStoredFilmDocuments(writes)) {
    toast.add({ title: words.NOT_SAVED });
    return false;
  }
  const toastId = toast.add({
    title: words.deleted(label),
    actionProps: {
      children: words.UNDO,
      onClick: () => {
        toast.close(toastId);
        const now = storedFilmDocuments();
        const same = [...writes].every(([path, data]) => JSON.stringify(now.get(path) ?? null) === JSON.stringify(data));
        if (!same) return void toast.add({ title: words.FIRST_CHANGED });
        if (!writeStoredFilmDocuments(before)) return void toast.add({ title: words.NOT_SAVED });
        announce(words.isBack(label));
      },
    },
  });
  return true;
}
