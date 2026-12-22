/**
 * The doc's name in the top bar, which opens the doc's menu. Rename there edits the name in place: Enter or leaving the
 * field saves, Escape gives up. Someone who may not edit sees a badge saying what they can do instead.
 */
import { ChromeButton, Tip } from '@openartifactsai/editor-kit/react';
import { toast, isComposingKey } from '@openartifactsai/ui';
import { ChevronDown, Lock, MessageSquare } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { CallDenied, docClient } from '../app/doc-client.ts';
import { getDocs, setDocs, useDocs } from '../app/store.ts';
import { DocMenu } from './DocMenu.tsx';
import { setTopBar, useTopBar } from './store.ts';
import { cleanDocName } from './words.ts';

const UNTITLED = 'Untitled doc';

/** What became of a rename: saved (or the name already was that), refused (this person may not rename the doc), or failed. */
export type RenameState = 'done' | 'refused' | 'failed';

/**
 * Saves `name` as the doc's name, showing it at once. When it is not saved the old name comes back and a toast says so,
 * unless `quiet`: the Shell's Edit details says so itself.
 */
export async function renameDoc(name: string, { quiet = false }: { quiet?: boolean } = {}): Promise<RenameState> {
  const { project, writable } = getDocs();
  if (!project) return 'failed';
  if (!writable) return 'refused';
  const clean = cleanDocName(name);
  if (!clean) return 'failed';
  if (clean === project.name) return 'done';
  const before = project.name;
  setDocs({ project: { ...project, name: clean } });
  try {
    await docClient().call({ member: { verb: 'update', object: 'project', payload: { kind: 'patch', patch: [{ op: 'set', path: ['name'], value: clean }] } } });
    return 'done';
  } catch (error) {
    const now = getDocs().project;
    if (now && now.name === clean) setDocs({ project: { ...now, name: before } });
    const refused = error instanceof CallDenied;
    if (!quiet) toast.add({ title: 'Rename failed', description: refused ? undefined : 'Try again in a moment.' });
    return refused ? 'refused' : 'failed';
  }
}

function NameField({ name }: { name: string }): ReactNode {
  const [draft, setDraft] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  const mounted = useRef(0);

  useLayoutEffect(() => {
    mounted.current = performance.now();
    field.current?.focus();
    field.current?.select();
  }, []);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setTopBar({ renaming: false });
    if (save) void renameDoc(draft);
  };

  return (
    <input
      ref={field}
      aria-label="Document name"
      value={draft}
      maxLength={256}
      spellCheck={false}
      className="h-7 w-48 min-w-0 rounded-[8px] bg-chrome-field px-2 text-sm font-medium text-chrome-fg outline-none ring-2 ring-chrome-ring"
      onChange={event => setDraft(event.target.value)}
      onBlur={() => {
        // Opened from a menu, which hands the keyboard back to its button as it closes: take it again.
        if (performance.now() - mounted.current < 400) {
          requestAnimationFrame(() => {
            field.current?.focus();
            field.current?.select();
          });
          return;
        }
        finish(true);
      }}
      onKeyDown={event => {
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(true);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      }}
    />
  );
}

const READER_TIP = 'You can read this document but not edit it; ask someone who can edit it to give you access.';
const COMMENTER_TIP = 'You can read and leave comments. Ask someone who can edit this document to give you edit access.';

/** "View only" or "Can comment", for someone who may not edit. */
export function AccessBadge(): ReactNode {
  const phase = useDocs(state => state.phase.kind);
  const writable = useDocs(state => state.writable);
  const commentable = useDocs(state => state.commentable);
  if (phase !== 'ready' || writable) return null;
  const Icon = commentable ? MessageSquare : Lock;
  return (
    <Tip label={commentable ? COMMENTER_TIP : READER_TIP}>
      <span tabIndex={0} className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-chrome-hover px-2 text-[12px] text-chrome-muted outline-none focus-visible:ring-2 focus-visible:ring-chrome-ring">
        <Icon className="size-3.5" strokeWidth={1.5} aria-hidden />
        {commentable ? 'Can comment' : 'View only'}
      </span>
    </Tip>
  );
}

/** The name with the doc's menu, a field while it is renamed, and the access badge. */
export function DocTitle(): ReactNode {
  const name = useDocs(state => state.project?.name ?? '');
  const writable = useDocs(state => state.writable);
  const ready = useDocs(state => state.phase.kind === 'ready');
  const renaming = useTopBar(state => state.renaming);
  const shown = name || UNTITLED;
  return (
    <div className="flex min-w-0 items-center gap-2">
      {renaming && writable ? (
        <NameField name={name} />
      ) : ready ? (
        <DocMenu
          trigger={
            <ChromeButton aria-label="Document options" title={shown} className="min-w-0 shrink gap-1 px-2 font-medium data-[popup-open]:bg-chrome-hover">
              <span className="min-w-0 truncate">{shown}</span>
              <ChevronDown className="size-3.5 shrink-0 text-chrome-muted" strokeWidth={2} aria-hidden />
            </ChromeButton>
          }
        />
      ) : (
        <div className="min-w-0 truncate px-2 text-sm font-medium">{shown}</div>
      )}
      <AccessBadge />
    </div>
  );
}
