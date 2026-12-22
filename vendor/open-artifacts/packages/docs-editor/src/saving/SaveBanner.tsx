/**
 * The banner over the text when saving is in trouble: offline, edits waiting too long, stopped, or a page its server
 * no longer has open (it restarted, or closed the doc). Once saving has stopped the text can't be edited any more (what
 * is typed would be lost); the banner offers to copy the page and to reload, and, when an undo or redo that couldn't be
 * saved stopped it, to save what the page shows.
 * A page that is out of date offers a reload, which saves what waits when this browser kept it. Under it, after a reload that came before all edits were saved, a word to check that nothing is missing; and under
 * that, words the tab could not save, kept for the person to copy back in (KeptWordsTray.tsx).
 */
import { Button, Dialog, toast } from '@openartifactsai/ui';
import { CircleAlert, Lock, WifiOff } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { maybeDocClient } from '../app/doc-client.ts';
import { useDocs } from '../app/store.ts';
import { useEditor } from '../editor/format.ts';
import { mayLock, setLocked } from './lock.ts';
import { KeptWordsTray } from './KeptWordsTray.tsx';
import { ReloadNotice } from './ReloadNotice.tsx';
import { openRescue } from './rescue.ts';
import { BANNER_WORDS, bannerFor, LOCK_MENU_WORDS, LOCKED_WORDS, lockedByWords, READ_ONLY_WORDS, RELOAD_WORDS, SAVE_DOCUMENT, STOPPED_SAVABLE_WORDS } from './words.ts';

/** The open tab's text on the clipboard, as rich text and plain text. */
async function copyPage(): Promise<void> {
  const view = useEditor.getState().view;
  if (!view) return;
  const html = view.dom.innerHTML;
  const text = view.dom.innerText;
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }),
      ]);
    } else await navigator.clipboard.writeText(text);
    toast.add({ title: 'Copied this tab' });
  } catch {
    toast.add({ title: 'Couldn’t copy', description: 'Select the text and copy it with ⌘C or Ctrl+C.' });
  }
}

/** Loads the page again, once the edits waiting to be saved are in this browser's log (the page that opens sends them). */
async function reloadPage(): Promise<void> {
  const client = maybeDocClient();
  if (client) await client.reload();
  else location.reload();
}

/** Who locked the doc, and that nobody can edit it until an owner unlocks it. */
export function LockBanner(): ReactNode {
  const locked = useDocs(state => state.project?.locked);
  if (!locked) return null;
  return (
    <details data-testid="lock-banner" className="border-b border-chrome-line bg-chrome px-4 text-[13px] text-chrome-fg [overflow-wrap:anywhere]">
      <summary className="cursor-pointer py-2 font-medium" title={READ_ONLY_WORDS}>
        <Lock className="mx-1 inline-block size-4 align-text-bottom text-chrome-muted" aria-hidden />
        {lockedByWords(locked.by.name)}
      </summary>
      <div className="flex flex-col gap-1 pb-3">
        <p className="text-chrome-muted">{LOCKED_WORDS}</p>
        {locked.note ? <p className="text-chrome-muted">“{locked.note}”</p> : null}
        {mayLock() ? (
          <div className="mt-1 flex">
            <Button size="sm" onClick={() => void setLocked(false)}>
              {LOCK_MENU_WORDS.unlock}
            </Button>
          </div>
        ) : null}
      </div>
    </details>
  );
}

export function SaveBanner(): ReactNode {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-30 flex flex-col items-center gap-2 px-4">
      <SaveStateBanner />
      <ReloadNotice />
      <KeptWordsTray />
    </div>
  );
}

/** The shown tab's sync. */
function activeSync() {
  const tab = useDocs.getState().activeTab;
  return tab ? (maybeDocClient()?.openTabOf(tab)?.sync ?? null) : null;
}

function SaveStateBanner(): ReactNode {
  const status = useDocs(state => (state.activeTab ? state.saving[state.activeTab] : undefined));
  const outdated = useDocs(state => state.outdated);
  const [reloading, setReloading] = useState(false);
  const kind = bannerFor(status, outdated);
  if (!kind) return null;
  const halted = kind === 'stopped' ? activeSync() : null;
  const savable = !!halted?.needsRescue;
  const stopped = kind === 'stopped' || kind === 'outdated_unkept';
  const Icon = kind === 'offline' ? WifiOff : CircleAlert;

  return (
    <>
      <div
        role={stopped || kind === 'outdated' ? 'alert' : 'status'}
        data-testid="save-banner"
        data-kind={kind}
        className={`pointer-events-auto flex max-w-[640px] items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] shadow-sm ${
          stopped ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100' : 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100'
        }`}
      >
        <Icon className="mt-0.5 size-4 flex-none" aria-hidden />
        <div className="flex flex-col gap-2">
          <p>{savable ? STOPPED_SAVABLE_WORDS : BANNER_WORDS[kind]}</p>
          {kind === 'outdated' ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => void reloadPage()}>
                Reload
              </Button>
            </div>
          ) : stopped ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void copyPage()}>
                Copy this tab
              </Button>
              {savable && halted ? (
                <Button size="sm" onClick={() => openRescue(halted)}>
                  {SAVE_DOCUMENT}
                </Button>
              ) : null}
              <Button size="sm" variant="primary" onClick={() => setReloading(true)}>
                Reload
              </Button>
            </div>
          ) : null}
        </div>
      </div>
      {reloading ? (
        <Dialog
          open
          onOpenChange={open => setReloading(open)}
          title={RELOAD_WORDS.title}
          description={RELOAD_WORDS.description}
          footer={
            <>
              <Button autoFocus onClick={() => setReloading(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => void reloadPage()}>
                Reload
              </Button>
            </>
          }
        />
      ) : null}
    </>
  );
}
