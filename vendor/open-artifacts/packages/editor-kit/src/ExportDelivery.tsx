/**
 * The dialogs around an export: "Export ready", which holds the files the host did not save (each can be downloaded
 * again or dragged out of the window), and Export notes, which lists what an export could not do as asked. Driven by
 * `useExportDelivery` and `useExportNotes`; mount each once in an editor that exports.
 */

import { uiText } from './language.ts';
import { useEffect, useId, useMemo, useState, useSyncExternalStore, type DragEvent, type ReactElement, type ReactNode } from 'react';
import { File as FileIcon } from 'lucide-react';
import { Button, Dialog, Tooltip, cn, errorToast, toast } from '@openartifactsai/ui';
import type { DownloadsCapability } from '@openartifactsai/runtime';
import { browserDownloadUrl, type SavedFile } from './downloads.ts';
import {
  canDragOut,
  DELIVERY_WORDS,
  deliveryNote,
  downloadBlocked,
  downloadFailedWords,
  DOWNLOADS_WITHHELD_MESSAGE,
  dragDownloadData,
  saveExport,
  useExportDelivery,
  type DeliveredFile,
} from './export-delivery.ts';
import { useExportAllowed } from './use-export-allowed.tsx';
import { useExportNotes } from './export-notes.ts';

const COARSE_POINTER = '(pointer: coarse)';

function watchCoarsePointer(changed: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => undefined;
  const query = matchMedia(COARSE_POINTER);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/** A touch screen: nothing is dragged out of the window there. */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(watchCoarsePointer, () => typeof matchMedia === 'function' && matchMedia(COARSE_POINTER).matches, () => false);
}

/** Props of {@link ExportDeliveryDialog}. */
export interface ExportDeliveryDialogProps {
  /** Fallback if the control that opened the dialog has gone away. */
  home?: () => void;
  /** The host's save for a Download from the dialog; `null` where there is none (the browser downloads the file). */
  downloads: DownloadsCapability | null;
  /** Says that a file downloaded from the dialog was saved, as the editor says it after an export. */
  onSaved(name: string, saved: SavedFile): void;
}

/** "Export ready": the files the host did not save, with what the dialog says about the last one. */
export function ExportDeliveryDialog({ downloads, onSaved, home }: ExportDeliveryDialogProps): ReactNode {
  const files = useExportDelivery((state) => state.files);
  const open = useExportDelivery((state) => state.open);
  const last = useExportDelivery((state) => state.last);
  const hostRefused = useExportDelivery((state) => state.hostRefused);
  const allowed = useExportAllowed(downloads);
  const deferred = useExportDelivery((state) => state.deferred);
  const touch = useCoarsePointer();
  // A drag cannot await the site's permission check. Keep managed exports on the checked Download path.
  const drag = !touch && !downloads?.browser && !files.some((file) => file.refusal === 'host_unavailable');
  const note = deliveryNote(last, !drag);
  const title = DELIVERY_WORDS.title(files.length);
  useEffect(() => {
    if (!allowed) useExportDelivery.getState().heardHost('withheld');
  }, [allowed]);
  useEffect(() => {
    if (!allowed || !deferred) return;
    let active = true;
    const notice = toast.add({
      title,
      description: note?.lead,
      timeout: 0,
      actionProps: { children: uiText('Details'), onClick: () => useExportDelivery.getState().setOpen(true) },
      onClose: () => {
        const state = useExportDelivery.getState();
        if (active && state.deferred && state.last === last) {
          state.setOpen(false);
          state.settled();
        }
      },
    });
    return () => {
      active = false;
      toast.close(notice);
    };
  }, [allowed, deferred, last, title, note?.lead]);
  if (!allowed) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => useExportDelivery.getState().setOpen(next)}
      onOpenChangeComplete={(next) => {
        if (next) return;
        useExportDelivery.getState().settled();
        if (home) requestAnimationFrame(() => {
          if (document.hasFocus() && document.activeElement === document.body) home();
        });
      }}
      initialFocus={() => document.hasFocus()}
      title={title}
      className="w-[min(30rem,calc(100vw-2rem))]"
    >
      <div data-export-delivery="">
        <p role="status" data-export-delivery-note="" className={note === undefined ? 'sr-only' : 'mb-3 text-[13px] text-fg-muted'}>
          {note?.lead}
          {note?.hint !== undefined ? (
            <>
              {' '}
              <span className="block">{note.hint}</span>
            </>
          ) : null}
        </p>
        <div className="flex max-h-[60vh] flex-col gap-2 overflow-auto">
          {files.map((file) => (
            <DeliveredRow key={file.name} file={file} downloads={downloads} onSaved={onSaved} drags={drag && canDragOut(file, hostRefused)} />
          ))}
        </div>
      </div>
    </Dialog>
  );
}

/** A control turned off for a reason: the reason shows on hover and is read with the control. */
function WithReason({ reason, children }: { reason: string | undefined; children: (describedBy: string | undefined) => ReactElement }): ReactNode {
  const id = useId();
  if (reason === undefined) return children(undefined);
  return (
    <>
      <Tooltip label={reason}>
        <span className="inline-flex shrink-0">{children(id)}</span>
      </Tooltip>
      <span id={id} hidden>
        {reason}
      </span>
    </>
  );
}

