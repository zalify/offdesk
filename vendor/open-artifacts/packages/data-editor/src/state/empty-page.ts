import { create } from 'zustand';
import { DEFAULT_DASHBOARD_FORM, type ImportedFileKind } from '@openartifactsai/data-core';

/** A file picked on the empty page: being stored, stored (with its upload's url), or not stored. */
export interface PickedImport {
  /** This page's own key for it. */
  key: string;
  name: string;
  kind: ImportedFileKind;
  state: 'storing' | 'stored' | 'failed';
  /** Its stored url (`/_blob/<id>`), once stored. */
  url?: string;
}

/** What became of the request Build sent: it reached the agent, waits for one, or waits in the agent's chat. */
export interface BuildSent {
  status: 'delivered' | 'queued' | 'staged';
  /** The format's name, then the files', as the page shows them. */
  summary: string;
  /** The agent's name, when the page knows it. */
  agent: string;
  /** false: an idle agent is not woken; it gets the request on its next turn. */
  wakesIdle: boolean;
}

/**
 * The empty page's choices: the format picked for the first build, the files picked to build it from, Build's request
 * on its way (`sending`), and what became of it (`sent`).
 */
export interface EmptyPageState {
  form: string;
  files: PickedImport[];
  sending: boolean;
  sent: BuildSent | null;
}

export const EMPTY_PAGE_START: EmptyPageState = { form: DEFAULT_DASHBOARD_FORM, files: [], sending: false, sent: null };

export const useEmptyPage = create<EmptyPageState>(() => ({ ...EMPTY_PAGE_START }));

export function pickForm(form: string): void {
  useEmptyPage.setState({ form });
}

/** Some picked file is still being stored. */
export function storingFiles(state: Pick<EmptyPageState, 'files'>): boolean {
  return state.files.some((file) => file.state === 'storing');
}
