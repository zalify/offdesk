/**
 * Downloads and links: saves a file through the host's `downloads`
 * capability (the owner, on their computer; it says where it went), else
 * through the browser; copies URLs and paths.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { assertMayExport, browserDownload, browserDownloadUrl, writeClipboardText } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { maybeSession, session } from './session.ts';
import { readSource, type FileSource } from './file-source.ts';

/** Resolve versioned files after checking permission, even for a batch. */
export async function downloadFile(source: FileSource, name: string): Promise<void> {
  const { downloads, isOwner } = session();
  try {
    await assertMayExport(downloads);
    if (downloads && (isOwner || downloads.browser === true)) {
      const { savedTo } = await downloads.save({ name, data: await readSource(source) });
      toast.add({ title: uiFormat`Saved ${name}`, description: savedTo });
    } else if (typeof source === 'string') {
      browserDownloadUrl(source, name);
    } else {
      browserDownload(name, await readSource(source));
    }
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    if (code === 'declined' || (error instanceof DOMException && error.name === 'AbortError')) return;
    if (code === 'not_writer') return void toast.add({ title: uiText('Downloads aren\u2019t available to you for this artifact.') });
    const message = error instanceof Error ? error.message : String(error);
    toast.add(/too large/i.test(message) ? { title: uiText('This file is too large to download here'), type: 'error' } : { title: uiText('The save didn\u2019t go through. Try Download again'), description: message, type: 'error' });
  }
}

/** Older frames may support a copy event even when the async clipboard is unavailable. */
function copyInPage(text: string): boolean {
  const command = () => {
    try { return document.execCommand('copy'); } catch { return false; }
  };
  let handled = false;
  function write(event: ClipboardEvent) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    handled = true;
  }
  const allow = (event: Event) => event.preventDefault();
  document.addEventListener('beforecopy', allow, true);
  document.addEventListener('copy', write, true);
  try {
    command();
    if (handled) return true;
  } finally {
    document.removeEventListener('copy', write, true);
    document.removeEventListener('beforecopy', allow, true);
  }

  // Without an event, lend the command a selection. Restore the person's
  // range on return, including a selection in the editable guide.
  const active = document.activeElement;
  const selection = window.getSelection();
  const original = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.className = 'sr-only';
  document.body.append(field);
  try {
    field.select();
    return command();
  } finally {
    field.remove();
    if (document.activeElement === document.body && active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true });
    if (selection && original?.startContainer.isConnected) {
      selection.removeAllRanges();
      selection.addRange(original);
    }
  }
}

/** Copies text, with a toast. */
export async function copyText(text: string, what: string): Promise<void> {
  try {
    const shell = maybeSession()?.shell;
    try {
      await writeClipboardText(text, shell);
    } catch (error) {
      if (shell?.writesClipboard || !copyInPage(text)) throw error;
    }
    toast.add({ title: uiFormat`Copied ${what}` });
  } catch {
    toast.add({ title: uiFormat`Could not copy ${what}`, description: text, type: 'error' });
  }
}