/** A file name cut before its extension when it is too long, so the kind of file stays in view. */
function FileName({ name }: { name: string }): ReactNode {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 && !/\s/.test(name.slice(dot)) ? name.slice(dot) : '';
  return (
    <div className="flex min-w-0 text-[13px] font-medium" title={name} translate="no">
      <span className="truncate">{name.slice(0, name.length - extension.length)}</span>
      <span className="shrink-0">{extension}</span>
    </div>
  );
}

interface DeliveredRowProps {
  file: DeliveredFile;
  downloads: DownloadsCapability | null;
  onSaved(name: string, saved: SavedFile): void;
  drags: boolean;
}

function DeliveredRow({ file, downloads, onSaved, drags }: DeliveredRowProps): ReactNode {
  // A copy typed as plain bytes, so the browser saves it rather than showing it.
  const url = useMemo(() => URL.createObjectURL(new Blob([file.data], { type: 'application/octet-stream' })), [file.data]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [busy, setBusy] = useState(false);
  const blocked = downloadBlocked(file, downloads !== null);
  const startDrag = (event: DragEvent<HTMLElement>): void => {
    if (downloads?.allowed === false || useExportDelivery.getState().hostRefused) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('DownloadURL', dragDownloadData(file.data.type, file.name, url));
  };
  const inBrowser = (): void => {
    browserDownloadUrl(url, file.name);
    if (drags) toast.add({ title: DELIVERY_WORDS.noDownloadStarted });
  };
  const download = async (): Promise<void> => {
    if (busy || blocked !== undefined || downloads?.allowed === false || useExportDelivery.getState().hostRefused) return;
    if (downloads === null) return inBrowser();
    setBusy(true);
    try {
      const answer = await saveExport(downloads, file.name, file.data);
      const delivery = useExportDelivery.getState();
      if ('saved' in answer) {
        onSaved(file.name, answer.saved);
        delivery.answered(file, 'saved');
      } else if (answer.refusal === 'cancelled') {
        return;
      } else if (answer.refusal === 'withheld') {
        toast.add({ title: DOWNLOADS_WITHHELD_MESSAGE });
        delivery.answered(file, 'withheld');
      } else if (answer.refusal === 'no_host_save') {
        inBrowser();
      } else {
        delivery.answered(file, answer.refusal);
        errorToast(downloadFailedWords(answer.refusal));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1" data-export-delivery-file={file.name}>
      <div className="flex items-center gap-3 rounded-control border border-line bg-surface p-2">
        <div
          draggable={drags}
          onDragStart={drags ? startDrag : undefined}
          title={drags ? DELIVERY_WORDS.dragTip : undefined}
          className={cn('flex min-w-0 flex-1 select-none items-center gap-3', drags && 'cursor-grab active:cursor-grabbing')}
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-control bg-surface-2 text-fg-muted">
            <FileIcon aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <FileName name={file.name} />
            <div className="text-xs text-fg-muted">{DELIVERY_WORDS.size(file.data.size)}</div>
          </div>
        </div>
        <WithReason reason={blocked}>
          {(describedBy) => (
            <Button
              variant="primary"
              disabled={blocked !== undefined}
              aria-busy={busy || undefined}
              aria-describedby={describedBy}
              data-export-delivery-download=""
              onClick={() => void download()}
            >
              {busy ? DELIVERY_WORDS.downloading : DELIVERY_WORDS.download}
            </Button>
          )}
        </WithReason>
        {drags ? (
          <span
            draggable
            onDragStart={startDrag}
            title={DELIVERY_WORDS.dragTip}
            data-export-delivery-drag=""
            className="inline-flex h-7 shrink-0 cursor-grab select-none items-center rounded-control border border-line px-2 text-xs font-medium hover:bg-hover active:cursor-grabbing"
          >
            {DELIVERY_WORDS.dragOut}
          </span>
        ) : null}
      </div>
      {file.warning !== undefined ? <p className="px-1 text-xs text-danger">{file.warning}</p> : null}
    </div>
  );
}

/** Props of {@link ExportNotesDialog}. */
export interface ExportNotesDialogProps {
  /** Puts the focus in the editor (its own focus home) when the dialog closes and the focus has nowhere else to be. */
  home?: () => void;
}

/** Every note of the last export, listed; Done or Escape closes it. */
export function ExportNotesDialog({ home }: ExportNotesDialogProps): ReactNode {
  const open = useExportNotes((state) => state.open);
  const notes = useExportNotes((state) => state.notes);
  const close = useExportNotes((state) => state.close);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onOpenChangeComplete={(next) => {
        if (next || home === undefined) return;
        // The Details that opened it went with its notice: a focus left on the page itself goes home.
        requestAnimationFrame(() => {
          if (document.hasFocus() && (document.activeElement ?? document.body) === document.body) home();
        });
      }}
      title="Export notes"
      className="w-[min(26rem,calc(100vw-2rem))]"
      footer={
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      }
    >
      <ul data-export-notes="" className="flex list-disc flex-col gap-1 pl-5 text-[13px]">
        {notes.map((text, index) => (
          <li key={index}>{text}</li>
        ))}
      </ul>
    </Dialog>
  );
}
