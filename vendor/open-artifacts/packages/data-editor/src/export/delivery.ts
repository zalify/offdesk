/** Keep the bytes produced by this export, even if the page changes before Download is tried again. */
import { uiFormat } from '../i18n/locale.ts';
import { DOWNLOADS_WITHHELD_MESSAGE, handOverExport, saveExport, type SavedFile } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { maybeSession } from '../services/session.ts';

function writing(doc: Document): boolean {
  let element = doc.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (element?.localName === 'iframe') {
    const inside = (element as HTMLIFrameElement).contentDocument;
    return !inside || writing(inside);
  }
  return !!element && (element.matches('input:read-write, textarea:read-write, [role="textbox"]') || (element as HTMLElement).isContentEditable);
}

export async function deliverFile(name: string, data: Blob): Promise<SavedFile | null> {
  const answer = await saveExport(maybeSession()?.downloads, name, data);
  if ('saved' in answer) return answer.saved;
  const { refusal } = answer;
  if (refusal === 'withheld') toast.add({ title: DOWNLOADS_WITHHELD_MESSAGE });
  else if (refusal !== 'cancelled') handOverExport({ name, data, refusal, removeOnSave: true }, undefined, document.hasFocus() && writing(document));
  return null;
}

export function announceDownload(name: string, saved: SavedFile): void {
  const title = saved.to === 'browser' ? uiFormat`Downloaded ${name}` : uiFormat`Saved ${name}`;
  toast.add(saved.to === 'host' && saved.savedTo ? { title, description: saved.savedTo } : { title });
}
