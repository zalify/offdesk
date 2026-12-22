import type { RoomCapability } from '@openartifactsai/runtime';
import { docClient } from '../app/doc-client.ts';
import { getDocs, useDocs } from '../app/store.ts';
import { useVersionHistory } from '../history/store.ts';
import { useEditor } from '../editor/format.ts';
import { selectionContext } from './selection-context.ts';
import { useSuggestMode } from '../suggest/mode.ts';

/** Publish only the visible tab's addressing information. Text stays in the doc. */
export function publishViewContext(room: RoomCapability): () => void {
  let pending: ReturnType<typeof setTimeout> | undefined;
  let last = '';
  const publish = () => {
    pending = undefined;
    const { activeTab, writable, project } = getDocs();
    if (!activeTab) return;
    const file = project?.files.find(file => file.id === activeTab);
    const sync = docClient().openTabOf(activeTab)?.sync;
    const editor = useEditor.getState();
    if (!file || !sync) return;
    const context = {
      mode: writable && !useVersionHistory.getState().preview && !useSuggestMode.getState().viewing ? 'edit' : 'read',
      tab: activeTab, node: file.content.id, rev: sync.serverRev,
      ...(editor.tab === activeTab && editor.state ? selectionContext(editor.state) : { selected: [] }),
      dirty: sync.hasLocalChanges || !!editor.view?.composing, edits: sync.editCount,
    };
    const key = JSON.stringify(context);
    if (key === last) return;
    last = key;
    void room.presence({ viewContext: context }).catch(() => { if (last === key) last = ''; });
  };
  const schedule = () => { pending ??= setTimeout(publish, 100); };
  const stops = [useDocs.subscribe(schedule), useEditor.subscribe(schedule), useVersionHistory.subscribe(schedule), docClient().onShadow(schedule), docClient().onAnswer(schedule)];
  schedule();
  return () => { clearTimeout(pending); for (const stop of stops) stop(); };
}
