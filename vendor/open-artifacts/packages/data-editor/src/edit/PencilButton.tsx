/**
 * The pencil: what a click on the page does, "Use the page" or Edit. Edit
 * turns edit mode on (or, for a page that can't be edited by hand, asks to
 * have the agent make it editable); the tooltip says what keeps it off.
 * Hidden on a touch screen, where edit mode has no hover or keys.
 */

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { MousePointer2, Pencil } from 'lucide-react';
import { TipButton } from '@openartifactsai/editor-kit/react';
import { leavePageEdit, startPageEdit, useEditFlow } from '../drafts/edit-flow.ts';
import { EDIT_TOOL_TOOLTIP, EDIT_UNAVAILABLE_REASONS, SAVE_OR_CANCEL_FIRST_LABEL, type EditUnavailableReason } from '../drafts/words.ts';
import { useCanReachAgent } from '../ask/ask.ts';
import { canEditPageByHand, hasPageEntry, isOneWriterPage, isReparseStable, parsePageEntryMarkup } from '../page/parse.ts';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { useDocument } from '../state/document.ts';
import { areDraftsFree, useShown } from '../state/shown.ts';
import { useSharedDraft } from '../drafts/shared-flow.ts';
import { CLICK_TOOL_GROUP_LABEL, USE_PAGE_LABEL, pencilReason } from './pencil.ts';

const COARSE_POINTER = '(pointer: coarse)';

function subscribeCoarse(listener: () => void): () => void {
  const query = window.matchMedia(COARSE_POINTER);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/** The screen's main pointer is a finger. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribeCoarse,
    () => window.matchMedia(COARSE_POINTER).matches,
    () => false,
  );
}

export interface PencilState {
  editing: boolean;
  /** The files hold a page (`index.html`) to edit; without one there is no pencil. */
  hasPage: boolean;
  /** Why Edit is off, or null. */
  reason: EditUnavailableReason | null;
  /** Edit's tooltip. */
  tip: string;
  /** "Use the page" is off: changes are unsaved. */
  unsaved: boolean;
  /** An edit dialog is open. */
  dialog: boolean;
  edit(): void;
  use(): void;
}

/** The pencil's state and actions, for a toolbar that draws its own buttons. */
export function usePencil(): PencilState {
  const editing = useEditFlow((state) => state.phase !== 'off');
  const unsaved = useEditFlow((state) => state.count > 0 && !state.joint);
  const dialog = useEditFlow((state) => state.dialog !== null);
  const viewingVersion = useShown((state) => state.version !== null);
  const remixShown = useShown((state) => state.draft !== null && areDraftsFree(state));
  // The shared draft is ready but the published artifact shows: hand edits would go where they can't be seen.
  const sharedHidden = useSharedDraft((state) => state.on && state.view.ready && !state.view.showing);
  const draftShown = remixShown || (sharedHidden && !editing);
  const commenting = useShown((state) => state.commenting);
  const agentWorking = useAgentActivity((state) => state.activity === 'working');
  const files = useDocument((state) => state.content.files);
  const canAsk = useCanReachAgent();
  const fragment = useMemo(() => parsePageEntryMarkup(files), [files]);
  const oneWriter = isOneWriterPage(fragment);
  const editableByHand = useMemo(() => oneWriter && isReparseStable(fragment), [fragment, oneWriter]);
  const reason = pencilReason({ editing, viewingVersion, agentWorking, draftShown, commenting, editableByHand, canAsk });
  return {
    editing,
    hasPage: hasPageEntry(files),
    reason,
    tip: reason === null ? EDIT_TOOL_TOOLTIP : EDIT_UNAVAILABLE_REASONS[reason],
    unsaved,
    dialog,
    edit() {
      if (editing || reason !== null) return;
      startPageEdit({ editable: () => canEditPageByHand(useDocument.getState().content.files), misparsed: oneWriter && !editableByHand });
    },
    use() {
      if (editing && !unsaved) leavePageEdit();
    },
  };
}

/** The pressed button of a switch that can take focus, else the first one that can. */
export function findPressedSwitchButton(group: Element | null): HTMLElement | null {
  return group?.querySelector<HTMLElement>('button[aria-pressed="true"]:enabled') ?? group?.querySelector<HTMLElement>('button:enabled') ?? null;
}

interface KeptSwitchFocus {
  ref: RefObject<HTMLDivElement | null>;
  onFocus(): void;
  onBlur(): void;
}

/**
 * Keeps keyboard focus on the switch while it changes: when focus was on one of its buttons and fell to the page
 * (that button went off or was replaced), the pressed button takes it. `signature` changes whenever the buttons do.
 */
function useKeepSwitchFocus(signature: string): KeptSwitchFocus {
  const ref = useRef<HTMLDivElement | null>(null);
  const inside = useRef(false);
  useLayoutEffect(() => {
    const group = ref.current;
    const active = group?.ownerDocument.activeElement ?? null;
    if (group === null || !inside.current || (active !== null && active !== group.ownerDocument.body && active.isConnected)) return;
    findPressedSwitchButton(group)?.focus();
    inside.current = group.contains(group.ownerDocument.activeElement);
  }, [signature]);
  const handlers = useRef<KeptSwitchFocus>({
    ref,
    onFocus: () => {
      inside.current = true;
    },
    onBlur: () => {
      inside.current = false;
    },
  });
  return handlers.current;
}

export interface PencilButtonProps {
  size?: 'md' | 'lg' | 'xl';
}

export function PencilButton({ size = 'lg' }: PencilButtonProps): ReactNode {
  const pencil = usePencil();
  const coarse = useCoarsePointer();
  const kept = useKeepSwitchFocus([pencil.editing, pencil.unsaved, pencil.dialog, pencil.reason, coarse].join());
  if (coarse) return null;
  return (
    <div ref={kept.ref} role="group" aria-label={CLICK_TOOL_GROUP_LABEL} className="inline-flex items-center gap-0.5" onFocus={kept.onFocus} onBlur={kept.onBlur}>
      <TipButton
        tip={pencil.editing && pencil.unsaved ? SAVE_OR_CANCEL_FIRST_LABEL : USE_PAGE_LABEL}
        aria-label={USE_PAGE_LABEL}
        square
        size={size}
        pressed={!pencil.editing}
        disabled={pencil.editing && (pencil.unsaved || pencil.dialog)}
        onClick={pencil.use}
      >
        <MousePointer2 size={16} aria-hidden />
      </TipButton>
      <TipButton
        tip={pencil.tip}
        aria-label={EDIT_TOOL_TOOLTIP}
        square
        size={size}
        pressed={pencil.editing}
        disabled={!pencil.editing && (pencil.reason !== null || pencil.dialog)}
        onClick={pencil.edit}
        data-dash-pencil=""
      >
        <Pencil size={16} aria-hidden />
      </TipButton>
    </div>
  );
}
