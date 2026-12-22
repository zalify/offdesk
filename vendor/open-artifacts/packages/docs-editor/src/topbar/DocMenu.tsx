/**
 * The doc's menu, opened from its name in the top bar (a page opened on its own): the comments list and margin, version
 * history, rename, locking the doc (owners) and the keyboard shortcuts. Also the open tab's word count, which the
 * toolbar's More shows.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ALT, MOD } from '@openartifactsai/editor-kit/react';
import { Check, History, Keyboard, Lock, LockOpen, MessageSquareOff, MessagesSquare, Pencil } from 'lucide-react';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { maybeSession } from '../app/session.ts';
import { setDocs, useDocs } from '../app/store.ts';
import { toggleCommentList } from '../comments/list-view.ts';
import { useEditor } from '../editor/format.ts';
import { chipWordsOnPage } from '../find/controller.ts';
import { mayLock, setLocked } from '../saving/lock.ts';
import { LOCK_MENU_WORDS } from '../saving/words.ts';
import { toggleShortcuts } from './ShortcutsDialog.tsx';
import { setTopBar } from './store.ts';
import { countEditor, countLines } from './word-count.ts';

const ICON = 'size-4 text-chrome-muted';

/**
 * A row that is on or off: its icon, or a check in its place while on. A check column of its own (the menu item's
 * `checked`) would push these rows' icons out of line with the others.
 */
const toggleIcon = (on: boolean, icon: ReactNode): ReactNode => (on ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : icon);

/** The open tab’s words and characters (or the selection’s), counted as the menu opens; nothing while it can’t be edited. */
export function WordCount(): ReactNode {
  const [lines] = useState(() => {
    const { view } = useEditor.getState();
    return view?.editable ? countLines(countEditor(view.state, chipWordsOnPage)) : null;
  });
  useEffect(() => {
    if (lines) announce(`${lines[0]}, ${lines[1]}`);
  }, [lines]);
  if (!lines) return null;
  return (
    <>
      <div className="flex flex-col gap-0.5 px-2.5 py-1 text-[13px] text-chrome-muted tabular-nums" data-doc-word-count="">
        <div>{lines[0]}</div>
        <div>{lines[1]}</div>
      </div>
      <ChromeMenuSeparator />
    </>
  );
}

/** The doc's menu under `trigger`, the doc's name. */
export function DocMenu({ trigger }: { trigger: ReactElement<Record<string, unknown>> }): ReactNode {
  const writable = useDocs(state => state.writable);
  const comments = useDocs(state => state.comments);
  const history = useDocs(state => state.history);
  const locked = useDocs(state => !!state.project?.locked);
  const hasComments = !!maybeSession()?.comments;
  const lockable = mayLock();
  return (
    <ChromeMenu align="start" trigger={trigger}>
      {hasComments ? (
        <ChromeMenuItem
          icon={toggleIcon(comments === 'all', <MessagesSquare className={ICON} strokeWidth={1.5} />)}
          onSelect={toggleCommentList}
        >
          Show all comments
        </ChromeMenuItem>
      ) : null}
      {hasComments ? (
        <ChromeMenuItem
          icon={<MessageSquareOff className={ICON} strokeWidth={1.5} />}
          shortcut={`${ALT}⇧C`}
          onSelect={() => setDocs({ comments: comments === 'hidden' ? 'margin' : 'hidden' })}
        >
          {comments === 'hidden' ? 'Show comments' : 'Hide comments'}
        </ChromeMenuItem>
      ) : null}
      <ChromeMenuItem icon={toggleIcon(history, <History className={ICON} strokeWidth={1.5} />)} onSelect={() => setDocs({ history: !history })}>
        Version history
      </ChromeMenuItem>
      {writable || lockable ? <ChromeMenuSeparator /> : null}
      {writable ? (
        <ChromeMenuItem icon={<Pencil className={ICON} strokeWidth={1.5} />} onSelect={() => setTopBar({ renaming: true })}>
          Rename
        </ChromeMenuItem>
      ) : null}
      {lockable ? (
        <ChromeMenuItem
          icon={locked ? <LockOpen className={ICON} strokeWidth={1.5} /> : <Lock className={ICON} strokeWidth={1.5} />}
          onSelect={() => void setLocked(!locked)}
        >
          {locked ? LOCK_MENU_WORDS.unlock : LOCK_MENU_WORDS.lock}
        </ChromeMenuItem>
      ) : null}
      <ChromeMenuSeparator />
      <ChromeMenuItem icon={<Keyboard className={ICON} strokeWidth={1.5} />} shortcut={`${MOD}/`} onSelect={() => toggleShortcuts()}>
        Keyboard shortcuts
      </ChromeMenuItem>
    </ChromeMenu>
  );
}
