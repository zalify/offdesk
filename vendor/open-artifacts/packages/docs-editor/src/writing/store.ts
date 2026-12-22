import type { Node as PMNode } from 'prosemirror-model';
import { create } from 'zustand';
import { maybeSession } from '../app/session.ts';
import { getDocs } from '../app/store.ts';
import { useEditor } from '../editor/format.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { closeRightPanel, useThemeUi } from '../theme/store.ts';
import { passageOf, type Passage } from './passage.ts';
import { isEditTask, type Tool } from './requests.ts';

export interface Work {
  id: number;
  tab: string;
  doc: PMNode;
  tool: Tool;
  passage: Passage | null;
}

export const useWork = create<{ current: Work | null }>(() => ({ current: null }));
let serial = 0;

export function openWork(tool: Tool): void {
  const { tab, view } = useEditor.getState();
  if (!tab || !view || getDocs().activeTab !== tab) return;
  // Overview works even without a model (showing mentions, replies, and who changed what); model tools require `sample`.
  if (tool !== 'overview' && !maybeSession()?.sample) return;
  const edit = isEditTask(tool);
  if (edit && (!view.editable || !getDocs().writable || suggestingNow())) return;
  const insertOnly = tool === 'continue';
  const allowCaretOrSelection = tool === 'plan' || tool === 'brainstorm';
  const passage = edit
    ? allowCaretOrSelection
      ? (passageOf(view.state, false) ?? passageOf(view.state, true))
      : passageOf(view.state, insertOnly)
    : null;
  closeRightPanel();
  useWork.setState({ current: { id: ++serial, tab, tool, passage, doc: view.state.doc } });
}

export function closeWork(focus = true): void {
  useWork.setState({ current: null });
  if (focus) useEditor.getState().view?.focus();
}

// Keep WritingPanel / Overview mutually exclusive with Theme & Format panel.
useThemeUi.subscribe((state, before) => {
  if (state.panel !== 'closed' && before.panel === 'closed' && useWork.getState().current) {
    useWork.setState({ current: null });
  }
});
