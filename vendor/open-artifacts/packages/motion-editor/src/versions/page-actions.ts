import { uiText } from '../i18n/labels.ts';
import { announce, writeClipboard } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  createPageWrites,
  deletePageWrites,
  filmPages,
  readFilmVersions,
  renamePageWrites,
  reorderPageWrites,
  sendVersionWrites,
  versionAfterRemoval,
  versionWriteRefusal,
  type FilmPage,
  type FilmView,
  type JsonObject,
} from '@openartifactsai/motion-core';
import { storedFilmDocuments, writeStoredFilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { isRunning, useExport } from '../export/store.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { pushUndo } from '../engine/undo.ts';
import { pause } from '../engine/actions.ts';
import { labelOf, moveBlocked } from './actions.ts';
import { showView } from './lens.ts';
import { useVersions } from './store.ts';
import * as words from './words.ts';

const tell = (title: string) => {
  toast.add({ title });
  announce(title);
};
export function selectVersion(version: string | null) {
  if (isRunning(useExport.getState())) return;
  pause();
  useVersions.setState({ grid: false });
  showView({ version, ratio: null });
}
type Change = ReadonlyMap<string, JsonObject | null>;
function apply(writes: Change, label: string, next?: FilmView, withUndo = false) {
  if (!editingShown(useWorking.getState()) || !maybeSession()?.canEdit || isRunning(useExport.getState())) return false;
  const held = moveBlocked();
  if (held) {
    tell(held);
    return false;
  }
  const stored = storedFilmDocuments();
  if (!writes.size) return false;
  if (versionWriteRefusal(stored, writes)) {
    tell(words.TOO_LARGE);
    return false;
  }
  const before = new Map([...writes.keys()].map((key) => [key, stored.get(key) ?? null]));
  const original = useVersions.getState().view;
  const write = (target: Change, expected: Change, view?: FilmView) => {
    const now = storedFilmDocuments();
    if ([...expected].some(([key, value]) => JSON.stringify(now.get(key) ?? null) !== JSON.stringify(value))) {
      tell(uiText('The versions have changed. Your edits are still here.'));
      return false;
    }
    const leaving = useVersions.getState().view;
    if (view && leaving.version && target.get('versions/' + leaving.version) === null) showView(view);
    if (!writeStoredFilmDocuments(target)) {
      if (view) showView(leaving);
      tell(words.NOT_SAVED);
      return false;
    }
    if (view) {
      useVersions.setState({ grid: false });
      showView(view);
    }
    return true;
  };
  if (!write(writes, before, next)) return false;
  if (withUndo) {
    const id = toast.add({
      title: label,
      actionProps: {
        children: words.UNDO,
        onClick: () => {
          toast.close(id);
          write(before, writes, next ? original : undefined);
        },
      },
    });
    announce(label);
  } else {
    if (!next) pushUndo({ label, undo: () => void write(before, writes), redo: () => void write(writes, before) });
    tell(label);
  }
  return true;
}
export function addPage(name: string, from?: FilmPage) {
  const result = createPageWrites(storedFilmDocuments(), name, useVersions.getState().most, from?.id);
  if (typeof result === 'string') {
    tell(
      result === 'most'
        ? words.AT_MOST
        : result === 'older'
          ? words.FIRST_OLDER
          : result === 'making'
            ? uiText('This page has no scenes to copy yet.')
            : words.TOO_LARGE,
    );
    return false;
  }
  return apply(result.writes, from ? uiText('Page \u201c{0}\u201d duplicated', from.name) : uiText('Page added'), { version: result.open, ratio: null });
}
export const renamePage = (page: FilmPage, name: string) =>
  apply(renamePageWrites(storedFilmDocuments(), page.id, name), uiText('Page renamed'));
export function movePage(page: FilmPage, index: number) {
  const docs = storedFilmDocuments();
  const from = filmPages(readFilmVersions(docs)).findIndex((each) => each.id === page.id);
  return apply(reorderPageWrites(docs, page.id, index), index < from ? uiText('Page moved up') : uiText('Page moved down'));
}
export function deletePage(page: FilmPage) {
  const docs = storedFilmDocuments();
  const gone = page.versions.filter((id): id is string => id !== null);
  const { view } = useVersions.getState();
  const next =
    view.version && gone.includes(view.version) ? { version: versionAfterRemoval(readFilmVersions(docs), gone), ratio: null } : undefined;
  return apply(deletePageWrites(docs, page.id), uiText('Page \u201c{0}\u201d deleted', page.name), next, true);
}
export function moveToPage(version: string, name: string, destination?: FilmPage) {
  const change = sendVersionWrites(storedFilmDocuments(), version, destination ? destination.id : { name });
  return apply(change, uiText('{0} moved to \u201c{1}\u201d', labelOf(version), name), undefined, true);
}
export async function copyPageLink(page: FilmPage) {
  // A page imported with the reserved label "first" still has an addressable cut.
  const hash = page.id === 'first' && page.open ? '#version-' + page.open : '#page-' + (page.id ?? 'first');
  const shell = maybeSession()?.shell;
  if (shell) return shell.copyMomentLink(hash);
  const url = new URL(location.href);
  url.hash = hash;
  try {
    await writeClipboard({ 'text/plain': new Blob([url.href], { type: 'text/plain' }) }, shell);
    tell(uiText('Page link copied'));
  } catch {
    tell(uiText('Couldn\u2019t copy this page link.'));
  }
}
